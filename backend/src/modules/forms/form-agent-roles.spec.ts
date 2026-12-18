import { FormsService } from './forms.service';
import { isFormAgent } from '../../common/utils/form-assignment.util';

type Role = { key: string; name?: string; status?: string };
const u = (id: string, ...roles: Role[]) => ({
  id,
  firstName: id,
  lastName: null,
  email: `${id}@x.test`,
  userRoles: roles.map((r) => ({ role: { name: r.key, status: 'active', ...r } })),
});

describe('isFormAgent — same rule as project sales agents', () => {
  it('accepts Sales, Telecaller and custom roles; rejects Admin / Manager / no role', () => {
    expect(isFormAgent(['sales'])).toBe(true);
    expect(isFormAgent(['telecaller'])).toBe(true);
    expect(isFormAgent(['xyz'])).toBe(true);
    expect(isFormAgent(['admin'])).toBe(false);
    expect(isFormAgent(['super_admin'])).toBe(false);
    expect(isFormAgent(['manager'])).toBe(false);
    expect(isFormAgent(['xyz', 'manager'])).toBe(false);
    expect(isFormAgent([])).toBe(false);
  });
});

describe('FormsService external lead assignment — custom roles', () => {
  it('lists a custom-role user (e.g. "xyz") as an Agent, with their role name', async () => {
    const findMany = jest.fn().mockResolvedValue([
      u('mgr', { key: 'manager', name: 'Manager' }),
      u('dilu', { key: 'telecaller', name: 'Telecaller' }),
      u('subham', { key: 'sales', name: 'Sales' }),
      u('newbie', { key: 'xyz', name: 'xyz' }),
      u('boss', { key: 'admin', name: 'Admin' }),
    ]);
    const service = new FormsService({ user: { findMany } } as never);
    const res = await service.assignmentOptions('org-1');

    expect(res.managers.map((m) => m.id)).toEqual(['mgr']);
    expect(res.agents.map((a) => a.id)).toEqual(['dilu', 'subham', 'newbie']);
    expect(res.agents.find((a) => a.id === 'newbie')?.role).toEqual({ key: 'xyz', name: 'xyz' });
    expect(res.agents.find((a) => a.id === 'dilu')?.role).toEqual({ key: 'telecaller', name: 'Telecaller' });
    // Still only active, unpaused users of this org holding an active role.
    expect(findMany.mock.calls[0][0].where).toEqual({
      orgId: 'org-1',
      status: 'active',
      billingPausedAt: null,
      userRoles: { some: { role: { status: 'active' } } },
    });
  });

  it('keeps a custom-role Agent on save; drops Admins, Managers and inactive roles', async () => {
    const findMany = jest.fn().mockResolvedValue([
      u('mgr', { key: 'manager' }),
      u('newbie', { key: 'xyz' }),
      u('boss', { key: 'admin' }),
      u('gone', { key: 'xyz', status: 'inactive' }),
    ]);
    const service = new FormsService({ user: { findMany } } as never);
    const clean = (service as unknown as {
      cleanAssignment: (o: string, c: Record<string, unknown>) => Promise<Record<string, unknown>>;
    }).cleanAssignment.bind(service);

    const out = await clean('org-1', {
      assignment: { managerId: 'mgr', agentIds: ['newbie', 'boss', 'mgr', 'gone'] },
    });
    expect(out.assignment).toEqual({ managerId: 'mgr', agentIds: ['newbie'] });
  });
});
