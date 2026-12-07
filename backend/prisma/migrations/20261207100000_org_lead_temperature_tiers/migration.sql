-- Builder-defined lead temperature options (label, emoji/logo, from–to range).
-- Additive only: NULL keeps the existing hot/warm/cold thresholds in use.
ALTER TABLE "projects"."org_lead_temperature_rules" ADD COLUMN IF NOT EXISTS "tiers" JSONB;
