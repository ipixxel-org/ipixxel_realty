import { ProjectsService } from './projects.service';

/**
 * Taking an agent off a project hands their leads on that project back to the
 * project's default owner (the manager, else the org admin), so Lead Center
 * shows the manager instead of someone no longer on the team.
 */
function setup({
  current,
  managerId,
  orphaned,
}: {
  current: string[];
  managerId: string | null;
  orphaned: string[];
}) {
  const prisma = {
    project: {
      findFirst: jest.fn().mockResolvedValue({ id: 'p1', orgId: 'org-1', managerId }),
    },
    projectSalesAgent: {
      findMany: jest.fn().mockResolvedValue(current.map((userId) => ({ userId }))),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn((args: { where: { id?: string } }) =>
        Promise.resolve(
          args.where.id
            ? { id: args.where.id, firstName: 'Ripan', lastName: 'Nayak', email: 'r@x.test' }
            : { id: 'admin-1', firstName: 'Boss', lastName: null, email: 'b@x.test' },
        ),
      ),
    },
    lead: {
      findMany: jest.fn().mockResolvedValue(orphaned.map((id) => ({ id }))),
      updateMany: jest.fn(),
    },
    activityEvent: { createMany: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  const service = new ProjectsService(prisma as never, {} as never);
  jest.spyOn(service, 'listSalesAgents').mockResolvedValue([] as never);
  return { prisma, service };
}

describe('ProjectsService.setSalesAgents — removed agents', () => {
  it("gives a removed agent's project leads to the project manager, and logs it", async () => {
    const { prisma, service } = setup({ current: ['ag-1', 'ag-2'], managerId: 'pm-1', orphaned: ['l1', 'l2'] });
    await service.setSalesAgents('org-1', 'p1', ['ag-2'], 'actor-1');

    expect(prisma.lead.findMany).toHaveBeenCalledWith({
      where: { orgId: 'org-1', projectId: 'p1', assignedToId: { in: ['ag-1'] } },
      select: { id: true },
    });
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['l1', 'l2'] } },
      data: { assignedToId: 'pm-1' },
    });
    expect(prisma.activityEvent.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ leadId: 'l1', agentId: 'actor-1', text: 'Assigned to Ripan Nayak' }),
      expect.objectContaining({ leadId: 'l2', agentId: 'actor-1', text: 'Assigned to Ripan Nayak' }),
    ]);
  });

  it('falls back to the org admin when the project has no manager', async () => {
    const { prisma, service } = setup({ current: ['ag-1'], managerId: null, orphaned: ['l1'] });
    await service.setSalesAgents('org-1', 'p1', []);
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['l1'] } },
      data: { assignedToId: 'admin-1' },
    });
  });

  it('leaves leads alone when nobody is removed', async () => {
    const { prisma, service } = setup({ current: ['ag-1'], managerId: 'pm-1', orphaned: ['l1'] });
    await service.setSalesAgents('org-1', 'p1', ['ag-1', 'ag-2'].slice(0, 1));
    expect(prisma.lead.findMany).not.toHaveBeenCalled();
    expect(prisma.lead.updateMany).not.toHaveBeenCalled();
  });
});

describe('ProjectsService.updateStandaloneUnit — removed agents', () => {
  function unitSetup(managerId: string | null) {
    const prisma = {
      unit: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'u1',
          orgId: 'org-1',
          projectId: null,
          managerId,
          variantLabel: null,
          salesAgents: [{ userId: 'ag-1' }, { userId: 'ag-2' }],
        }),
        update: jest.fn(),
      },
      unitSalesAgent: { deleteMany: jest.fn(), createMany: jest.fn() },
      user: {
        findFirst: jest.fn((args: { where: { id?: string } }) =>
          Promise.resolve(
            args.where.id
              ? { id: args.where.id, firstName: 'Ripan', lastName: 'Nayak', email: 'r@x.test' }
              : { id: 'admin-1', firstName: 'Boss', lastName: null, email: 'b@x.test' },
          ),
        ),
      },
      lead: {
        findMany: jest.fn().mockResolvedValue([{ id: 'l1' }]),
        updateMany: jest.fn(),
      },
      activityEvent: { createMany: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const service = new ProjectsService(prisma as never, {} as never);
    jest.spyOn(service, 'getStandaloneUnit').mockResolvedValue({} as never);
    return { prisma, service };
  }

  it("gives a removed agent's unit leads to the unit manager", async () => {
    const { prisma, service } = unitSetup('um-1');
    await service.updateStandaloneUnit('org-1', 'u1', { salesAgentIds: ['ag-2'] } as never, 'actor-1');
    expect(prisma.lead.findMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        projectId: null,
        assignedToId: { in: ['ag-1'] },
        data: { path: ['unitId'], equals: 'u1' },
      },
      select: { id: true },
    });
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['l1'] } },
      data: { assignedToId: 'um-1' },
    });
    expect(prisma.activityEvent.createMany.mock.calls[0][0].data[0].text).toBe('Assigned to Ripan Nayak');
  });

  it("keeps the team's leads when the agents are not changed, and moves only leads held outside the team", async () => {
    const { prisma, service } = unitSetup('um-1');
    await service.updateStandaloneUnit('org-1', 'u1', { notes: 'x' } as never, 'actor-1');
    expect(prisma.lead.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.lead.findMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        projectId: null,
        data: { path: ['unitId'], equals: 'u1' },
        assignedToId: { notIn: ['um-1', 'ag-1', 'ag-2'] },
      },
      select: { id: true },
    });
  });

  it('gives a lead held by someone off the team back to the org admin when the unit has no manager or agents', async () => {
    const { prisma, service } = unitSetup(null);
    prisma.unit.findFirst.mockResolvedValue({
      id: 'u1', orgId: 'org-1', projectId: null, managerId: null, variantLabel: null, salesAgents: [],
    });
    await service.updateStandaloneUnit('org-1', 'u1', { notes: 'x' } as never, 'actor-1');
    expect(prisma.lead.findMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        projectId: null,
        data: { path: ['unitId'], equals: 'u1' },
        assignedToId: { notIn: ['admin-1'] },
      },
      select: { id: true },
    });
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['l1'] } },
      data: { assignedToId: 'admin-1' },
    });
  });
});

describe('ProjectsService — old leads follow the manager', () => {
  function managerSetup() {
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]),
        findFirst: jest.fn((args: { where: { id?: string } }) =>
          Promise.resolve(
            args.where.id
              ? { id: args.where.id, firstName: 'Ripan', lastName: 'Nayak', email: 'r@x.test' }
              : { id: 'admin-1', firstName: 'Boss', lastName: null, email: 'b@x.test' },
          ),
        ),
      },
      lead: {
        findMany: jest.fn().mockResolvedValue([{ id: 'old-lead' }]),
        updateMany: jest.fn(),
      },
      activityEvent: { createMany: jest.fn() },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const service = new ProjectsService(prisma as never, {} as never);
    const move = (old: string | null, next: string | null) =>
      (service as unknown as {
        moveLeadsToManager: (o: string, s: object, a: string | null, b: string | null, actor?: string) => Promise<void>;
      }).moveLeadsToManager('org-1', { orgId: 'org-1', projectId: 'p1' }, old, next, 'actor-1');
    return { prisma, move };
  }

  it("a new manager takes the admin's old leads; agents' leads are untouched", async () => {
    const { prisma, move } = managerSetup();
    await move(null, 'mgr-1');
    expect(prisma.lead.findMany).toHaveBeenCalledWith({
      where: { AND: [{ orgId: 'org-1', projectId: 'p1' }, { assignedToId: { in: ['admin-1'] } }] },
      select: { id: true },
    });
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['old-lead'] } },
      data: { assignedToId: 'mgr-1' },
    });
    expect(prisma.activityEvent.createMany.mock.calls[0][0].data[0].text).toBe('Assigned to Ripan Nayak');
  });

  it("a changed manager takes the previous manager's (and the admin's) leads", async () => {
    const { prisma, move } = managerSetup();
    await move('mgr-old', 'mgr-1');
    expect(prisma.lead.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      assignedToId: { in: ['admin-1', 'mgr-old'] },
    });
  });

  it("removing the manager gives the manager's leads back to the org admin", async () => {
    const { prisma, move } = managerSetup();
    await move('mgr-old', null);
    expect(prisma.lead.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      assignedToId: { in: ['mgr-old'] },
    });
    expect(prisma.lead.updateMany.mock.calls[0][0].data).toEqual({ assignedToId: 'admin-1' });
  });

  it('does nothing when there is no manager before or after', async () => {
    const { prisma, move } = managerSetup();
    await move(null, null);
    expect(prisma.lead.findMany).not.toHaveBeenCalled();
  });
});

describe('ProjectsService.removeStandaloneUnit', () => {
  it("moves the unit's leads to the org admin before deleting it, changing only owner and marker", async () => {
    const prisma = {
      unit: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'u1', orgId: 'org-1', projectId: null, configuration: 'Villas', unitNo: 'C-209',
        }),
        delete: jest.fn(),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'admin-1', firstName: 'Boss', lastName: null, email: 'b@x.test' }),
      },
      lead: {
        findMany: jest.fn().mockResolvedValue([{ id: 'l1', assignedToId: 'ravi' }]),
        updateMany: jest.fn(),
      },
      activityEvent: { createMany: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const service = new ProjectsService(prisma as never, {} as never);
    await service.removeStandaloneUnit('org-1', 'u1', 'actor-1');

    expect(prisma.lead.findMany).toHaveBeenCalledWith({
      where: { orgId: 'org-1', projectId: null, data: { path: ['unitId'], equals: 'u1' } },
      select: { id: true, assignedToId: true },
    });
    expect(prisma.lead.updateMany).toHaveBeenCalledWith({
      where: { orgId: 'org-1', id: { in: ['l1'] } },
      data: { deletedProjectName: 'Villas · C-209', deletedSourceIsUnit: true, assignedToId: 'admin-1' },
    });
    expect(prisma.activityEvent.createMany.mock.calls[0][0].data[0]).toMatchObject({
      agentId: 'actor-1',
      text: 'Assigned to Boss · Standalone unit "Villas · C-209" deleted',
    });
    expect(prisma.unit.delete).toHaveBeenCalledWith({ where: { id: 'u1' } });
    expect(prisma.lead.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.unit.delete.mock.invocationCallOrder[0],
    );
  });
});
