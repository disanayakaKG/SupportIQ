import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';

@Injectable()
export class KnowledgeVectorStoreService {
  constructor(private readonly prisma: PrismaService) {}

  private validateVector(vector: number[]) {
    if (vector.length !== 384 || vector.some((value) => !Number.isFinite(value))) {
      throw new Error('Knowledge vectors must contain exactly 384 finite numbers.');
    }
  }

  async replaceDocumentChunks(organizationId: string, documentId: string, chunks: Array<{ articleId: string | null; index: number; content: string; characterCount: number; tokenCount: number; checksum: string; embedding: number[] }>) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`DELETE FROM "knowledge_chunks" WHERE "organization_id" = ${organizationId}::uuid AND "document_id" = ${documentId}::uuid`);
      for (const chunk of chunks) {
        this.validateVector(chunk.embedding);
        const vector = `[${chunk.embedding.join(',')}]`;
        await tx.$executeRaw(Prisma.sql`INSERT INTO "knowledge_chunks" ("id", "organization_id", "document_id", "article_id", "chunk_index", "content", "character_count", "token_count", "content_sha256", "embedding_local", "created_at", "updated_at") VALUES (gen_random_uuid(), ${organizationId}::uuid, ${documentId}::uuid, ${chunk.articleId}::uuid, ${chunk.index}, ${chunk.content}, ${chunk.characterCount}, ${chunk.tokenCount}, ${chunk.checksum}, ${vector}::vector, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`);
      }
    });
  }

  deleteDocument(organizationId: string, documentId: string) {
    return this.prisma.$executeRaw(Prisma.sql`DELETE FROM "knowledge_chunks" WHERE "organization_id" = ${organizationId}::uuid AND "document_id" = ${documentId}::uuid`);
  }

  search(organizationId: string, vector: number[], topK: number, minimumSimilarity: number, includeUnpublished: boolean) {
    this.validateVector(vector);
    const vectorLiteral = `[${vector.join(',')}]`;
    const articleFilter = includeUnpublished ? Prisma.empty : Prisma.sql`AND (kc."article_id" IS NOT NULL AND ka."status" = 'PUBLISHED')`;
    return this.prisma.$queryRaw<Array<{ chunkId: string; content: string; similarity: number; articleId: string | null; articleTitle: string | null; documentId: string; documentName: string; chunkIndex: number }>>(Prisma.sql`
      SELECT kc."id" AS "chunkId", kc."content", (1 - (kc."embedding_local" <=> ${vectorLiteral}::vector))::float8 AS "similarity",
        ka."id" AS "articleId", ka."title" AS "articleTitle", kd."id" AS "documentId", kd."original_name" AS "documentName", kc."chunk_index" AS "chunkIndex"
      FROM "knowledge_chunks" kc
      INNER JOIN "knowledge_documents" kd ON kd."id" = kc."document_id" AND kd."organization_id" = ${organizationId}::uuid
      LEFT JOIN "knowledge_articles" ka ON ka."id" = kc."article_id" AND ka."organization_id" = ${organizationId}::uuid
      WHERE kc."organization_id" = ${organizationId}::uuid AND kd."ingestion_status" = 'COMPLETED'
        AND (kc."article_id" IS NULL OR ka."id" IS NOT NULL) ${articleFilter}
        AND kc."embedding_local" IS NOT NULL
        AND (1 - (kc."embedding_local" <=> ${vectorLiteral}::vector)) >= ${minimumSimilarity}
      ORDER BY kc."embedding_local" <=> ${vectorLiteral}::vector LIMIT ${topK}`);
  }
}
