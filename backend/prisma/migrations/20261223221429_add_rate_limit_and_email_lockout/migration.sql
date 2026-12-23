-- Migration: add_rate_limit_and_email_lockout
-- Adds distributed rate-limit counters and email verification lockout fields.

-- 1. RateLimit table in access schema (distributed rate limiting across instances)
CREATE TABLE IF NOT EXISTS "access"."rate_limits" (
    "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "key" VARCHAR(512) NOT NULL UNIQUE,
    "count" INTEGER NOT NULL DEFAULT 1,
    "reset_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "access"."rate_limits_reset_at_idx" ON "access"."rate_limits"("reset_at");

-- 2. Email verification lockout columns on identity.users
ALTER TABLE "identity"."users"
ADD COLUMN IF NOT EXISTS "email_verification_attempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "identity"."users"
ADD COLUMN IF NOT EXISTS "email_verification_locked_until" TIMESTAMPTZ;
