-- Public form resubmissions: count + ordering on leads, and an audit trail of
-- what each repeat changed. Additive only.
--
-- Guarded throughout: the API's boot-time schema ensure can add these before
-- `migrate deploy` runs.

-- last_submitted_at is added WITHOUT a default first, then backfilled from
-- created_at, so existing leads keep their order instead of all jumping to
-- the deploy time.
ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "submission_count" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "last_submitted_at" TIMESTAMP(3);
UPDATE "templates"."leads" SET "last_submitted_at" = "created_at" WHERE "last_submitted_at" IS NULL;
ALTER TABLE "templates"."leads" ALTER COLUMN "last_submitted_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "templates"."leads" ALTER COLUMN "last_submitted_at" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "leads_org_id_last_submitted_at_idx" ON "templates"."leads"("org_id", "last_submitted_at");

-- CreateTable
CREATE TABLE IF NOT EXISTS "templates"."lead_submissions" (
    "id" TEXT NOT NULL,
    "lead_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "form_name" TEXT,
    "source" TEXT,
    "landing_page_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_submissions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "lead_submissions_lead_id_created_at_idx" ON "templates"."lead_submissions"("lead_id", "created_at");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lead_submissions_lead_id_fkey'
  ) THEN
    ALTER TABLE "templates"."lead_submissions"
      ADD CONSTRAINT "lead_submissions_lead_id_fkey"
      FOREIGN KEY ("lead_id") REFERENCES "templates"."leads"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
