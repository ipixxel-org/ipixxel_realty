-- True when "deleted_project_name" is the name of a deleted standalone unit,
-- so Lead Center can still say "Standalone unit" under "Name (Deleted)".
ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "deleted_source_is_unit" BOOLEAN NOT NULL DEFAULT false;
