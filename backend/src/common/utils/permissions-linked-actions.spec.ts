import {
  clampToModuleActions,
  computeEffectivePermissions,
  emptyModulePermission,
  moduleActions,
  pillActions,
} from './permissions.util';

/**
 * Lead Forms shows ONE pill, "Create / Duplicate / Edit": Edit has no pill of
 * its own and always follows Create, so routes still checking forms:edit keep
 * working and can never disagree with the pill.
 */
describe('Lead Forms: Create / Duplicate / Edit is one pill', () => {
  it('offers no separate Edit pill, but Edit stays a real action', () => {
    expect(pillActions('forms')).toEqual(['view', 'add', 'delete', 'embed']);
    expect(moduleActions('forms')).toContain('edit');
  });

  it('Edit follows Create on save and read', () => {
    const on = clampToModuleActions({ ...emptyModulePermission('forms'), canView: true, canAdd: true });
    expect(on.canEdit).toBe(true);
    const off = clampToModuleActions({ ...emptyModulePermission('forms'), canView: true, canEdit: true });
    expect(off.canEdit).toBe(false);
  });

  it('Edit follows Create in effective permissions (role row + user override)', () => {
    const effective = computeEffectivePermissions({
      roleKeys: ['manager'],
      rolePermissions: [
        { role: { key: 'manager' }, moduleKey: 'forms', canView: true, canAdd: true, canEdit: false },
      ],
      userOverrides: [],
    });
    expect(effective.has('forms', 'edit')).toBe(true);

    const denied = computeEffectivePermissions({
      roleKeys: ['manager'],
      rolePermissions: [
        { role: { key: 'manager' }, moduleKey: 'forms', canView: true, canAdd: true, canEdit: true },
      ],
      userOverrides: [{ moduleKey: 'forms', canAdd: false }],
    });
    expect(denied.has('forms', 'add')).toBe(false);
    expect(denied.has('forms', 'edit')).toBe(false);
  });

  it('leaves every other module unchanged', () => {
    expect(pillActions('crm')).toEqual(moduleActions('crm'));
    const crm = clampToModuleActions({ ...emptyModulePermission('crm'), canView: true, canAdd: true });
    expect(crm.canEdit).toBe(false);
  });
});
