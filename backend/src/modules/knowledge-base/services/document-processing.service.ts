import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../../database/prisma.service';
import { DocumentExtractionService } from './document-extraction.service';
import { TextChunkingService } from './text-chunking.service';
import { EmbeddingService } from './embedding.service';
import { KnowledgeBaseService } from '../knowledge-base.service';
import { KnowledgeVectorStoreService } from './knowledge-vector-store.service';
import type { DocumentJob } from './document-processing-queue.service';
import { DocumentIngestionStatus } from '../../../generated/prisma/enums';

@Injectable()
export class DocumentProcessingService {
  constructor(private readonly prisma: PrismaService, private readonly knowledge: KnowledgeBaseService, private readonly extraction: DocumentExtractionService, private readonly chunking: TextChunkingService, private readonly embeddings: EmbeddingService, private readonly vectors: KnowledgeVectorStoreService) {}

  async process(job: DocumentJob) {
    const claimed = await this.prisma.knowledgeDocument.updateMany({ where: { id: job.documentId, organizationId: job.organizationId, checksumSha256: job.checksum, ingestionStatus: { in: [DocumentIngestionStatus.PENDING, DocumentIngestionStatus.FAILED] } }, data: { ingestionStatus: DocumentIngestionStatus.PROCESSING, processingStartedAt: new Date(), processingCompletedAt: null, processingError: null } });
    if (!claimed.count) return;
    try {
      const stored = await this.knowledge.readDocumentForProcessing(job.organizationId, job.documentId);
      if (stored.checksumSha256 !== job.checksum) throw new Error('Document checksum changed during processing');
      const text = await this.extraction.extract(stored.buffer, stored.originalName);
      const chunks = this.chunking.chunk(text);
      if (!chunks.length) throw new Error('No readable text was found in the document');
      const vectors = await this.embeddings.embed(chunks.map((chunk) => chunk.content));
      await this.vectors.replaceDocumentChunks(job.organizationId, job.documentId, chunks.map((chunk, index) => ({ articleId: stored.articleId, index: chunk.index, content: chunk.content, characterCount: chunk.characterCount, tokenCount: chunk.tokenCount, checksum: createHash('sha256').update(chunk.content).digest('hex'), embedding: vectors[index] })));
      await this.prisma.knowledgeDocument.updateMany({ where: { id: job.documentId, organizationId: job.organizationId, checksumSha256: job.checksum }, data: { ingestionStatus: DocumentIngestionStatus.COMPLETED, processingCompletedAt: new Date(), processingError: null, chunkCount: chunks.length } });
    } catch (error) {
      const message = error instanceof ServiceUnavailableException && /Ollama/i.test(error.message)
        ? error.message.slice(0, 500)
        : 'Document processing failed. Check worker configuration and logs.';
      await this.prisma.knowledgeDocument.updateMany({ where: { id: job.documentId, organizationId: job.organizationId, checksumSha256: job.checksum }, data: { ingestionStatus: DocumentIngestionStatus.FAILED, processingCompletedAt: new Date(), processingError: message } });
      throw error instanceof Error ? error : new Error('Document processing failed');
    }
  }
}
