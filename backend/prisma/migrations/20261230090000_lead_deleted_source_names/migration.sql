-- A lead whose project / Form Builder form was deleted keeps that name, so
-- Lead Center can show "Name (Deleted)" and offer it to any active user.
ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "deleted_project_name" TEXT;
ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "deleted_form_name" TEXT;
