import { ProjectsService } from './projects.service';

const user = (id: string, key: string, first: string | null = id, email = `${id}@x.test`) => ({
  id,
  firstName: first,
  lastName: null,
  email,
  userRoles: [{ role: { key, name: key, status: 'active' } }],
  managedProjects: [],
  salesProjects: [],
});

function serviceWith(users: unknown[]) {
  const prisma = { user: { findMany: jest.fn().mockResolvedValue(users) } };
  return new ProjectsService(prisma as never, {} as never);
}

describe('ProjectsService.listProjectAssigneeCandidates — defaultOwner', () => {
  it('names the earliest active admin as the owner of a project with no manager', async () => {
    // findMany is ordered by createdAt asc, so the first admin is the earliest.
    const service = serviceWith([user('m1', 'manager'), user('ad1', 'admin', 'Rakesh'), user('ad2', 'admin')]);
    const res = await service.listProjectAssigneeCandidates('org-1', 'manager');
    expect(res.defaultOwner).toEqual({ id: 'ad1', name: 'Rakesh' });
    expect(res.data.map((u) => u.id)).toEqual(['m1']);
    expect(res.total).toBe(1);
  });

  it('falls back to the email for a nameless admin, and is null with no admin', async () => {
    const named = await serviceWith([user('ad1', 'admin', null, 'boss@x.test')]).listProjectAssigneeCandidates('org-1', 'manager');
    expect(named.defaultOwner).toEqual({ id: 'ad1', name: 'boss@x.test' });
    const none = await serviceWith([user('s1', 'sales')]).listProjectAssigneeCandidates('org-1', 'sales_agent');
    expect(none.defaultOwner).toBeNull();
    expect(none.data.map((u) => u.id)).toEqual(['s1']);
  });
});

describe('ProjectsService standalone-unit agents — same rule as project agents', () => {
  const assert = (rows: unknown[], ids: string[]) => {
    const findMany = jest.fn().mockResolvedValue(rows);
    const service = new ProjectsService({ user: { findMany } } as never, {} as never);
    return (service as unknown as {
      assertAssignableAgents: (o: string, ids: string[]) => Promise<void>;
    }).assertAssignableAgents('org-1', ids);
  };
  const row = (id: string, key: string) => ({ id, userRoles: [{ role: { key } }] });

  it('accepts sales, telecaller and custom-role users', async () => {
    await expect(
      assert([row('s', 'sales'), row('t', 'telecaller'), row('x', 'org_a1c222fc_xyz')], ['s', 't', 'x']),
    ).resolves.toBeUndefined();
  });

  it('rejects admins, managers, and anyone not active in this org', async () => {
    await expect(assert([row('a', 'admin')], ['a'])).rejects.toThrow('not admins or managers');
    await expect(assert([row('m', 'manager')], ['m'])).rejects.toThrow('not admins or managers');
    await expect(assert([], ['gone'])).rejects.toThrow('not admins or managers');
  });

  it('does nothing when no agent is being added', async () => {
    await expect(assert([], [])).resolves.toBeUndefined();
  });
});
