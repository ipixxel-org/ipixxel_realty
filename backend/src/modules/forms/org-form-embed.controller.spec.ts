import { PERMISSION_METADATA_KEY } from '../../common/decorators/require-permission.decorator';
import {
  clampToModuleActions,
  computeEffectivePermissions,
  fullModulePermission,
  moduleActions,
  roleDefaults,
} from '../../common/utils/permissions.util';
import { OrgFormEmbedController } from './org-form-embed.controller';

/** Lead Forms > Embed code: the form's </> popup. */
describe('Lead Forms > Embed code', () => {
  const required = (method: keyof OrgFormEmbedController) =>
    Reflect.getMetadata(PERMISSION_METADATA_KEY, OrgFormEmbedController.prototype[method]);

  it('is offered on Lead Forms, after Delete', () => {
    expect(moduleActions('forms')).toEqual(['view', 'add', 'edit', 'delete', 'embed']);
  });

  it('guards setting up a website and its file; listing stays on View', () => {
    for (const method of ['add', 'file', 'verify', 'remove', 'updateProjectName'] as const) {
      expect(required(method)).toEqual({ module: 'forms', action: 'embed', enforceForOrgAdmin: true });
    }
    expect(required('list')).toEqual({ module: 'forms', action: 'view', enforceForOrgAdmin: true });
  });

  it('Manager keeps it by default; Sales never had Lead Forms', () => {
    expect(roleDefaults('manager').forms?.embed).toBe(true);
    expect(roleDefaults('sales').forms).toBeUndefined();
  });

  it('a saved Lead Forms row decides it on its own, apart from Edit', () => {
    const row = {
      ...fullModulePermission('forms'),
      canEdit: true,
      canEmbed: false,
    };
    const effective = computeEffectivePermissions({
      roleKeys: ['manager'],
      rolePermissions: [{ role: { key: 'manager' }, ...row }],
      userOverrides: [],
    });
    expect(effective.has('forms', 'edit')).toBe(true);
    expect(effective.has('forms', 'embed')).toBe(false);
  });

  it('is never kept on another module', () => {
    expect(clampToModuleActions({ ...fullModulePermission('crm') }).canEmbed).toBe(false);
  });
});
