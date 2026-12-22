import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';

export interface DocumentJob { documentId: string; organizationId: string; checksum: string }
export const KNOWLEDGE_DOCUMENT_QUEUE = 'knowledge-document-processing';

@Injectable()
export class DocumentProcessingQueueService implements OnModuleDestroy {
  private readonly queue?: Queue<DocumentJob>;
  readonly enabled: boolean;
  constructor(config: ConfigService) {
    this.enabled = config.get<string>('RAG_PROCESSING_ENABLED') === 'true';
    const url = config.get<string>('REDIS_URL');
    if (this.enabled && !url) throw new Error('RAG_PROCESSING_ENABLED requires REDIS_URL');
    if (this.enabled && url) this.queue = new Queue<DocumentJob>(KNOWLEDGE_DOCUMENT_QUEUE, { connection: { url, maxRetriesPerRequest: 1 }, defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 2_000 }, removeOnComplete: 500, removeOnFail: 1000 } });
  }
  async enqueue(job: DocumentJob): Promise<void> {
    if (!this.queue) throw new Error('Document processing is disabled. Configure REDIS_URL and RAG_PROCESSING_ENABLED=true.');
    await this.queue.add('ingest', job, { jobId: `${job.documentId}-${job.checksum}` });
  }
  async onModuleDestroy() { await this.queue?.close(); }
}
