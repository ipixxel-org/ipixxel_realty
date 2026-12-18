import { actorLeadOrClauses, ASSIGNED_EVENT_PREFIX } from './lead-scope.util';

function prismaWith(managed: { id: string; name: string }[] = []) {
  return {
    project: {
      findMany: jest.fn().mockResolvedValue(managed.map((p) => ({ ...p, marketing: null }))),
    },
    projectSalesAgent: { findMany: jest.fn().mockResolvedValue([]) },
  } as never;
}

const handedOff = {
  activities: {
    some: { agentId: 'mgr-1', text: { startsWith: ASSIGNED_EVENT_PREFIX } },
  },
};

describe('actorLeadOrClauses', () => {
  it('lets a Manager keep seeing the leads they reassigned to someone else', async () => {
    const clauses = await actorLeadOrClauses(prismaWith(), 'org-1', 'mgr-1', ['manager']);
    expect(clauses).toContainEqual({ assignedToId: 'mgr-1' });
    expect(clauses).toContainEqual(handedOff);
  });

  it('keeps the managed-project clause alongside it', async () => {
    const clauses = await actorLeadOrClauses(
      prismaWith([{ id: 'p1', name: 'Sobha' }]),
      'org-1',
      'mgr-1',
      ['manager'],
    );
    expect(clauses).toContainEqual({ projectId: { in: ['p1'] } });
    expect(clauses).toContainEqual(handedOff);
  });

  it('leaves sales agents, telecallers and callers without roles unchanged', async () => {
    for (const roles of [['sales'], ['telecaller'], undefined]) {
      const clauses = await actorLeadOrClauses(prismaWith(), 'org-1', 'mgr-1', roles);
      expect(clauses).toEqual([{ assignedToId: 'mgr-1' }]);
    }
  });

  it('matches the text both reassign paths write', () => {
    expect(`${ASSIGNED_EVENT_PREFIX}Subham Nayak`).toBe('Assigned to Subham Nayak');
  });
});
