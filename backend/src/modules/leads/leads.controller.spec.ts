import { ForbiddenException } from '@nestjs/common';
import { LeadsController } from './leads.controller';

/**
 * Lead Center > Assign / Status, checked by what a request actually changes:
 * a new assignee needs Assign; a new status or lead type needs Status; the
 * lead's other details need Edit. Runs the real permission check
 * (assertOrgPermission) against a role's saved Lead Center row.
 */
function setup({
  roleKey = 'sales',
  crm = { canView: true, canEdit: true, canAssign: true, canStatus: true },
  lead = { assignedToId: 'ag-1', status: 'new', temperature: null, projectId: 'p1' },
}: {
  roleKey?: string;
  crm?: Partial<Record<'canView' | 'canAdd' | 'canEdit' | 'canAssign' | 'canStatus', boolean>>;
  lead?: Record<string, unknown> | null;
} = {}) {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'u1',
        orgId: 'org-1',
        userRoles: [{ role: { key: roleKey } }],
      }),
    },
    roleModulePermission: {
      findMany: jest.fn().mockResolvedValue([
        {
          orgId: 'org-1',
          moduleKey: 'crm',
          canView: false,
          canAdd: false,
          canEdit: false,
          canDelete: false,
          canApprove: false,
          canActivate: false,
          canDeactivate: false,
          canAddLead: false,
          canAssign: false,
          canStatus: false,
          ...crm,
        },
      ]),
    },
    userModulePermission: { findMany: jest.fn().mockResolvedValue([]) },
    lead: { findFirst: jest.fn().mockResolvedValue(lead) },
  };
  const service = {
    assign: jest.fn().mockResolvedValue({ ok: true }),
    update: jest.fn().mockResolvedValue({ ok: true }),
    listAssignableUsers: jest.fn().mockResolvedValue({ data: [] }),
  };
  const controller = new LeadsController(service as never, prisma as never);
  const user = { sub: 'u1', orgId: 'org-1' } as never;
  return { controller, service, user };
}

describe('LeadsController — Lead Center Assign / Status', () => {
  describe('PATCH :id/assign', () => {
    it('lets a role with Assign hand the lead to someone else', async () => {
      const { controller, service, user } = setup({ crm: { canView: true, canAssign: true } });
      await controller.assign(user, 'l1', { assignedToId: '22222222-2222-4222-8222-222222222222' });
      expect(service.assign).toHaveBeenCalled();
    });

    it('refuses a new assignee without Assign, even with Edit and Status', async () => {
      const { controller, service, user } = setup({
        crm: { canView: true, canEdit: true, canStatus: true, canAssign: false },
      });
      await expect(
        controller.assign(user, 'l1', { assignedToId: '22222222-2222-4222-8222-222222222222' }),
      ).rejects.toThrow(/Lead Center > Assign/);
      // Unassigning is a change of assignee too.
      await expect(controller.assign(user, 'l1', {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.assign).not.toHaveBeenCalled();
    });

    it('lets a role with Status (and no Assign) change only the status', async () => {
      const { controller, service, user } = setup({
        crm: { canView: true, canStatus: true, canAssign: false },
      });
      // The status dropdown sends the current assignee back unchanged.
      await controller.assign(user, 'l1', { assignedToId: 'ag-1', status: 'follow_up', note: 'Called' });
      expect(service.assign).toHaveBeenCalled();
    });

    it('refuses a status change without Status', async () => {
      const { controller, user } = setup({ crm: { canView: true, canEdit: true, canAssign: true, canStatus: false } });
      await expect(
        controller.assign(user, 'l1', { assignedToId: 'ag-1', status: 'won', note: 'Booked' }),
      ).rejects.toThrow(/Lead Center > Status/);
    });

    it("the org admin follows Super Admin's Assign / Status setting for the Admin role", async () => {
      const allowed = setup({
        roleKey: 'admin',
        crm: { canView: true, canAssign: true, canStatus: true },
      });
      await allowed.controller.assign(allowed.user, 'l1', {
        assignedToId: '22222222-2222-4222-8222-222222222222',
        status: 'won',
        note: 'x',
      });
      expect(allowed.service.assign).toHaveBeenCalled();

      const noAssign = setup({ roleKey: 'admin', crm: { canView: true, canEdit: true, canStatus: true } });
      await expect(
        noAssign.controller.assign(noAssign.user, 'l1', {
          assignedToId: '22222222-2222-4222-8222-222222222222',
          status: 'new',
        }),
      ).rejects.toThrow(/Lead Center > Assign/);

      const noStatus = setup({ roleKey: 'admin', crm: { canView: true, canEdit: true, canAssign: true } });
      await expect(
        noStatus.controller.assign(noStatus.user, 'l1', { assignedToId: 'ag-1', status: 'won', note: 'x' }),
      ).rejects.toThrow(/Lead Center > Status/);
      expect(noStatus.service.assign).not.toHaveBeenCalled();
    });

    it('the org admin keeps Assign / Status when Super Admin never saved a Lead Center row', async () => {
      const { controller, service, user } = setup({ roleKey: 'admin' });
      // No saved crm row for the Admin role at all.
      (controller as unknown as { prisma: { roleModulePermission: { findMany: jest.Mock } } })
        .prisma.roleModulePermission.findMany.mockResolvedValue([]);
      await controller.assign(user, 'l1', {
        assignedToId: '22222222-2222-4222-8222-222222222222',
        status: 'won',
        note: 'x',
      });
      expect(service.assign).toHaveBeenCalled();
    });

    it('the org admin still edits lead details without the Edit row (Edit is not enforced for them)', async () => {
      const { controller, service, user } = setup({ roleKey: 'admin', crm: { canView: true } });
      await controller.update(user, 'l1', { notes: 'call back' } as never);
      expect(service.update).toHaveBeenCalled();
    });
  });

  describe('PATCH :id', () => {
    it('lead type needs Status, not Edit', async () => {
      const ok = setup({ crm: { canView: true, canStatus: true } });
      await ok.controller.update(ok.user, 'l1', { temperature: 'hot' } as never);
      expect(ok.service.update).toHaveBeenCalled();

      const denied = setup({ crm: { canView: true, canEdit: true, canStatus: false } });
      await expect(
        denied.controller.update(denied.user, 'l1', { temperature: 'hot' } as never),
      ).rejects.toThrow(/Lead Center > Status/);
    });

    it('the edit form saves without Assign / Status when it sends them back unchanged', async () => {
      const { controller, service, user } = setup({ crm: { canView: true, canEdit: true } });
      await controller.update(user, 'l1', {
        city: 'Pune',
        temperature: null,
        assignedToId: 'ag-1',
      } as never);
      expect(service.update).toHaveBeenCalled();
    });

    it('a changed assignee in the edit form needs Assign', async () => {
      const { controller, user } = setup({ crm: { canView: true, canEdit: true } });
      await expect(
        controller.update(user, 'l1', { city: 'Pune', assignedToId: 'other' } as never),
      ).rejects.toThrow(/Lead Center > Assign/);
    });

    it('a project change without Assign lets the server pick the new owner', async () => {
      const { controller, service, user } = setup({ crm: { canView: true, canEdit: true } });
      const dto = { projectId: 'p2', assignedToId: 'mgr-2' } as Record<string, unknown>;
      await controller.update(user, 'l1', dto as never);
      // Dropped, so the service gives the lead to p2's default owner.
      expect(service.update.mock.calls[0][3].assignedToId).toBeUndefined();
    });

    it('other details still need Edit', async () => {
      const { controller, user } = setup({ crm: { canView: true, canStatus: true, canAssign: true } });
      await expect(controller.update(user, 'l1', { city: 'Pune' } as never)).rejects.toThrow(
        /Lead Center > Edit/,
      );
    });
  });

  describe('GET assignable', () => {
    it('is open to Assign or Edit, not View alone', async () => {
      const assign = setup({ crm: { canView: true, canAssign: true } });
      await assign.controller.listAssignableUsers(assign.user);
      expect(assign.service.listAssignableUsers).toHaveBeenCalled();

      const edit = setup({ crm: { canView: true, canEdit: true } });
      await edit.controller.listAssignableUsers(edit.user);
      expect(edit.service.listAssignableUsers).toHaveBeenCalled();

      const viewOnly = setup({ crm: { canView: true } });
      await expect(viewOnly.controller.listAssignableUsers(viewOnly.user)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});
