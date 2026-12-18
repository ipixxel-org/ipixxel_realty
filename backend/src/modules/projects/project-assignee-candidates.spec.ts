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
