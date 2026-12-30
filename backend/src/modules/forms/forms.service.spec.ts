import { FormsService } from './forms.service';
import type { PrismaService } from '../../database/prisma.service';

const roles = (key: string, status = 'active') => ({ userRoles: [{ role: { key, status } }] });

/** A form whose saved content has `assignment`, and the org's users. */
function setup(savedAssignment: unknown) {
  const prisma = {
    leadForm: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'form-1',
        orgId: 'org-1',
        name: 'Site visit',
        content: savedAssignment ? { name: 'Site visit', assignment: savedAssignment } : { name: 'Site visit' },
      }),
      update: jest.fn(({ data }: { data: unknown }) => Promise.resolve({ id: 'form-1', ...(data as object) })),
    },
    user: {
      // cleanAssignment: role lookup; moveLeadsToNewManager: the org admins.
      findMany: jest.fn(({ where }: { where: { id?: unknown } }) =>
        Promise.resolve(
          where.id
            ? [
                { id: 'mgr-1', ...roles('manager') },
                { id: 'mgr-2', ...roles('manager') },
                { id: 'ag-1', ...roles('sales') },
                { id: 'other-org-user', ...roles('sales') },
              ].filter((u) => (where.id as { in: string[] }).in.includes(u.id) && u.id !== 'other-org-user')
            : [{ id: 'admin-1' }],
        ),
      ),
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id.startsWith('mgr') ? { id: where.id } : null),
      ),
    },
    lead: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
  };
  const service = new FormsService(prisma as unknown as PrismaService);
  const save = (assignment: unknown) =>
    service.update('org-1', 'form-1', {
      content: { name: 'Site visit', ...(assignment === undefined ? {} : { assignment }) },
    } as never);
  return { prisma, save };
}

describe('FormsService lead assignment', () => {
  it("keeps only this org's users with the right role", async () => {
    const { prisma, save } = setup(null);
    await save({ managerId: 'ag-1', agentIds: ['ag-1', 'mgr-1', 'other-org-user'] });
    const stored = (prisma.leadForm.update.mock.calls[0][0] as { data: { content: { assignment: unknown } } }).data.content;
    expect(stored.assignment).toEqual({ managerId: null, agentIds: ['ag-1'] });
  });

  it("moves the form's external leads still with the org admin or nobody to the new Manager", async () => {
    const { prisma, save } = setup(null);
    await save({ managerId: 'mgr-1', agentIds: [] });
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        projectId: null,
        data: { path: ['embedFormId'], equals: 'form-1' },
        deletedProjectName: null,
        OR: [{ assignedToId: null }, { assignedToId: { in: ['admin-1'] } }],
      },
      data: { assignedToId: 'mgr-1' },
    });
  });

  it('with Agents on the form, moves every lead held outside the team to the Manager', async () => {
    const { prisma, save } = setup(null);
    await save({ managerId: 'mgr-1', agentIds: ['ag-1'] });
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        projectId: null,
        data: { path: ['embedFormId'], equals: 'form-1' },
        deletedProjectName: null,
        OR: [{ assignedToId: null }, { assignedToId: { notIn: ['mgr-1', 'ag-1'] } }],
      },
      data: { assignedToId: 'mgr-1' },
    });
  });

  it("gives a removed Agent's leads to the Manager", async () => {
    const { prisma, save } = setup({ managerId: 'mgr-1', agentIds: ['ag-1'] });
    await save({ managerId: 'mgr-1', agentIds: [] });
    const call = prisma.lead.updateMany.mock.calls[0][0];
    expect(call.where.OR).toEqual([
      { assignedToId: null },
      { assignedToId: { in: ['admin-1', 'ag-1'] } },
    ]);
    expect(call.data).toEqual({ assignedToId: 'mgr-1' });
  });

  it("gives a removed Agent's leads to the org admin when the form has no Manager", async () => {
    const { prisma, save } = setup({ managerId: null, agentIds: ['ag-1'] });
    await save({ managerId: null, agentIds: [] });
    const call = prisma.lead.updateMany.mock.calls[0][0];
    expect(call.where.OR).toEqual([{ assignedToId: null }, { assignedToId: { in: ['ag-1'] } }]);
    expect(call.data).toEqual({ assignedToId: 'admin-1' });
  });

  it("re-saving with the same Manager catches up leads from before it was set", async () => {
    const { prisma, save } = setup({ managerId: 'mgr-1', agentIds: [] });
    await save({ managerId: 'mgr-1', agentIds: [] });
    expect(prisma.lead.updateMany.mock.calls[0][0].data).toEqual({ assignedToId: 'mgr-1' });
  });

  it("moves the previous Manager's leads to the new one", async () => {
    const { prisma, save } = setup({ managerId: 'mgr-1', agentIds: [] });
    await save({ managerId: 'mgr-2', agentIds: [] });
    const call = prisma.lead.updateMany.mock.calls[0][0];
    expect(call.where.OR).toEqual([
      { assignedToId: null },
      { assignedToId: { in: ['admin-1', 'mgr-1'] } },
    ]);
    expect(call.data).toEqual({ assignedToId: 'mgr-2' });
  });

  it('gives them back to the org admin when the Manager is removed', async () => {
    const { prisma, save } = setup({ managerId: 'mgr-1', agentIds: [] });
    await save({ managerId: null, agentIds: [] });
    const call = prisma.lead.updateMany.mock.calls[0][0];
    expect(call.where.OR).toEqual([{ assignedToId: null }, { assignedToId: { in: ['mgr-1'] } }]);
    expect(call.data).toEqual({ assignedToId: 'admin-1' });
  });

  it('touches no leads when the form never had a Manager', async () => {
    const { prisma, save } = setup(null);
    await save(undefined);
    expect(prisma.lead.updateMany).not.toHaveBeenCalled();
  });
});

describe('FormsService.getPublicByEmbed', () => {
  it('finds a form by its row id (the Embed panel IFRAME src), embed id or content id', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'row-1', orgId: 'org-1', name: 'F', content: { id: 'form_x' } });
    const service = new FormsService({ leadForm: { findFirst } } as unknown as PrismaService);
    await service.getPublicByEmbed(' row-1 ');
    expect(findFirst.mock.calls[0][0].where.OR).toEqual([
      { id: 'row-1' },
      { content: { path: ['embed', 'id'], equals: 'row-1' } },
      { content: { path: ['id'], equals: 'row-1' } },
    ]);
  });
});
