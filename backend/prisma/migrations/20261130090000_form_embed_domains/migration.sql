-- Outside websites a lead form may be embedded on, once the form's owner has
-- proved control of the site with a TXT file (see FormEmbedDomain).
--
-- Guarded throughout: the API's boot-time ensure-all-tables.sql can create the
-- table before `migrate deploy` runs. That file adds no foreign keys, so the
-- cascade from lead_forms always comes from here.

-- CreateTable
CREATE TABLE IF NOT EXISTS "templates"."form_embed_domains" (
    "id" TEXT NOT NULL,
    "form_id" TEXT NOT NULL,
    "org_id" TEXT,
    "domain" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "verified_hosts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verified_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_embed_domains_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "form_embed_domains_form_id_domain_key" ON "templates"."form_embed_domains"("form_id", "domain");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "form_embed_domains_org_id_domain_idx" ON "templates"."form_embed_domains"("org_id", "domain");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'form_embed_domains_form_id_fkey'
      AND conrelid = '"templates"."form_embed_domains"'::regclass
  ) THEN
    -- Rows saved between the boot-time create and this migration may point at
    -- a form that has since been deleted.
    DELETE FROM "templates"."form_embed_domains" d
    WHERE NOT EXISTS (
      SELECT 1 FROM "templates"."lead_forms" f WHERE f."id" = d."form_id"
    );

    ALTER TABLE "templates"."form_embed_domains"
      ADD CONSTRAINT "form_embed_domains_form_id_fkey"
      FOREIGN KEY ("form_id") REFERENCES "templates"."lead_forms"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
