-- CreateEnum
CREATE TYPE "ArticleStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DocumentIngestionStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "knowledge_articles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "category_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "slug" VARCHAR(220) NOT NULL,
    "summary" VARCHAR(500),
    "content" TEXT NOT NULL,
    "status" "ArticleStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "description" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_tags" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_article_tags" (
    "organization_id" UUID NOT NULL,
    "article_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,

    CONSTRAINT "knowledge_article_tags_pkey" PRIMARY KEY ("organization_id","article_id","tag_id")
);

-- CreateTable
CREATE TABLE "knowledge_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "article_id" UUID,
    "uploaded_by_user_id" UUID NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "storage_key" VARCHAR(100) NOT NULL,
    "mime_type" VARCHAR(150) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "checksum_sha256" CHAR(64) NOT NULL,
    "ingestion_status" "DocumentIngestionStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledge_articles_organization_id_status_updated_at_idx" ON "knowledge_articles"("organization_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "knowledge_articles_organization_id_category_id_idx" ON "knowledge_articles"("organization_id", "category_id");

-- CreateIndex
CREATE INDEX "knowledge_articles_created_by_user_id_idx" ON "knowledge_articles"("created_by_user_id");

-- CreateIndex
CREATE INDEX "knowledge_articles_created_at_idx" ON "knowledge_articles"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_articles_organization_id_id_key" ON "knowledge_articles"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_articles_organization_id_slug_key" ON "knowledge_articles"("organization_id", "slug");

-- CreateIndex
CREATE INDEX "knowledge_categories_organization_id_created_at_idx" ON "knowledge_categories"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_categories_organization_id_id_key" ON "knowledge_categories"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_categories_organization_id_name_key" ON "knowledge_categories"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_categories_organization_id_slug_key" ON "knowledge_categories"("organization_id", "slug");

-- CreateIndex
CREATE INDEX "knowledge_tags_organization_id_created_at_idx" ON "knowledge_tags"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_tags_organization_id_id_key" ON "knowledge_tags"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_tags_organization_id_name_key" ON "knowledge_tags"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_tags_organization_id_slug_key" ON "knowledge_tags"("organization_id", "slug");

-- CreateIndex
CREATE INDEX "knowledge_article_tags_organization_id_tag_id_idx" ON "knowledge_article_tags"("organization_id", "tag_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_storage_key_key" ON "knowledge_documents"("storage_key");

-- CreateIndex
CREATE INDEX "knowledge_documents_organization_id_created_at_idx" ON "knowledge_documents"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "knowledge_documents_organization_id_article_id_idx" ON "knowledge_documents"("organization_id", "article_id");

-- CreateIndex
CREATE INDEX "knowledge_documents_uploaded_by_user_id_idx" ON "knowledge_documents"("uploaded_by_user_id");

-- CreateIndex
CREATE INDEX "knowledge_documents_ingestion_status_idx" ON "knowledge_documents"("ingestion_status");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_organization_id_checksum_sha256_key" ON "knowledge_documents"("organization_id", "checksum_sha256");

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_organization_id_category_id_fkey" FOREIGN KEY ("organization_id", "category_id") REFERENCES "knowledge_categories"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_categories" ADD CONSTRAINT "knowledge_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_tags" ADD CONSTRAINT "knowledge_tags_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_article_tags" ADD CONSTRAINT "knowledge_article_tags_organization_id_article_id_fkey" FOREIGN KEY ("organization_id", "article_id") REFERENCES "knowledge_articles"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_article_tags" ADD CONSTRAINT "knowledge_article_tags_organization_id_tag_id_fkey" FOREIGN KEY ("organization_id", "tag_id") REFERENCES "knowledge_tags"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "knowledge_articles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
