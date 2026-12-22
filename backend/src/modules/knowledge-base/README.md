# Knowledge Base and local RAG

Knowledge Base routes are authenticated under `/api/knowledge-base`. Article,
document, category, tag, and vector access is scoped to the authenticated
organization. Agents search completed document chunks attached to published
articles; owners and admins can search other article states.

## Local embedding setup

SupportIQ uses Ollama locally for both document ingestion and query embeddings.
The default model is `all-minilm` (384 dimensions). No OpenAI key or paid
embedding API is used. Install Ollama from [ollama.com](https://ollama.com/),
then in a terminal run:

```powershell
ollama pull all-minilm
ollama serve
ollama list
```

Ollama listens at `http://localhost:11434` by default. Set these values in the
backend environment (see `.env.example`):

```dotenv
EMBEDDING_PROVIDER=ollama
EMBEDDING_DIMENSIONS=384
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_EMBEDDING_MODEL=all-minilm
```

The model is small and runs on CPU; several GB of available memory is
recommended. Larger ingestion batches use more memory and take longer on CPU.
SupportIQ batches each document's chunks into one local request. Transient
service failures are retried at most three times with a 30 second request
timeout. Missing models and invalid vectors produce clear errors, with no
external provider fallback.

## Database migration and existing vectors

The additive migration `20261221120000_add_local_ollama_embeddings` preserves
the existing `embedding vector(1536)` values, makes that legacy column nullable
for new local chunks, and adds nullable `embedding_local vector(384)` with a
cosine HNSW index. Existing vectors are never cast or deleted by migration.
Search only uses `embedding_local`, so legacy chunks become searchable again
after their source document is reprocessed. Reprocessing keeps old chunks until
new extraction and embeddings are ready, then replaces them transactionally.

With the existing database configured, apply the migration from `backend/`:

```powershell
npx prisma migrate deploy
npx prisma generate
```

Do not reset the database or remove its volumes. PostgreSQL must have pgvector
installed. The migration is additive and retains document metadata, foreign
keys, and the old vector data.

## Processing documents and searching

Run Redis, configure `REDIS_URL`, and set `RAG_PROCESSING_ENABLED=true` to
enable BullMQ document processing. Upload a PDF, DOCX, TXT, or Markdown file
through the authenticated Knowledge Base API. Poll
`GET /api/knowledge-base/documents/:id/status`; successful processing reports
`COMPLETED`. Owners/admins can queue a document again with
`POST /api/knowledge-base/documents/:id/reprocess`.

Search with `POST /api/knowledge-base/search` and a body such as
`{ "query": "reset a customer password", "topK": 5 }`. Query and document
embeddings use the same configured Ollama model and 384 dimensions. Results
retain organization filtering, publication/visibility rules, similarity
threshold, limits, and source citations.

Automated tests mock `fetch` and do not contact Ollama or paid APIs. For live
verification, call Ollama's local `POST /api/embed` with model `all-minilm` and
confirm each returned array has 384 finite values. Verify database migration
and search against the configured PostgreSQL instance separately.
