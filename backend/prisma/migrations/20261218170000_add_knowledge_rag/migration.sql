CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "knowledge_documents"
  ADD COLUMN "processing_started_at" TIMESTAMP(3),
  ADD COLUMN "processing_completed_at" TIMESTAMP(3),
  ADD COLUMN "processing_error" VARCHAR(500),
  ADD COLUMN "chunk_count" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "knowledge_chunks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "article_id" UUID,
  "chunk_index" INTEGER NOT NULL,
  "content" TEXT NOT NULL,
  "character_count" INTEGER NOT NULL,
  "token_count" INTEGER NOT NULL,
  "content_sha256" CHAR(64) NOT NULL,
  "embedding" vector(1536) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "knowledge_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_chunks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_chunks_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "knowledge_articles"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "knowledge_chunks_nonnegative_index" CHECK ("chunk_index" >= 0),
  CONSTRAINT "knowledge_chunks_positive_counts" CHECK ("character_count" > 0 AND "token_count" > 0)
);

CREATE UNIQUE INDEX "knowledge_chunks_document_id_chunk_index_key" ON "knowledge_chunks"("document_id", "chunk_index");
CREATE INDEX "knowledge_chunks_organization_id_document_id_idx" ON "knowledge_chunks"("organization_id", "document_id");
CREATE INDEX "knowledge_chunks_article_id_idx" ON "knowledge_chunks"("article_id");
CREATE INDEX "knowledge_chunks_embedding_hnsw_idx" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);
