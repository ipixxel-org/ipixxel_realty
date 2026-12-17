-- Add projectName to FormEmbedDomain (templates.form_embed_domains).
-- Guarded: ensure-all-tables.sql may have created the table before
-- `migrate deploy` runs, and local DBs may already have it via db push.
ALTER TABLE "templates"."form_embed_domains" ADD COLUMN IF NOT EXISTS "project_name" TEXT;
