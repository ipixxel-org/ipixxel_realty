-- Lead Center > Assign / Status: their own pills, split off Edit.
--   Assign — the Assigned To dropdown (hand a lead to someone else)
--   Status — the lead's status and its lead type
-- Edit used to allow both, so each saved Lead Center ('crm') row — role rows
-- (Super Admin defaults and org rows) and per-user overrides — gets Assign and
-- Status equal to its Edit: nobody gains or loses anything on deploy. A NULL
-- override stays NULL (inherits from the role).
--
-- Guarded: the API's startup schema check (PrismaService) runs the same block
-- and may already have added the columns and copied the grants. Then this does
-- nothing, so choices made since (e.g. Assign switched off for Sales) are kept.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'access'
      AND table_name = 'role_module_permissions'
      AND column_name = 'can_assign'
  ) THEN
    ALTER TABLE "access"."role_module_permissions"
      ADD COLUMN IF NOT EXISTS "can_assign" BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS "can_status" BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE "access"."user_module_permissions"
      ADD COLUMN IF NOT EXISTS "can_assign" BOOLEAN,
      ADD COLUMN IF NOT EXISTS "can_status" BOOLEAN;
    UPDATE "access"."role_module_permissions"
      SET "can_assign" = "can_edit", "can_status" = "can_edit"
      WHERE "module_key" = 'crm';
    UPDATE "access"."user_module_permissions"
      SET "can_assign" = "can_edit", "can_status" = "can_edit"
      WHERE "module_key" = 'crm';
  END IF;
END $$;

ALTER TABLE "access"."user_module_permissions"
  ADD COLUMN IF NOT EXISTS "can_assign" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "can_status" BOOLEAN;
