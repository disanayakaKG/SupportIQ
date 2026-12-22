import { ConflictException, ForbiddenException, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ArticleStatus, OrganizationRole } from '../../generated/prisma/enums';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-request.interface';
import { KnowledgeBaseService, type UploadedKnowledgeFile } from './knowledge-base.service';

const org = '11111111-1111-4111-8111-111111111111', userId = '22222222-2222-4222-8222-222222222222', articleId = '33333333-3333-4333-8333-333333333333', categoryId = '44444444-4444-4444-8444-444444444444', tagId = '55555555-5555-4555-8555-555555555555';
const owner: AuthenticatedUser = { id: userId, email: 'owner@example.com', organizationId: org, role: OrganizationRole.OWNER, sessionId: 'session-1' };
const agent: AuthenticatedUser = { ...owner, role: OrganizationRole.AGENT };
const article = { id: articleId, organizationId: org, categoryId: null, createdByUserId: userId, updatedByUserId: null, title: 'Hello Knowledge Base', slug: 'hello-knowledge-base', summary: null, content: 'A sufficiently long article body.', status: ArticleStatus.DRAFT, publishedAt: null, createdAt: new Date(), updatedAt: new Date(), category: null, createdBy: { id: userId, firstName: 'Owner', lastName: 'One' }, updatedBy: null, tags: [], documents: [] };

describe('KnowledgeBaseService', () => {
  let service: KnowledgeBaseService; let prisma: any; let tx: any; let createdStorageKey: string | undefined;
  beforeEach(() => {
    createdStorageKey = undefined;
    tx = {
      knowledgeCategory: { findFirst: jest.fn() }, knowledgeTag: { count: jest.fn().mockResolvedValue(0) },
      knowledgeArticle: { create: jest.fn().mockResolvedValue({ id: articleId }), findFirstOrThrow: jest.fn().mockResolvedValue(article), findFirst: jest.fn(), updateMany: jest.fn() },
      knowledgeArticleTag: { createMany: jest.fn(), deleteMany: jest.fn() },
    };
    prisma = {
      $transaction: jest.fn((callback: (value: any) => unknown) => callback(tx)),
      knowledgeArticle: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), findFirstOrThrow: jest.fn(), updateMany: jest.fn() },
      knowledgeCategory: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
      knowledgeTag: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
      knowledgeDocument: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn((args: any) => { createdStorageKey = args.data.storageKey; return Promise.resolve({ ...args.data, id: 'document-1', sizeBytes: BigInt(args.data.sizeBytes), ingestionStatus: 'PENDING', createdAt: new Date(), updatedAt: new Date() }); }), findMany: jest.fn(), count: jest.fn(), deleteMany: jest.fn() },
    };
    service = new KnowledgeBaseService(prisma);
  });
  afterEach(async () => { if (createdStorageKey) await rm(resolve(process.cwd(), 'storage', 'knowledge-base', createdStorageKey), { force: true }); });

  it('creates a draft article with a normalized slug and organization-owned associations', async () => {
    tx.knowledgeCategory.findFirst.mockResolvedValue({ id: categoryId }); tx.knowledgeTag.count.mockResolvedValue(1);
    const result = await service.createArticle(org, owner, { title: '  Hello Knowledge Base  ', content: '  A sufficiently long article body.  ', categoryId, tags: [tagId] });
    expect(tx.knowledgeArticle.create.mock.calls[0][0].data).toMatchObject({ organization: { connect: { id: org } }, createdBy: { connect: { id: userId } }, category: { connect: { organizationId_id: { organizationId: org, id: categoryId } } }, title: 'Hello Knowledge Base', slug: 'hello-knowledge-base', content: 'A sufficiently long article body.', status: ArticleStatus.DRAFT });
    expect(tx.knowledgeArticleTag.createMany).toHaveBeenCalledWith({ data: [{ organizationId: org, articleId, tagId }] }); expect(result.status).toBe(ArticleStatus.DRAFT);
  });
  it('rejects an article category from another organization', async () => {
    tx.knowledgeCategory.findFirst.mockResolvedValue(null);
    await expect(service.createArticle(org, owner, { title: 'Knowledge article', content: 'A sufficiently long article body.', categoryId })).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.knowledgeArticle.create).not.toHaveBeenCalled();
  });
  it('rejects tag ids that do not all belong to the current organization', async () => {
    tx.knowledgeTag.count.mockResolvedValue(0);
    await expect(service.createArticle(org, owner, { title: 'Knowledge article', content: 'A sufficiently long article body.', tags: [tagId] })).rejects.toBeInstanceOf(NotFoundException);
  });
  it('maps duplicate article slugs to a conflict', async () => {
    tx.knowledgeArticle.create.mockRejectedValue({ code: 'P2002' });
    await expect(service.createArticle(org, owner, { title: 'Knowledge article', content: 'A sufficiently long article body.' })).rejects.toBeInstanceOf(ConflictException);
  });
  it('defaults agent queries to published content and blocks draft or archive requests', async () => {
    prisma.knowledgeArticle.findMany.mockResolvedValue([]); prisma.knowledgeArticle.count.mockResolvedValue(0);
    await service.findAllArticles(org, agent, { page: 1, limit: 10, sortOrder: 'desc' });
    expect(prisma.knowledgeArticle.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: org, status: { in: [ArticleStatus.PUBLISHED] } });
    await expect(service.findAllArticles(org, agent, { status: ArticleStatus.DRAFT })).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('returns not found when an agent requests a draft article directly', async () => {
    prisma.knowledgeArticle.findFirst.mockResolvedValue(article);
    await expect(service.findArticleById(org, agent, articleId)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.knowledgeArticle.findFirst.mock.calls[0][0].where).toEqual({ id: articleId, organizationId: org });
  });
  it('archives rather than physically deleting article history', async () => {
    prisma.knowledgeArticle.findFirst.mockResolvedValue({ id: articleId, status: ArticleStatus.PUBLISHED, publishedAt: new Date() });
    prisma.knowledgeArticle.updateMany.mockResolvedValue({ count: 1 }); prisma.knowledgeArticle.findFirst.mockResolvedValueOnce({ id: articleId, status: ArticleStatus.PUBLISHED, publishedAt: new Date() }).mockResolvedValueOnce({ ...article, status: ArticleStatus.ARCHIVED });
    await service.removeArticle(org, owner, articleId);
    expect(prisma.knowledgeArticle.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: articleId, organizationId: org }, data: expect.objectContaining({ status: ArticleStatus.ARCHIVED }) }));
  });
  it('prevents deletion of a category referenced by articles', async () => {
    prisma.knowledgeArticle.count.mockResolvedValue(1);
    await expect(service.removeCategory(org, owner, categoryId)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.knowledgeCategory.deleteMany).not.toHaveBeenCalled();
  });
  it.each([
    ['DOCX', 'guide.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.from('word/document.xml')])],
    ['TXT', 'guide.txt', 'text/plain', Buffer.from('Plain text content')],
    ['Markdown', 'guide.md', 'text/markdown', Buffer.from('# Guide\nUseful content')],
  ])('accepts an allowed %s document format', async (_label, originalname, mimetype, buffer) => {
    const result = await service.uploadDocument(org, owner, { originalname, mimetype, size: buffer.length, buffer });
    expect(result.originalName).toBe(originalname); expect(result.ingestionStatus).toBe('PENDING');
  });
  it('stores an allowed PDF privately with a checksum and pending ingestion metadata', async () => {
    const buffer = Buffer.from('%PDF-1.7\nexample'); const file: UploadedKnowledgeFile = { originalname: '../private/manual.PDF', mimetype: 'application/pdf', size: buffer.length, buffer };
    const response = await service.uploadDocument(org, owner, file);
    expect(response).toMatchObject({ originalName: 'manual.pdf', mimeType: 'application/pdf', ingestionStatus: 'PENDING', checksumSha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(response).not.toHaveProperty('storageKey'); expect(response).not.toHaveProperty('organizationId'); expect(response).not.toHaveProperty('uploadedByUserId');
  });
  it('rejects unsupported MIME and spoofed PDF signatures', async () => {
    await expect(service.uploadDocument(org, owner, { originalname: 'test.exe', mimetype: 'application/octet-stream', size: 4, buffer: Buffer.from('test') })).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
    await expect(service.uploadDocument(org, owner, { originalname: 'test.pdf', mimetype: 'application/pdf', size: 4, buffer: Buffer.from('nope') })).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
    expect(prisma.knowledgeDocument.create).not.toHaveBeenCalled();
  });
  it('rejects a document whose checksum already exists in the organization', async () => {
    prisma.knowledgeDocument.findFirst.mockResolvedValue({ id: 'document-existing' });
    await expect(service.uploadDocument(org, owner, { originalname: 'manual.pdf', mimetype: 'application/pdf', size: 9, buffer: Buffer.from('%PDF-1.7') })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.knowledgeDocument.create).not.toHaveBeenCalled();
  });
  it('does not return an unassociated private document to an agent', async () => {
    prisma.knowledgeDocument.findFirst.mockResolvedValue(null);
    await expect(service.findDocument(org, agent, 'document-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.knowledgeDocument.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'document-1', organizationId: org, article: { is: { status: ArticleStatus.PUBLISHED, organizationId: org } } });
  });
  it('rejects oversized documents before writing them', async () => {
    await expect(service.uploadDocument(org, owner, { originalname: 'large.pdf', mimetype: 'application/pdf', size: 10 * 1024 * 1024 + 1, buffer: Buffer.from('%PDF-') })).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(prisma.knowledgeDocument.create).not.toHaveBeenCalled();
  });
  it('cleans the private file if metadata persistence fails', async () => {
    prisma.knowledgeDocument.create.mockImplementationOnce((args: any) => { createdStorageKey = args.data.storageKey; return Promise.reject({ code: 'P2002' }); });
    await expect(service.uploadDocument(org, owner, { originalname: 'manual.pdf', mimetype: 'application/pdf', size: 9, buffer: Buffer.from('%PDF-1.7\n') })).rejects.toBeInstanceOf(ConflictException);
    expect(createdStorageKey).toBeTruthy();
  });
});
