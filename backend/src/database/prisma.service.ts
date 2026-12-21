import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * Lead Center > Assign / Status split off Edit: the Assigned To dropdown, and
 * the status + lead type. Done once, when the columns are first added: each
 * saved Lead Center row (role rows and per-user overrides) gets Assign and
 * Status equal to its Edit, so nobody loses or gains anything on deploy.
 * Admins can then switch Assign off for agents. Never re-run afterwards, so
 * those later choices are kept. Same SQL as migration 20261221090000 —
 * whichever runs first does it; the other finds the column and does nothing.
 */
const LEAD_CENTER_PERMISSIONS_SQL = `DO $$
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
END $$`;

/**
 * Lead Forms > Embed code: the form's </> popup (add / verify a website, get
 * the code) used to need Edit. Done once, when the column is first added:
 * each saved Lead Forms row gets Embed code equal to its Edit, so nobody
 * loses or gains anything on deploy. Same SQL as migration 20261221120000.
 */
const FORM_EMBED_PERMISSION_SQL = `DO $$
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
END $$`;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    await this.$connect();
    await this.ensureProductionSchema();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  // Prod often deploys Prisma client ahead of migrations. Login and
  // /org/permissions/me then 500 because a selected column/table is missing.
  // ensure-all-tables.sql is idempotent (IF NOT EXISTS) and covers every
  // schema/table/index from schema.prisma so a drifted prod DB can boot.
  private async ensureProductionSchema() {
    const statements = [
      ...this.loadEnsureSqlStatements(),
      // Column-level backfills that CREATE TABLE IF NOT EXISTS cannot add
      // once a table already exists with an older shape.
      `ALTER TABLE "identity"."users" ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMP(3)`,
      `ALTER TABLE "identity"."users" ADD COLUMN IF NOT EXISTS "onboarding_step" TEXT`,
      `ALTER TABLE "identity"."users" ADD COLUMN IF NOT EXISTS "must_change_password" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "identity"."users" ADD COLUMN IF NOT EXISTS "country" TEXT`,
      `ALTER TABLE "identity"."users" ADD COLUMN IF NOT EXISTS "terms_accepted_at" TIMESTAMP(3)`,
      `ALTER TABLE "identity"."roles" ADD COLUMN IF NOT EXISTS "org_id" TEXT`,
      `ALTER TABLE "identity"."roles" ADD COLUMN IF NOT EXISTS "description" TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE "identity"."organisations" ADD COLUMN IF NOT EXISTS "custom_domain_landing_page_id" TEXT`,
      `ALTER TABLE "access"."role_module_permissions" ADD COLUMN IF NOT EXISTS "org_id" TEXT NOT NULL DEFAULT 'system'`,
      `ALTER TABLE "access"."role_module_permissions" ADD COLUMN IF NOT EXISTS "can_approve" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "access"."role_module_permissions" ADD COLUMN IF NOT EXISTS "can_activate" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "access"."role_module_permissions" ADD COLUMN IF NOT EXISTS "can_deactivate" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "access"."user_module_permissions" ADD COLUMN IF NOT EXISTS "can_activate" BOOLEAN`,
      `ALTER TABLE "access"."user_module_permissions" ADD COLUMN IF NOT EXISTS "can_deactivate" BOOLEAN`,
      `ALTER TABLE "access"."role_module_permissions" ADD COLUMN IF NOT EXISTS "can_add_lead" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "access"."user_module_permissions" ADD COLUMN IF NOT EXISTS "can_add_lead" BOOLEAN`,
      // Users > Approve was split into Activate + Deactivate (see migration
      // 20260924120000). Idempotent: once moved, can_approve is cleared, and
      // saves never write can_approve for the Users module again.
      `UPDATE "access"."role_module_permissions" SET "can_activate" = true, "can_deactivate" = true, "can_approve" = false WHERE "module_key" = 'users' AND "can_approve" = true`,
      `UPDATE "access"."user_module_permissions" SET "can_activate" = "can_approve", "can_deactivate" = "can_approve", "can_approve" = NULL WHERE "module_key" = 'users' AND "can_approve" IS NOT NULL`,
      `ALTER TABLE "identity"."media_files" ADD COLUMN IF NOT EXISTS "alt" TEXT`,
      `ALTER TABLE "billing"."plans" ADD COLUMN IF NOT EXISTS "capabilities" JSONB`,
      `ALTER TABLE "billing"."plans" ADD COLUMN IF NOT EXISTS "is_system" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "access"."teams" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active'`,
      `ALTER TABLE "templates"."form_embed_domains" ADD COLUMN IF NOT EXISTS "project_name" TEXT`,
      `ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "embed_project_name" TEXT`,
      `ALTER TABLE "audit"."support_tickets" ADD COLUMN IF NOT EXISTS "hold_reason" TEXT`,
      `ALTER TABLE "audit"."support_tickets" ADD COLUMN IF NOT EXISTS "assigned_to_id" TEXT`,
      `ALTER TYPE "templates"."OrgDomainRequestStatus" ADD VALUE IF NOT EXISTS 'changes_requested'`,
      `ALTER TYPE "templates"."OrgDomainRequestStatus" ADD VALUE IF NOT EXISTS 'suspended'`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "project_id" TEXT`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "dns_status" TEXT NOT NULL DEFAULT 'pending'`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "ssl_status" TEXT NOT NULL DEFAULT 'pending'`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "verification_token" TEXT`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "verification_details" JSONB`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "ssl_details" JSONB`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "is_primary" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "redirect_www" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "preferred_hostname" TEXT`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "domain_type" TEXT`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "notes" TEXT`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "admin_feedback" TEXT`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "is_suspended" BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "suspended_reason" TEXT`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "suspended_at" TIMESTAMP(3)`,
      `ALTER TABLE "templates"."org_domain_requests" ADD COLUMN IF NOT EXISTS "published_at" TIMESTAMP(3)`,
      // Lead resubmission count + ordering (migration 20261204090000).
      // last_submitted_at gets no default until it is backfilled from
      // created_at, so existing leads keep their order.
      `ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "submission_count" INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE "templates"."leads" ADD COLUMN IF NOT EXISTS "last_submitted_at" TIMESTAMP(3)`,
      `UPDATE "templates"."leads" SET "last_submitted_at" = "created_at" WHERE "last_submitted_at" IS NULL`,
      `ALTER TABLE "templates"."leads" ALTER COLUMN "last_submitted_at" SET DEFAULT CURRENT_TIMESTAMP`,
      `ALTER TABLE "templates"."leads" ALTER COLUMN "last_submitted_at" SET NOT NULL`,
      `CREATE INDEX IF NOT EXISTS "leads_org_id_last_submitted_at_idx" ON "templates"."leads"("org_id", "last_submitted_at")`,
      `CREATE TABLE IF NOT EXISTS "templates"."lead_submissions" (
          "id" TEXT NOT NULL,
          "lead_id" TEXT NOT NULL,
          "org_id" TEXT NOT NULL,
          "changes" JSONB NOT NULL,
          "form_name" TEXT,
          "source" TEXT,
          "landing_page_url" TEXT,
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "lead_submissions_pkey" PRIMARY KEY ("id")
        )`,
      `CREATE INDEX IF NOT EXISTS "lead_submissions_lead_id_created_at_idx" ON "templates"."lead_submissions"("lead_id", "created_at")`,
      // Per-user Audit badge "seen" marker (migration 20261204120000).
      `CREATE TABLE IF NOT EXISTS "templates"."lead_audit_views" (
          "user_id" TEXT NOT NULL,
          "lead_id" TEXT NOT NULL,
          "seen_count" INTEGER NOT NULL DEFAULT 0,
          "seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "lead_audit_views_pkey" PRIMARY KEY ("user_id", "lead_id")
        )`,
      `CREATE INDEX IF NOT EXISTS "lead_audit_views_lead_id_idx" ON "templates"."lead_audit_views"("lead_id")`,
      // Per-org lead temperature from Audit updates (migration 20261204150000).
      `CREATE TABLE IF NOT EXISTS "projects"."org_lead_temperature_rules" (
          "org_id" TEXT NOT NULL,
          "hot_from" INTEGER,
          "warm_from" INTEGER,
          "cold_from" INTEGER,
          "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "org_lead_temperature_rules_pkey" PRIMARY KEY ("org_id")
        )`,
      // Builder-defined temperature options (migration 20261207100000).
      `ALTER TABLE "projects"."org_lead_temperature_rules" ADD COLUMN IF NOT EXISTS "tiers" JSONB`,
      // Lead Center > Assign / Status (migration 20261221090000).
      LEAD_CENTER_PERMISSIONS_SQL,
      `ALTER TABLE "access"."user_module_permissions" ADD COLUMN IF NOT EXISTS "can_assign" BOOLEAN`,
      `ALTER TABLE "access"."user_module_permissions" ADD COLUMN IF NOT EXISTS "can_status" BOOLEAN`,
      // Lead Forms > Embed code (migration 20261221120000).
      FORM_EMBED_PERMISSION_SQL,
      `ALTER TABLE "access"."user_module_permissions" ADD COLUMN IF NOT EXISTS "can_embed" BOOLEAN`,
    ];

    for (const sql of statements) {
      try {
        await this.$executeRawUnsafe(sql);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Schema backfill skipped: ${message}`);
      }
    }
  }

  private loadEnsureSqlStatements(): string[] {
    const candidates = [
      join(process.cwd(), 'prisma', 'ensure-all-tables.sql'),
      join(__dirname, '..', '..', 'prisma', 'ensure-all-tables.sql'),
      join(__dirname, '..', '..', '..', 'prisma', 'ensure-all-tables.sql'),
    ];
    const path = candidates.find((p) => existsSync(p));
    if (!path) {
      this.logger.warn(
        'ensure-all-tables.sql not found — falling back to inline schema ensures',
      );
      return this.inlineFallbackStatements();
    }

    const raw = readFileSync(path, 'utf8');
    return splitSqlStatements(raw);
  }

  private inlineFallbackStatements(): string[] {
    return [
      `CREATE SCHEMA IF NOT EXISTS "identity"`,
      `CREATE SCHEMA IF NOT EXISTS "access"`,
      `CREATE SCHEMA IF NOT EXISTS "audit"`,
      `CREATE SCHEMA IF NOT EXISTS "billing"`,
      `CREATE SCHEMA IF NOT EXISTS "templates"`,
      `CREATE SCHEMA IF NOT EXISTS "projects"`,
      `CREATE TABLE IF NOT EXISTS "access"."user_module_permissions" (
          "org_id" TEXT NOT NULL,
          "user_id" TEXT NOT NULL,
          "module_key" TEXT NOT NULL,
          "can_view" BOOLEAN,
          "can_add" BOOLEAN,
          "can_edit" BOOLEAN,
          "can_delete" BOOLEAN,
          "can_approve" BOOLEAN,
          CONSTRAINT "user_module_permissions_pkey" PRIMARY KEY ("org_id", "user_id", "module_key")
        )`,
      `CREATE TABLE IF NOT EXISTS "identity"."media_files" (
          "id" TEXT NOT NULL,
          "org_id" TEXT,
          "uploaded_by_id" TEXT,
          "name" TEXT NOT NULL,
          "filename" TEXT NOT NULL,
          "stored_key" TEXT NOT NULL,
          "public_url" TEXT NOT NULL,
          "mime_type" TEXT NOT NULL,
          "size" INTEGER NOT NULL,
          "category" TEXT NOT NULL DEFAULT 'image',
          "folder" TEXT NOT NULL DEFAULT 'general',
          "alt" TEXT,
          "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
          "metadata" JSONB,
          "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "media_files_pkey" PRIMARY KEY ("id")
        )`,
    ];
  }
}

/** Split SQL file into executable statements; keep DO $$ ... $$ blocks intact. */
function splitSqlStatements(raw: string): string[] {
  const lines = raw.split(/\r?\n/);
  const statements: string[] = [];
  let buf: string[] = [];
  let inDo = false;

  const flush = () => {
    const text = buf.join('\n').trim();
    buf = [];
    if (!text || text.startsWith('--')) return;
    statements.push(text.replace(/;+\s*$/, ''));
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inDo && (trimmed.startsWith('--') || trimmed.length === 0) && buf.length === 0) {
      continue;
    }
    if (!inDo && /^DO\s+\$\$/i.test(trimmed)) {
      inDo = true;
    }
    buf.push(line);
    if (inDo) {
      if (/END\s+\$\$\s*;?\s*$/i.test(trimmed)) {
        inDo = false;
        flush();
      }
      continue;
    }
    if (trimmed.endsWith(';')) {
      flush();
    }
  }
  if (buf.length) flush();
  return statements;
}
