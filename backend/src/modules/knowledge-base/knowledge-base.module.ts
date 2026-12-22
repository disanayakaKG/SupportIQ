import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { KnowledgeBaseController } from './knowledge-base.controller';
import { KnowledgeBaseService } from './knowledge-base.service';
import { DocumentExtractionService } from './services/document-extraction.service';
import { TextCleaningService } from './services/text-cleaning.service';
import { TextChunkingService } from './services/text-chunking.service';
import { EmbeddingService } from './services/embedding.service';
import { KnowledgeVectorStoreService } from './services/knowledge-vector-store.service';
import { DocumentProcessingQueueService } from './services/document-processing-queue.service';
import { DocumentProcessingService } from './services/document-processing.service';
import { DocumentProcessingWorkerService } from './services/document-processing-worker.service';
import { SemanticSearchService } from './services/semantic-search.service';
import { LocalLlmService } from './services/local-llm.service';
import { RagAnswerService } from './services/rag-answer.service';

@Module({ imports: [AuthModule], controllers: [KnowledgeBaseController], providers: [KnowledgeBaseService, TextCleaningService, TextChunkingService, DocumentExtractionService, EmbeddingService, KnowledgeVectorStoreService, DocumentProcessingQueueService, DocumentProcessingService, DocumentProcessingWorkerService, SemanticSearchService, LocalLlmService, RagAnswerService], exports: [KnowledgeBaseService] })
export class KnowledgeBaseModule {}
