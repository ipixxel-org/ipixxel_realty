// One-time: leads of projects / standalone units / external forms deleted
// before deletes moved leads to the org admin. Gives them to the org admin and marks them, so Lead
// Center shows "Name (Deleted)". Status, lead type and next action stay.
//
//   Preview (changes nothing):  node dist/prisma/backfill-deleted-source-leads.js
//   Apply:                      node dist/prisma/backfill-deleted-source-leads.js --apply
//   One organisation only:      add --org=<organisation id>
//
// Safe to run again: leads already marked are skipped.
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import {
  DELETE_TX_OPTIONS,
  moveLeadsToOrgAdminTx,
  type DeletedLeadMarker,
} from '../src/common/utils/deleted-source-leads.util';
import { leadEmbedFormId } from '../src/common/utils/form-assignment.util';
import {
  classifyOldLead,
  type OrgInventory,
} from '../src/common/utils/old-deleted-leads.util';

const prisma = new PrismaService();
const apply = process.argv.includes('--apply');
const onlyOrg = process.argv.find((a) => a.startsWith('--org='))?.slice(6);

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const label = (u: { configuration?: unknown; unitNo?: unknown }) =>
  [str(u.configuration), str(u.unitNo)].filter(Boolean).join(' · ');

function bindingOf(content: unknown) {
  const b = obj(obj(obj(content).config).propertyBinding);
  if (b.kind === 'project' && str(b.projectId))
    return { kind: 'project' as const, id: str(b.projectId) };
  if (b.kind === 'unit' && str(b.unitId))
    return { kind: 'unit' as const, id: str(b.unitId) };
  return null;
}

async function inventory(
  tx: Prisma.TransactionClient,
  orgId: string,
  pageIds: string[],
  formIds: string[],
): Promise<OrgInventory> {
  const projects = await tx.project.findMany({
    where: { orgId },
    select: { id: true, name: true, marketing: true },
  });
  const units = await tx.unit.findMany({
    where: { orgId },
    select: { id: true, projectId: true, configuration: true, unitNo: true },
  });
  const forms = await tx.leadForm.findMany({
    where: { orgId },
    select: { name: true },
  });
  // By id alone, so a form is only "gone" when it exists nowhere.
  const leadForms = await tx.leadForm.findMany({
    where: { id: { in: formIds } },
    select: { id: true },
  });
  const pages = await tx.landingPage.findMany({
    where: { orgId, id: { in: pageIds } },
    select: { id: true, status: true, content: true, publishedContent: true },
  });
  const audit = await tx.auditLog.findMany({
    where: {
      orgId,
      action: {
        in: [
          'project_created',
          'project_duplicated',
          'unit_created',
          'standalone_unit_created',
          'standalone_unit_deleted',
        ],
      },
    },
    select: { action: true, entityId: true, metadata: true },
    orderBy: { createdAt: 'asc' },
  });

  const liveProjectIds = new Set(projects.map((p) => p.id));
  const liveUnitIds = new Set(units.map((u) => u.id));
  const goneProjects = new Map<string, string>();
  const goneUnits = new Map<string, string>();
  const projectOfUnit = new Map<string, string>();
  for (const row of audit) {
    if (!row.entityId) continue;
    const meta = obj(row.metadata);
    if (row.action === 'unit_created') {
      if (str(meta.projectId)) projectOfUnit.set(row.entityId, str(meta.projectId));
    } else if (row.action.startsWith('project_')) {
      if (!liveProjectIds.has(row.entityId) && str(meta.name))
        goneProjects.set(row.entityId, str(meta.name));
    } else if (!liveUnitIds.has(row.entityId)) {
      // The delete entry has no name: keep the one from "created".
      goneUnits.set(row.entityId, label(meta) || goneUnits.get(row.entityId) || '');
    }
  }
  const pageBindings: OrgInventory['pageBindings'] = new Map();
  for (const page of pages) {
    // As lead capture reads it: a live page's published version.
    const binding = bindingOf(
      page.status === 'published' && page.publishedContent
        ? page.publishedContent
        : page.content,
    );
    if (binding) pageBindings.set(page.id, binding);
  }
  const lower = (s: string) => s.trim().toLowerCase();
  return {
    liveProjectIds,
    liveProjectNames: new Set(projects.map((p) => lower(p.name))),
    liveProjectPageIds: new Set(
      projects.map((p) => str(obj(p.marketing).landingPageId)).filter(Boolean),
    ),
    liveUnitIds,
    liveUnitLabels: new Set(
      units.filter((u) => !u.projectId).map((u) => lower(label(u))),
    ),
    liveFormIds: new Set(leadForms.map((f) => f.id)),
    formNames: new Set(forms.map((f) => lower(f.name))),
    goneProjects,
    goneUnits,
    projectOfUnit,
    pageBindings,
  };
}

async function runOrg(org: { id: string; name: string }) {
  await prisma.$transaction(async (tx) => {
    const leads = await tx.lead.findMany({
      where: {
        orgId: org.id,
        projectId: null,
        deletedProjectName: null,
        deletedFormName: null,
      },
      select: {
        id: true,
        assignedToId: true,
        projectId: true,
        landingPageId: true,
        formName: true,
        data: true,
      },
    });
    if (leads.length === 0) return;
    const inv = await inventory(
      tx,
      org.id,
      [...new Set(leads.flatMap((l) => l.landingPageId ?? []))],
      [...new Set(leads.flatMap((l) => leadEmbedFormId(l.data) ?? []))],
    );

    const groups = new Map<
      string,
      {
        what: string;
        name: string;
        mark: DeletedLeadMarker;
        leads: typeof leads;
      }
    >();
    const unsure = new Map<string, number>();
    let kept = 0;
    for (const lead of leads) {
      const r = classifyOldLead(lead, inv);
      if (r.result === 'keep') kept += 1;
      else if (r.result === 'unsure')
        unsure.set(r.text, (unsure.get(r.text) ?? 0) + 1);
      else {
        const [what, mark]: [string, DeletedLeadMarker] =
          r.result === 'move-form'
            ? ['Form', { deletedFormName: r.name }]
            : [
                r.isUnit ? 'Standalone unit' : 'Project',
                { deletedProjectName: r.name, deletedSourceIsUnit: r.isUnit },
              ];
        const k = `${what}:${r.name}`;
        const group = groups.get(k) ?? { what, name: r.name, mark, leads: [] };
        group.leads.push(lead);
        groups.set(k, group);
      }
    }
    if (groups.size === 0 && unsure.size === 0) return;

    console.log(`\n${org.name} (${org.id})`);
    for (const g of groups.values()) {
      console.log(
        `  ${apply ? 'moved' : 'would move'} ${g.leads.length} lead(s): ${g.what} "${g.name}" (deleted)`,
      );
      if (apply) {
        await moveLeadsToOrgAdminTx(tx, {
          orgId: org.id,
          leads: g.leads,
          mark: g.mark,
          reason: `${g.what} "${g.name}" was deleted earlier`,
        });
      }
    }
    for (const [text, count] of unsure)
      console.log(`  not sure, left alone: ${count} lead(s) "${text}"`);
    console.log(`  not affected: ${kept} lead(s)`);
  }, DELETE_TX_OPTIONS);
}

async function main() {
  await prisma.$connect();
  console.log(apply ? 'APPLYING changes' : 'PREVIEW only, nothing is changed');
  const orgs = await prisma.organisation.findMany({
    where: onlyOrg ? { id: onlyOrg } : {},
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  for (const org of orgs) await runOrg(org);
  console.log('\nDone.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
