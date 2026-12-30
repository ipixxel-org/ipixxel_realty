import { actorLeadOrClauses, ASSIGNED_EVENT_PREFIX } from './lead-scope.util';

type HandedOffLead = {
  id: string;
  projectId: string | null;
  landingPageId: string | null;
  data: unknown;
  deletedProjectName?: string | null;
};

function prismaWith(
  managed: { id: string; name: string }[] = [],
  opts: {
    handedOff?: HandedOffLead[];
    units?: string[];
    forms?: string[];
  } = {},
) {
  return {
    project: {
      findMany: jest.fn().mockResolvedValue(managed.map((p) => ({ ...p, marketing: null }))),
    },
    projectSalesAgent: { findMany: jest.fn().mockResolvedValue([]) },
    unit: {
      findMany: jest.fn().mockResolvedValue((opts.units ?? []).map((id) => ({ id }))),
    },
    leadForm: {
      findMany: jest.fn().mockResolvedValue((opts.forms ?? []).map((id) => ({ id }))),
    },
    activityEvent: {
      findMany: jest
        .fn()
        .mockResolvedValue((opts.handedOff ?? []).map((lead) => ({ lead }))),
    },
  } as never;
}

const lead = (id: string, extra: Partial<HandedOffLead> = {}): HandedOffLead => ({
  id,
  projectId: null,
  landingPageId: null,
  data: {},
  ...extra,
});

describe('actorLeadOrClauses', () => {
  it('lets a Manager keep seeing the manual leads they reassigned to someone else', async () => {
    const clauses = await actorLeadOrClauses(
      prismaWith([], { handedOff: [lead('manual-1')] }),
      'org-1',
      'mgr-1',
      ['manager'],
    );
    expect(clauses).toContainEqual({ assignedToId: 'mgr-1' });
    expect(clauses).toContainEqual({ id: { in: ['manual-1'] } });
  });

  it('drops handed-off leads of a project / unit / form they no longer manage', async () => {
    const clauses = await actorLeadOrClauses(
      prismaWith([], {
        handedOff: [
          lead('proj-lead', { projectId: 'p-old' }),
          lead('lp-lead', { landingPageId: 'lp-old' }),
          lead('form-lead', { data: { embedFormId: 'form-old' } }),
          lead('unit-lead', { data: { unitId: 'unit-old' } }),
        ],
      }),
      'org-1',
      'mgr-1',
      ['manager'],
    );
    expect(clauses).toEqual([{ assignedToId: 'mgr-1' }]);
  });

  it("drops a deleted project's leads, which have no project but aren't manual", async () => {
    const clauses = await actorLeadOrClauses(
      prismaWith([], { handedOff: [lead('left', { deletedProjectName: 'Saritha' })] }),
      'org-1',
      'mgr-1',
      ['manager'],
    );
    expect(clauses).toEqual([{ assignedToId: 'mgr-1' }]);
  });

  it('keeps the managed-project clause alongside it', async () => {
    const clauses = await actorLeadOrClauses(
      prismaWith([{ id: 'p1', name: 'Sobha' }], { handedOff: [lead('manual-1')] }),
      'org-1',
      'mgr-1',
      ['manager'],
    );
    expect(clauses).toContainEqual({ projectId: { in: ['p1'] } });
    expect(clauses).toContainEqual({ id: { in: ['manual-1'] } });
  });

  it('shows every lead of the standalone units and external forms they manage now', async () => {
    const clauses = await actorLeadOrClauses(
      prismaWith([], { units: ['u1'], forms: ['f1'] }),
      'org-1',
      'mgr-1',
      ['manager'],
    );
    expect(clauses).toContainEqual({
      projectId: null,
      data: { path: ['unitId'], equals: 'u1' },
    });
    expect(clauses).toContainEqual({
      projectId: null,
      data: { path: ['embedFormId'], equals: 'f1' },
      deletedProjectName: null,
    });
  });

  it('leaves sales agents, telecallers and callers without roles unchanged', async () => {
    for (const roles of [['sales'], ['telecaller'], undefined]) {
      const clauses = await actorLeadOrClauses(
        prismaWith([], { handedOff: [lead('manual-1')] }),
        'org-1',
        'mgr-1',
        roles,
      );
      expect(clauses).toEqual([{ assignedToId: 'mgr-1' }]);
    }
  });

  it('matches the text both reassign paths write', () => {
    expect(`${ASSIGNED_EVENT_PREFIX}Subham Nayak`).toBe('Assigned to Subham Nayak');
  });
});
