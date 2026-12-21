-- Lead Forms > Embed code: its own pill for the form's </> popup (add / verify
-- an external website, edit its project name, remove it, get the code). It
-- used to need Edit, so each saved Lead Forms ('forms') row — role rows and
-- per-user overrides — gets Embed code equal to its Edit: nobody gains or
-- loses anything on deploy. A NULL override stays NULL (inherits).
--
-- Guarded: the API's startup schema check (PrismaService) runs the same block
-- and may already have done this. Then it does nothing, so choices made since
-- are kept.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'access'
      AND table_name = 'role_module_permissions'
      AND column_name = 'can_embed'
  ) THEN
    ALTER TABLE "access"."role_module_permissions"
      ADD COLUMN IF NOT EXISTS "can_embed" BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE "access"."user_module_permissions"
      ADD COLUMN IF NOT EXISTS "can_embed" BOOLEAN;
    UPDATE "access"."role_module_permissions"
      SET "can_embed" = "can_edit"
      WHERE "module_key" = 'forms';
    UPDATE "access"."user_module_permissions"
      SET "can_embed" = "can_edit"
      WHERE "module_key" = 'forms';
  END IF;
END $$;

ALTER TABLE "access"."user_module_permissions"
  ADD COLUMN IF NOT EXISTS "can_embed" BOOLEAN;
