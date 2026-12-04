-- Per-user "seen" marker for the lead detail Audit badge: how many of a lead's
-- resubmissions each user has already looked at. Additive only.
--
-- Guarded throughout: the API's boot-time schema ensure can create the table
-- before `migrate deploy` runs. That path adds no foreign key, so the cascade
-- from leads always comes from here.

-- CreateTable
CREATE TABLE IF NOT EXISTS "templates"."lead_audit_views" (
    "user_id" TEXT NOT NULL,
    "lead_id" TEXT NOT NULL,
    "seen_count" INTEGER NOT NULL DEFAULT 0,
    "seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_audit_views_pkey" PRIMARY KEY ("user_id", "lead_id")
);

CREATE INDEX IF NOT EXISTS "lead_audit_views_lead_id_idx" ON "templates"."lead_audit_views"("lead_id");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lead_audit_views_lead_id_fkey'
  ) THEN
    ALTER TABLE "templates"."lead_audit_views"
      ADD CONSTRAINT "lead_audit_views_lead_id_fkey"
      FOREIGN KEY ("lead_id") REFERENCES "templates"."leads"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
