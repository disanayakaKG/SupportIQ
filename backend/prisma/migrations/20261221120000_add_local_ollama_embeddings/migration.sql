-- Preserve any existing OpenAI vectors while introducing local 384-dimension vectors.
-- Rows are moved to embedding_local only when their source document is reprocessed.
ALTER TABLE "knowledge_chunks" ALTER COLUMN "embedding" DROP NOT NULL;
ALTER TABLE "knowledge_chunks" ADD COLUMN "embedding_local" vector(384);

CREATE INDEX "knowledge_chunks_embedding_local_hnsw_idx"
  ON "knowledge_chunks" USING hnsw ("embedding_local" vector_cosine_ops)
  WHERE "embedding_local" IS NOT NULL;
