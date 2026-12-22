import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import { DocumentProcessingService } from './document-processing.service';
import { DocumentJob, KNOWLEDGE_DOCUMENT_QUEUE } from './document-processing-queue.service';

@Injectable()
export class DocumentProcessingWorkerService implements OnModuleInit, OnModuleDestroy {
  private worker?: Worker<DocumentJob>;
  constructor(private readonly config: ConfigService, private readonly processor: DocumentProcessingService) {}
  onModuleInit() {
    if (this.config.get<string>('RAG_PROCESSING_ENABLED') !== 'true') return;
    const url = this.config.get<string>('REDIS_URL');
    if (!url) throw new Error('RAG_PROCESSING_ENABLED requires REDIS_URL');
    this.worker = new Worker<DocumentJob>(KNOWLEDGE_DOCUMENT_QUEUE, (job) => this.processor.process(job.data), { connection: { url, maxRetriesPerRequest: null }, concurrency: Number(this.config.get<string>('RAG_WORKER_CONCURRENCY') || 2) });
    this.worker.on('error', () => undefined);
  }
  async onModuleDestroy() { await this.worker?.close(); }
}
