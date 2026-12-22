import { BadRequestException, ConflictException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException, Optional, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { Prisma } from '../../generated/prisma/client';
import { ArticleStatus, DocumentIngestionStatus, OrganizationRole } from '../../generated/prisma/enums';
import { PrismaService } from '../../database/prisma.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { CreateArticleDto, normalizeSlug } from './dto/create-article.dto';
import { QueryArticlesDto } from './dto/query-articles.dto';
import { UpdateArticleDto } from './dto/update-article.dto';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CreateTagDto } from './dto/create-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';
import { QueryDocumentsDto } from './dto/query-documents.dto';
import { DocumentProcessingQueueService } from './services/document-processing-queue.service';
import { KnowledgeVectorStoreService } from './services/knowledge-vector-store.service';

const ARTICLE_INCLUDE = {
  category: { select: { id: true, name: true, slug: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  updatedBy: { select: { id: true, firstName: true, lastName: true } },
  tags: { select: { tag: { select: { id: true, name: true, slug: true } } } },
  documents: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, checksumSha256: true, ingestionStatus: true, createdAt: true } },
} as const;
type ArticleRecord = Prisma.KnowledgeArticleGetPayload<{ include: typeof ARTICLE_INCLUDE }>;
const DOCUMENT_SELECT = { id: true, organizationId: true, articleId: true, uploadedByUserId: true, originalName: true, mimeType: true, sizeBytes: true, checksumSha256: true, ingestionStatus: true, processingStartedAt: true, processingCompletedAt: true, processingError: true, chunkCount: true, createdAt: true, updatedAt: true } as const;
const DOCUMENT_FILE_SELECT = { ...DOCUMENT_SELECT, storageKey: true } as const;
type DocumentRecord = Prisma.KnowledgeDocumentGetPayload<{ select: typeof DOCUMENT_SELECT }>;
type DocumentFileRecord = Prisma.KnowledgeDocumentGetPayload<{ select: typeof DOCUMENT_FILE_SELECT }>;
export type UploadedKnowledgeFile = { originalname: string; mimetype: string; size: number; buffer: Buffer };
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const FORMATS = {
  '.pdf': { mimeTypes: ['application/pdf'], mime: 'application/pdf' },
  '.docx': { mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'], mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  '.txt': { mimeTypes: ['text/plain'], mime: 'text/plain' },
  '.md': { mimeTypes: ['text/markdown', 'text/x-markdown', 'text/plain'], mime: 'text/markdown' },
} as const;

@Injectable()
export class KnowledgeBaseService {
  private readonly storageDirectory = resolve(__dirname, '../../../storage/knowledge-base');
  constructor(private readonly prisma: PrismaService, @Optional() private readonly processingQueue?: DocumentProcessingQueueService, @Optional() private readonly vectorStore?: KnowledgeVectorStoreService) {}

  async createArticle(organizationId: string, actor: AuthenticatedUser, dto: CreateArticleDto) {
    this.assertManager(actor);
    const slug = this.articleSlug(dto.slug || dto.title);
    try {
      const article = await this.prisma.$transaction(async (tx) => {
        await this.assertCategory(tx, organizationId, dto.categoryId);
        await this.assertTags(tx, organizationId, dto.tags ?? []);
        const created = await tx.knowledgeArticle.create({
          data: {
            organization: { connect: { id: organizationId } },
            createdBy: { connect: { id: actor.id } },
            ...(dto.categoryId ? { category: { connect: { organizationId_id: { organizationId, id: dto.categoryId } } } } : {}),
            title: dto.title.trim(), slug, summary: dto.summary?.trim() || null, content: dto.content.trim(), status: ArticleStatus.DRAFT,
          },
        });
        if (dto.tags?.length) await tx.knowledgeArticleTag.createMany({ data: dto.tags.map((tagId) => ({ organizationId, articleId: created.id, tagId })) });
        return tx.knowledgeArticle.findFirstOrThrow({ where: { id: created.id, organizationId }, include: ARTICLE_INCLUDE });
      });
      return this.toArticle(article);
    } catch (error) { this.rethrowMutation(error, 'Article could not be created.'); }
  }

  async findAllArticles(organizationId: string, actor: AuthenticatedUser, query: QueryArticlesDto) {
    if (actor.role === OrganizationRole.AGENT && query.status && query.status !== ArticleStatus.PUBLISHED) throw new ForbiddenException('Agents can view published articles only');
    const page = query.page ?? 1, limit = query.limit ?? 10;
    const visibleStatuses = actor.role === OrganizationRole.AGENT ? [ArticleStatus.PUBLISHED] : query.status ? [query.status] : [ArticleStatus.DRAFT, ArticleStatus.PUBLISHED];
    const where: Prisma.KnowledgeArticleWhereInput = {
      organizationId, status: { in: visibleStatuses },
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.tagId ? { tags: { some: { tagId: query.tagId } } } : {}),
      ...(query.search ? { OR: [
        { title: { contains: query.search, mode: 'insensitive' } },
        { summary: { contains: query.search, mode: 'insensitive' } },
        { content: { contains: query.search, mode: 'insensitive' } },
      ] } : {}),
    };
    const [rows, totalCount] = await Promise.all([
      this.prisma.knowledgeArticle.findMany({ where, include: ARTICLE_INCLUDE, orderBy: { [query.sortBy ?? 'createdAt']: query.sortOrder ?? 'desc' }, skip: (page - 1) * limit, take: limit }),
      this.prisma.knowledgeArticle.count({ where }),
    ]);
    return { data: rows.map((row) => this.toArticle(row)), meta: { totalCount, currentPage: page, limit, totalPages: totalCount ? Math.ceil(totalCount / limit) : 0 } };
  }

  async findArticleById(organizationId: string, actor: AuthenticatedUser, id: string) {
    const article = await this.prisma.knowledgeArticle.findFirst({ where: { id, organizationId }, include: ARTICLE_INCLUDE });
    if (!article || (actor.role === OrganizationRole.AGENT && article.status !== ArticleStatus.PUBLISHED)) throw new NotFoundException('Knowledge article not found');
    return this.toArticle(article);
  }

  async updateArticle(organizationId: string, actor: AuthenticatedUser, id: string, dto: UpdateArticleDto) {
    this.assertManager(actor);
    try {
      const article = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.knowledgeArticle.findFirst({ where: { id, organizationId }, select: { id: true, status: true } });
        if (!existing) throw new NotFoundException('Knowledge article not found');
        if (existing.status === ArticleStatus.ARCHIVED) throw new ConflictException('Archived articles cannot be edited');
        await this.assertCategory(tx, organizationId, dto.categoryId);
        await this.assertTags(tx, organizationId, dto.tags ?? []);
        await tx.knowledgeArticle.updateMany({ where: { id, organizationId }, data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.slug !== undefined ? { slug: this.articleSlug(dto.slug) } : {}),
          ...(dto.summary !== undefined ? { summary: dto.summary?.trim() || null } : {}),
          ...(dto.content !== undefined ? { content: dto.content.trim() } : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          updatedByUserId: actor.id,
        } });
        if (dto.tags !== undefined) {
          await tx.knowledgeArticleTag.deleteMany({ where: { organizationId, articleId: id } });
          if (dto.tags.length) await tx.knowledgeArticleTag.createMany({ data: dto.tags.map((tagId) => ({ organizationId, articleId: id, tagId })) });
        }
        return tx.knowledgeArticle.findFirstOrThrow({ where: { id, organizationId }, include: ARTICLE_INCLUDE });
      });
      return this.toArticle(article);
    } catch (error) { this.rethrowMutation(error, 'Article could not be updated.'); }
  }

  publishArticle(organizationId: string, actor: AuthenticatedUser, id: string) {
    this.assertManager(actor);
    return this.changeArticleStatus(organizationId, actor, id, ArticleStatus.PUBLISHED);
  }
  archiveArticle(organizationId: string, actor: AuthenticatedUser, id: string) {
    this.assertManager(actor);
    return this.changeArticleStatus(organizationId, actor, id, ArticleStatus.ARCHIVED);
  }
  removeArticle(organizationId: string, actor: AuthenticatedUser, id: string) {
    this.assertManager(actor);
    return this.changeArticleStatus(organizationId, actor, id, ArticleStatus.ARCHIVED);
  }

  async createCategory(organizationId: string, actor: AuthenticatedUser, dto: CreateCategoryDto) {
    this.assertManager(actor);
    try { return await this.prisma.knowledgeCategory.create({ data: { organizationId, name: dto.name.trim(), slug: this.categorySlug(dto.slug || dto.name), description: dto.description?.trim() || null } }); }
    catch (error) { this.rethrowMutation(error, 'Category could not be created.'); }
  }
  findAllCategories(organizationId: string, actor: AuthenticatedUser) {
    return this.prisma.knowledgeCategory.findMany({ where: { organizationId, ...(actor.role === OrganizationRole.AGENT ? { articles: { some: { organizationId, status: ArticleStatus.PUBLISHED } } } : {}) }, orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true, description: true, createdAt: true, updatedAt: true } });
  }
  async findCategoryById(organizationId: string, actor: AuthenticatedUser, id: string) {
    const category = await this.prisma.knowledgeCategory.findFirst({ where: { id, organizationId, ...(actor.role === OrganizationRole.AGENT ? { articles: { some: { organizationId, status: ArticleStatus.PUBLISHED } } } : {}) }, select: { id: true, name: true, slug: true, description: true, createdAt: true, updatedAt: true } });
    if (!category) throw new NotFoundException('Knowledge category not found');
    return category;
  }
  async updateCategory(organizationId: string, actor: AuthenticatedUser, id: string, dto: UpdateCategoryDto) {
    this.assertManager(actor);
    try {
      const existing = await this.prisma.knowledgeCategory.findFirst({ where: { id, organizationId }, select: { name: true } });
      if (!existing) throw new NotFoundException('Knowledge category not found');
      const result = await this.prisma.knowledgeCategory.updateMany({ where: { id, organizationId }, data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.slug !== undefined ? { slug: this.categorySlug(dto.slug) } : dto.name !== undefined ? { slug: this.categorySlug(dto.name) } : {}), ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}) } });
      if (!result.count) throw new NotFoundException('Knowledge category not found');
      return this.prisma.knowledgeCategory.findFirst({ where: { id, organizationId }, include: { _count: { select: { articles: true } } } });
    } catch (error) { this.rethrowMutation(error, 'Category could not be updated.'); }
  }
  async removeCategory(organizationId: string, actor: AuthenticatedUser, id: string) {
    this.assertManager(actor);
    const used = await this.prisma.knowledgeArticle.count({ where: { organizationId, categoryId: id } });
    if (used) throw new ConflictException('Category is still assigned to knowledge articles');
    const result = await this.prisma.knowledgeCategory.deleteMany({ where: { id, organizationId } });
    if (!result.count) throw new NotFoundException('Knowledge category not found');
    return { id, deleted: true };
  }

  async createTag(organizationId: string, actor: AuthenticatedUser, dto: CreateTagDto) {
    this.assertManager(actor);
    try { return await this.prisma.knowledgeTag.create({ data: { organizationId, name: dto.name.trim(), slug: this.categorySlug(dto.slug || dto.name) } }); }
    catch (error) { this.rethrowMutation(error, 'Tag could not be created.'); }
  }
  findAllTags(organizationId: string, actor: AuthenticatedUser) {
    return this.prisma.knowledgeTag.findMany({ where: { organizationId, ...(actor.role === OrganizationRole.AGENT ? { articles: { some: { organizationId, article: { status: ArticleStatus.PUBLISHED } } } } : {}) }, orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true, createdAt: true } });
  }
  async updateTag(organizationId: string, actor: AuthenticatedUser, id: string, dto: UpdateTagDto) {
    this.assertManager(actor);
    try {
      const exists = await this.prisma.knowledgeTag.findFirst({ where: { id, organizationId }, select: { id: true } });
      if (!exists) throw new NotFoundException('Knowledge tag not found');
      const changed = await this.prisma.knowledgeTag.updateMany({ where: { id, organizationId }, data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.slug !== undefined ? { slug: this.categorySlug(dto.slug) } : dto.name !== undefined ? { slug: this.categorySlug(dto.name) } : {}) } });
      if (!changed.count) throw new NotFoundException('Knowledge tag not found');
      return this.prisma.knowledgeTag.findFirst({ where: { id, organizationId }, include: { _count: { select: { articles: true } } } });
    } catch (error) { this.rethrowMutation(error, 'Tag could not be updated.'); }
  }
  async removeTag(organizationId: string, actor: AuthenticatedUser, id: string) {
    this.assertManager(actor);
    const result = await this.prisma.knowledgeTag.deleteMany({ where: { id, organizationId } });
    if (!result.count) throw new NotFoundException('Knowledge tag not found');
    return { id, deleted: true };
  }

  async uploadDocument(organizationId: string, actor: AuthenticatedUser, file: UploadedKnowledgeFile | undefined, articleId?: string) {
    this.assertManager(actor);
    if (!file?.buffer) throw new BadRequestException('A document file is required');
    if (file.size > MAX_FILE_SIZE || file.buffer.byteLength > MAX_FILE_SIZE) throw new PayloadTooLargeException('Documents must be 10 MB or smaller');
    const extension = extname(file.originalname).toLowerCase() as keyof typeof FORMATS;
    const format = FORMATS[extension];
    if (!format || !format.mimeTypes.includes(file.mimetype as never)) throw new UnsupportedMediaTypeException('Only PDF, DOCX, TXT, and MD documents are supported');
    this.validateDocumentSignature(extension, file.buffer);
    if (articleId && !await this.prisma.knowledgeArticle.findFirst({ where: { id: articleId, organizationId }, select: { id: true } })) throw new NotFoundException('Knowledge article not found');
    const checksumSha256 = createHash('sha256').update(file.buffer).digest('hex');
    if (await this.prisma.knowledgeDocument.findFirst({ where: { organizationId, checksumSha256 }, select: { id: true } })) throw new ConflictException('This document has already been uploaded to the organization');
    await mkdir(this.storageDirectory, { recursive: true });
    const storageKey = `${randomBytes(32).toString('hex')}${extension}`;
    const storagePath = this.resolveStorageKey(storageKey);
    const originalName = this.safeOriginalName(file.originalname, extension);
    await writeFile(storagePath, file.buffer, { flag: 'wx', mode: 0o600 });
    try {
      const row = await this.prisma.knowledgeDocument.create({ data: { organizationId, articleId: articleId ?? null, uploadedByUserId: actor.id, originalName, storageKey, mimeType: format.mime, sizeBytes: BigInt(file.buffer.byteLength), checksumSha256, ingestionStatus: DocumentIngestionStatus.PENDING }, select: DOCUMENT_SELECT });
      if (this.processingQueue) {
        try { await this.processingQueue.enqueue({ documentId: row.id, organizationId, checksum: row.checksumSha256 }); }
        catch {
          await this.prisma.knowledgeDocument.updateMany({ where: { id: row.id, organizationId }, data: { ingestionStatus: DocumentIngestionStatus.FAILED, processingCompletedAt: new Date(), processingError: this.processingQueue.enabled ? 'Document could not be queued. Check Redis availability.' : 'Document processing is disabled. Configure Redis and enable RAG processing.' } });
          row.ingestionStatus = DocumentIngestionStatus.FAILED;
          row.processingCompletedAt = new Date();
          row.processingError = this.processingQueue.enabled ? 'Document could not be queued. Check Redis availability.' : 'Document processing is disabled. Configure Redis and enable RAG processing.';
        }
      }
      return this.toSafeDocument(row);
    } catch (error) {
      await rm(storagePath, { force: true }).catch(() => undefined);
      this.rethrowMutation(error, 'Document metadata could not be saved.');
    }
  }

  async findAllDocuments(organizationId: string, actor: AuthenticatedUser, query: QueryDocumentsDto) {
    const page = query.page ?? 1, limit = query.limit ?? 10;
    const where: Prisma.KnowledgeDocumentWhereInput = {
      organizationId,
      ...(actor.role === OrganizationRole.AGENT ? { article: { is: { status: ArticleStatus.PUBLISHED, organizationId } } } : {}),
      ...(query.articleId ? { articleId: query.articleId } : {}),
      ...((query.search || query.fileType) ? { AND: [
        ...(query.search ? [{ originalName: { contains: query.search, mode: 'insensitive' as const } }] : []),
        ...(query.fileType ? [{ originalName: { endsWith: `.${query.fileType}`, mode: 'insensitive' as const } }] : []),
      ] } : {}),
    };
    const [rows, totalCount] = await Promise.all([
      this.prisma.knowledgeDocument.findMany({ where, select: DOCUMENT_SELECT, orderBy: { createdAt: query.sortOrder ?? 'desc' }, skip: (page - 1) * limit, take: limit }),
      this.prisma.knowledgeDocument.count({ where }),
    ]);
    return { data: rows.map((row) => this.toSafeDocument(row)), meta: { totalCount, currentPage: page, limit, totalPages: totalCount ? Math.ceil(totalCount / limit) : 0 } };
  }
  async findDocument(organizationId: string, actor: AuthenticatedUser, id: string) {
    const document = await this.findAuthorizedDocument(organizationId, actor, id);
    return this.toSafeDocument(document);
  }
  async getDocumentProcessingStatus(organizationId: string, actor: AuthenticatedUser, id: string) {
    const document = await this.findAuthorizedDocument(organizationId, actor, id);
    return { id: document.id, ingestionStatus: document.ingestionStatus, processingStartedAt: document.processingStartedAt, processingCompletedAt: document.processingCompletedAt, processingError: document.processingError, chunkCount: document.chunkCount };
  }
  async reprocessDocument(organizationId: string, actor: AuthenticatedUser, id: string) {
    this.assertManager(actor);
    const document = await this.prisma.knowledgeDocument.findFirst({ where: { id, organizationId }, select: { id: true, checksumSha256: true } });
    if (!document) throw new NotFoundException('Knowledge document not found');
    // Keep existing vectors until processing succeeds. The vector store replaces
    // them atomically after extraction and local embedding generation complete.
    await this.prisma.knowledgeDocument.updateMany({ where: { id, organizationId }, data: { ingestionStatus: DocumentIngestionStatus.PENDING, processingStartedAt: null, processingCompletedAt: null, processingError: null } });
    try { await this.processingQueue?.enqueue({ documentId: id, organizationId, checksum: document.checksumSha256 }); }
    catch {
      await this.prisma.knowledgeDocument.updateMany({ where: { id, organizationId }, data: { ingestionStatus: DocumentIngestionStatus.FAILED, processingCompletedAt: new Date(), processingError: 'Document could not be queued. Check processing configuration.' } });
    }
    return this.getDocumentProcessingStatus(organizationId, actor, id);
  }
  async readDocumentForProcessing(organizationId: string, id: string) {
    const document = await this.prisma.knowledgeDocument.findFirst({ where: { id, organizationId }, select: { id: true, articleId: true, originalName: true, storageKey: true, checksumSha256: true } });
    if (!document) throw new NotFoundException('Knowledge document not found');
    const path = this.resolveStorageKey(document.storageKey);
    try { await stat(path); return { ...document, buffer: await readFile(path) }; }
    catch { throw new NotFoundException('Document file is unavailable'); }
  }
  async getDocumentFile(organizationId: string, actor: AuthenticatedUser, id: string) {
    const document = await this.findAuthorizedDocument(organizationId, actor, id);
    const storagePath = this.resolveStorageKey(document.storageKey);
    try { await stat(storagePath); }
    catch { throw new NotFoundException('Document file is unavailable'); }
    return { path: storagePath, originalName: document.originalName, mimeType: document.mimeType };
  }
  async removeDocument(organizationId: string, actor: AuthenticatedUser, id: string) {
    this.assertManager(actor);
    const document = await this.prisma.knowledgeDocument.findFirst({ where: { id, organizationId }, select: { id: true, storageKey: true } });
    if (!document) throw new NotFoundException('Knowledge document not found');
    const path = this.resolveStorageKey(document.storageKey); const tombstone = `${path}.delete-${randomBytes(8).toString('hex')}`;
    let moved = false;
    try { await rename(path, tombstone); moved = true; } catch (error) { if (this.errorCode(error) !== 'ENOENT') throw error; }
    try {
      await this.prisma.knowledgeDocument.deleteMany({ where: { id, organizationId } });
      if (moved) await rm(tombstone, { force: true });
      return { id, deleted: true };
    } catch (error) {
      if (moved) await rename(tombstone, path).catch(() => undefined);
      throw error;
    }
  }

  private async changeArticleStatus(organizationId: string, actor: AuthenticatedUser, id: string, status: ArticleStatus) {
    const article = await this.prisma.knowledgeArticle.findFirst({ where: { id, organizationId }, select: { id: true, status: true, publishedAt: true } });
    if (!article) throw new NotFoundException('Knowledge article not found');
    const publishedAt = status === ArticleStatus.PUBLISHED ? article.publishedAt ?? new Date() : article.publishedAt;
    await this.prisma.knowledgeArticle.updateMany({ where: { id, organizationId }, data: { status, publishedAt, updatedByUserId: actor.id } });
    return this.findArticleById(organizationId, actor, id);
  }
  private async assertCategory(tx: Prisma.TransactionClient, organizationId: string, categoryId?: string | null) {
    if (categoryId === undefined || categoryId === null) return;
    if (!await tx.knowledgeCategory.findFirst({ where: { id: categoryId, organizationId }, select: { id: true } })) throw new NotFoundException('Knowledge category not found in this organization');
  }
  private async assertTags(tx: Prisma.TransactionClient, organizationId: string, tagIds: string[]) {
    if (!tagIds.length) return;
    const count = await tx.knowledgeTag.count({ where: { organizationId, id: { in: tagIds } } });
    if (count !== tagIds.length) throw new NotFoundException('One or more knowledge tags were not found in this organization');
  }
  private async findAuthorizedDocument(organizationId: string, actor: AuthenticatedUser, id: string): Promise<DocumentFileRecord> {
    const where: Prisma.KnowledgeDocumentWhereInput = { id, organizationId, ...(actor.role === OrganizationRole.AGENT ? { article: { is: { status: ArticleStatus.PUBLISHED, organizationId } } } : {}) };
    const row = await this.prisma.knowledgeDocument.findFirst({ where, select: DOCUMENT_FILE_SELECT });
    if (!row) throw new NotFoundException('Knowledge document not found');
    return row;
  }
  private validateDocumentSignature(extension: keyof typeof FORMATS, buffer: Buffer) {
    if (extension === '.pdf' && buffer.subarray(0, 5).toString('ascii') !== '%PDF-') throw new UnsupportedMediaTypeException('The PDF file signature is invalid');
    if (extension === '.docx' && (buffer.subarray(0, 4).toString('ascii') !== 'PK\u0003\u0004' || !buffer.includes(Buffer.from('word/document.xml')))) throw new UnsupportedMediaTypeException('The DOCX file signature is invalid');
    if ((extension === '.txt' || extension === '.md') && (buffer.includes(0) || Buffer.from(buffer.toString('utf8'), 'utf8').compare(buffer) !== 0)) throw new UnsupportedMediaTypeException('The text document encoding is invalid');
  }
  private safeOriginalName(original: string, extension: string) {
    const leaf = basename(original.replace(/[\\/]/g, '/')).split('').filter((character) => { const code = character.charCodeAt(0); return code >= 32 && code !== 127; }).join('').trim();
    const stem = basename(leaf, extname(leaf)).slice(0, 230).trim() || 'document';
    return `${stem}${extension}`;
  }
  private resolveStorageKey(storageKey: string) {
    if (!/^[a-f0-9]{64}\.(pdf|docx|txt|md)$/.test(storageKey)) throw new NotFoundException('Document file is unavailable');
    const path = resolve(this.storageDirectory, storageKey);
    if (isAbsolute(storageKey) || !path.startsWith(`${this.storageDirectory}/`) && !path.startsWith(`${this.storageDirectory}\\`)) throw new NotFoundException('Document file is unavailable');
    return path;
  }
  private articleSlug(value: string): string { return normalizeSlug({ value }) || 'article'; }
  private categorySlug(value: string): string { return normalizeSlug({ value }) || 'category'; }
  private assertManager(actor: AuthenticatedUser) { if (actor.role !== OrganizationRole.OWNER && actor.role !== OrganizationRole.ADMIN) throw new ForbiddenException('Only organization owners and admins can manage knowledge base content'); }
  private toArticle(article: ArticleRecord) {
    return { ...article, tags: article.tags.map(({ tag }) => tag), documents: article.documents.map((document) => ({ ...document, sizeBytes: Number(document.sizeBytes) })) };
  }
  private toSafeDocument(document: DocumentRecord | DocumentFileRecord) { return { id: document.id, articleId: document.articleId, originalName: document.originalName, mimeType: document.mimeType, sizeBytes: Number(document.sizeBytes), checksumSha256: document.checksumSha256, ingestionStatus: document.ingestionStatus, createdAt: document.createdAt, updatedAt: document.updatedAt }; }
  private rethrowMutation(error: unknown, message: string): never {
    if (error instanceof BadRequestException || error instanceof ConflictException || error instanceof ForbiddenException || error instanceof NotFoundException || error instanceof PayloadTooLargeException || error instanceof UnsupportedMediaTypeException) throw error;
    if (this.errorCode(error) === 'P2002') throw new ConflictException('A knowledge resource with that name or slug already exists');
    if (this.errorCode(error) === 'P2003' || this.errorCode(error) === 'P2025') throw new ConflictException('The knowledge resource is still referenced by related records');
    throw new InternalServerErrorException(message);
  }
  private errorCode(error: unknown) { return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined; }
}
