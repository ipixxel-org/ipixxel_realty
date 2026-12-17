import { PrismaService } from '../src/database/prisma.service';

const prisma = new PrismaService();

async function main() {
  await prisma.$connect();

  // Find all leads that currently have no assignee.
  const leads = await prisma.lead.findMany({
    where: { assignedToId: null },
    include: {
      project: { select: { id: true, managerId: true, orgId: true } },
    },
    orderBy: { orgId: 'asc' },
  });

  if (leads.length === 0) {
    console.log('No unassigned leads to backfill.');
    await prisma.$disconnect();
    return;
  }

  console.log(`Found ${leads.length} unassigned lead(s) to backfill.`);

  // Cache admin user per org (fallback when project has no manager).
  const adminCache = new Map<string, string | null>();
  // Cache project manager per projectId.
  const managerCache = new Map<string, string | null>();

  const orgIds = [...new Set(leads.map((l) => l.orgId))];
  for (const orgId of orgIds) {
    const admin = await prisma.user.findFirst({
      where: {
        orgId,
        status: 'active',
        userRoles: { some: { role: { key: 'admin' } } },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    adminCache.set(orgId, admin?.id ?? null);
    if (!admin) {
      console.warn(`No active admin user found for org ${orgId} — leads will stay unassigned.`);
    }
  }

  const projectIds = leads
    .map((l) => l.projectId)
    .filter((id): id is string => Boolean(id));
  for (const projectId of projectIds) {
    const project = await prisma.project.findFirst({
      where: { id: projectId },
      select: { managerId: true, orgId: true },
    });
    managerCache.set(projectId, project?.managerId ?? null);
    if (!project?.managerId) {
      console.warn(`Project ${projectId} has no manager — will fall back to org admin.`);
    }
  }

  // Determine default assignee for each lead.
  const updates: { leadId: string; assigneeId: string }[] = [];
  let skipped = 0;

  for (const lead of leads) {
    let assigneeId: string | null = null;

    if (lead.projectId && managerCache.get(lead.projectId)) {
      assigneeId = managerCache.get(lead.projectId)!;
    } else {
      assigneeId = adminCache.get(lead.orgId) ?? null;
    }

    if (assigneeId) {
      updates.push({ leadId: lead.id, assigneeId });
    } else {
      skipped++;
    }
  }

  // Apply updates in batches of 100.
  let updated = 0;
  const BATCH = 100;
  for (let i = 0; i < updates.length; i += BATCH) {
    const batch = updates.slice(i, i + BATCH);
    await Promise.all(
      batch.map((u) =>
        prisma.lead.update({
          where: { id: u.leadId },
          data: { assignedToId: u.assigneeId },
        }),
      ),
    );
    updated += batch.length;
    console.log(`Updated ${updated}/${updates.length} leads...`);
  }

  console.log(
    `Done. ${updated} lead(s) assigned, ${skipped} lead(s) skipped (no admin/manager found).`,
  );

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
