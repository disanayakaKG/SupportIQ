import { ArgumentsHost, Catch, Controller, Delete, ExceptionFilter, Get, HttpException, Optional, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UploadedFile, UseFilters, UseGuards, UseInterceptors, Body } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateArticleDto } from './dto/create-article.dto';
import { QueryArticlesDto } from './dto/query-articles.dto';
import { UpdateArticleDto } from './dto/update-article.dto';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CreateTagDto } from './dto/create-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';
import { QueryDocumentsDto } from './dto/query-documents.dto';
import { UploadDocumentDto } from './dto/upload-document.dto';
import { KnowledgeBaseService, type UploadedKnowledgeFile } from './knowledge-base.service';
import type { Response } from 'express';
import { SemanticSearchDto } from './dto/semantic-search.dto';
import { SemanticSearchService } from './services/semantic-search.service';
import { RagAnswerDto } from './dto/rag-answer.dto';
import { RagAnswerService } from './services/rag-answer.service';

@Catch()
class KnowledgeUploadExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) return response.status(exception.getStatus()).json(exception.getResponse());
    const code = typeof exception === 'object' && exception !== null && 'code' in exception ? String(exception.code) : '';
    if (code === 'LIMIT_FILE_SIZE') return response.status(413).json({ statusCode: 413, message: 'Documents must be 10 MB or smaller' });
    if (code.startsWith('LIMIT_')) return response.status(400).json({ statusCode: 400, message: 'Invalid document upload' });
    return response.status(400).json({ statusCode: 400, message: 'Document upload could not be processed' });
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('knowledge-base')
export class KnowledgeBaseController {
  constructor(private readonly service: KnowledgeBaseService, private readonly ragAnswer: RagAnswerService, @Optional() private readonly semanticSearch?: SemanticSearchService) {}

  @Post('search') search(@Req() req: AuthenticatedRequest, @Body() dto: SemanticSearchDto) { if (!this.semanticSearch) throw new HttpException('Semantic search is not configured', 503); return this.semanticSearch.search(req.user, dto); }
  @Post('answer') answer(@Req() req: AuthenticatedRequest, @Body() dto: RagAnswerDto) { return this.ragAnswer.answer(req.user, dto.question, dto.topK); }

  @Post('articles') @Roles('OWNER', 'ADMIN') createArticle(@Req() req: AuthenticatedRequest, @Body() dto: CreateArticleDto) { return this.service.createArticle(req.user.organizationId, req.user, dto); }
  @Get('articles') findArticles(@Req() req: AuthenticatedRequest, @Query() query: QueryArticlesDto) { return this.service.findAllArticles(req.user.organizationId, req.user, query); }
  @Get('articles/:id') findArticle(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.findArticleById(req.user.organizationId, req.user, id); }
  @Patch('articles/:id') @Roles('OWNER', 'ADMIN') updateArticle(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateArticleDto) { return this.service.updateArticle(req.user.organizationId, req.user, id, dto); }
  @Patch('articles/:id/publish') @Roles('OWNER', 'ADMIN') publishArticle(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.publishArticle(req.user.organizationId, req.user, id); }
  @Patch('articles/:id/archive') @Roles('OWNER', 'ADMIN') archiveArticle(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.archiveArticle(req.user.organizationId, req.user, id); }
  @Delete('articles/:id') @Roles('OWNER', 'ADMIN') removeArticle(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.removeArticle(req.user.organizationId, req.user, id); }

  @Post('categories') @Roles('OWNER', 'ADMIN') createCategory(@Req() req: AuthenticatedRequest, @Body() dto: CreateCategoryDto) { return this.service.createCategory(req.user.organizationId, req.user, dto); }
  @Get('categories') findCategories(@Req() req: AuthenticatedRequest) { return this.service.findAllCategories(req.user.organizationId, req.user); }
  @Get('categories/:id') findCategory(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.findCategoryById(req.user.organizationId, req.user, id); }
  @Patch('categories/:id') @Roles('OWNER', 'ADMIN') updateCategory(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) { return this.service.updateCategory(req.user.organizationId, req.user, id, dto); }
  @Delete('categories/:id') @Roles('OWNER', 'ADMIN') removeCategory(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.removeCategory(req.user.organizationId, req.user, id); }

  @Post('tags') @Roles('OWNER', 'ADMIN') createTag(@Req() req: AuthenticatedRequest, @Body() dto: CreateTagDto) { return this.service.createTag(req.user.organizationId, req.user, dto); }
  @Get('tags') findTags(@Req() req: AuthenticatedRequest) { return this.service.findAllTags(req.user.organizationId, req.user); }
  @Patch('tags/:id') @Roles('OWNER', 'ADMIN') updateTag(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTagDto) { return this.service.updateTag(req.user.organizationId, req.user, id, dto); }
  @Delete('tags/:id') @Roles('OWNER', 'ADMIN') removeTag(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.removeTag(req.user.organizationId, req.user, id); }

  @Post('documents') @Roles('OWNER', 'ADMIN') @UseFilters(KnowledgeUploadExceptionFilter) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  uploadDocument(@Req() req: AuthenticatedRequest, @UploadedFile() file: UploadedKnowledgeFile | undefined, @Body() dto: UploadDocumentDto) { return this.service.uploadDocument(req.user.organizationId, req.user, file, dto.articleId); }
  @Get('documents') findDocuments(@Req() req: AuthenticatedRequest, @Query() query: QueryDocumentsDto) { return this.service.findAllDocuments(req.user.organizationId, req.user, query); }
  @Get('documents/:id') findDocument(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.findDocument(req.user.organizationId, req.user, id); }
  @Get('documents/:id/status') documentStatus(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.getDocumentProcessingStatus(req.user.organizationId, req.user, id); }
  @Post('documents/:id/reprocess') @Roles('OWNER', 'ADMIN') reprocessDocument(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.reprocessDocument(req.user.organizationId, req.user, id); }
  @Get('documents/:id/download') async downloadDocument(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Res() response: Response) {
    const file = await this.service.getDocumentFile(req.user.organizationId, req.user, id);
    response.setHeader('Content-Type', file.mimeType); response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('Cache-Control', 'private, no-store');
    response.download(file.path, file.originalName, (error) => { if (error && !response.headersSent) response.status(404).json({ statusCode: 404, message: 'Document file is unavailable' }); });
  }
  @Delete('documents/:id') @Roles('OWNER', 'ADMIN') removeDocument(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.removeDocument(req.user.organizationId, req.user, id); }
}
