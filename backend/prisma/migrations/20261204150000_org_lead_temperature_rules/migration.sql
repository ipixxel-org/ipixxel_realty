-- Per-org "temperature from Audit updates" rule (Settings > Project Catalogs).
-- One row per org; each *_from is "from this many updates", NULL = unused.
-- Additive only. Guarded: the API's boot-time schema ensure can create the
-- table before `migrate deploy` runs.

-- CreateTable
CREATE TABLE IF NOT EXISTS "projects"."org_lead_temperature_rules" (
    "org_id" TEXT NOT NULL,
    "hot_from" INTEGER,
    "warm_from" INTEGER,
    "cold_from" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_lead_temperature_rules_pkey" PRIMARY KEY ("org_id")
);
