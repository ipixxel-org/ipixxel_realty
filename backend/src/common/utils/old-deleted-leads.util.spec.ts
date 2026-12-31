import { classifyOldLead, type OrgInventory } from './old-deleted-leads.util';

const org: OrgInventory = {
  liveProjectIds: new Set(['p-live']),
  liveProjectNames: new Set(['saritha']),
  liveProjectPageIds: new Set(['lp-live']),
  liveUnitIds: new Set(['u-live']),
  liveUnitLabels: new Set(['villas · c-1']),
  liveFormIds: new Set(['f-live']),
  formNames: new Set(['brochure popup']),
  goneProjects: new Map([['p-gone', 'Sobha']]),
  goneUnits: new Map([['u-gone', 'Villas · C-209']]),
  projectOfUnit: new Map([['pu-gone', 'p-gone']]),
  pageBindings: new Map([
    ['lp-gone', { kind: 'project' as const, id: 'p-gone' }],
    ['lp-unit-gone', { kind: 'unit' as const, id: 'u-gone' }],
    ['lp-bound', { kind: 'project' as const, id: 'p-live' }],
  ]),
};
const check = (data: object, extra: object = {}) =>
  classifyOldLead(
    { projectId: null, landingPageId: null, formName: 'Get Price', data, ...extra },
    org,
  );
const project = (name = 'Sobha') => ({ result: 'move', name, isUnit: false });
const unit = { result: 'move', name: 'Villas · C-209', isUnit: true };

describe('classifyOldLead', () => {
  it('moves leads whose project or unit is known to be deleted', () => {
    expect(check({ unitId: 'u-gone', project: 'Get Price' })).toEqual(unit);
    expect(check({ unitId: 'pu-gone' })).toEqual(project());
    expect(check({ project: 'sobha' })).toEqual(project());
    expect(check({ project: 'Villas · C-209' })).toEqual(unit);
    expect(check({}, { landingPageId: 'lp-gone' })).toEqual(project());
    expect(check({ project: 'Sobha Renamed' }, { landingPageId: 'lp-gone' })).toEqual(
      project('Sobha Renamed'),
    );
    expect(check({}, { landingPageId: 'lp-unit-gone' })).toEqual(unit);
  });

  it('keeps leads with a live project, unit or form', () => {
    const keep = { result: 'keep' };
    expect(check({ project: 'Sobha' }, { projectId: 'p-live' })).toEqual(keep);
    expect(check({ unitId: 'u-live', project: 'Sobha' })).toEqual(keep);
    expect(check({ project: 'Saritha' }, { landingPageId: 'lp-gone' })).toEqual(keep);
    expect(check({ project: 'Villas · C-1' })).toEqual(keep);
    expect(check({ embedFormId: 'f-live', project: 'Get Price' })).toEqual(keep);
    expect(check({}, { landingPageId: 'lp-live' })).toEqual(keep);
    expect(check({}, { landingPageId: 'lp-bound' })).toEqual(keep);
  });

  it('moves external leads whose form was deleted, but only reports hosted ones', () => {
    const gone = { embedFormId: 'f-gone', project: 'Get Price' };
    const form = { result: 'move-form', name: 'Get Price' };
    expect(check(gone)).toEqual(form);
    expect(check({ ...gone, captureChannel: 'external_embed' })).toEqual(form);
    expect(check({ ...gone, captureChannel: 'hosted_form' })).toEqual({ result: 'unsure', text: 'Get Price' });
    // Linked to a project / unit that still exists: stays with it.
    expect(check(gone, { projectId: 'p-live' })).toEqual({ result: 'keep' });
    expect(check({ ...gone, unitId: 'u-live' })).toEqual({ result: 'keep' });
    // Its project was deleted too: the project's name wins.
    expect(check({ ...gone, project: 'Sobha' })).toEqual(project());
  });

  it('keeps manual leads, and leads whose "project" is only a form name', () => {
    expect(check({ fullName: 'A' }, { formName: 'Manual lead' })).toEqual({ result: 'keep' });
    expect(check({ project: 'brochure popup' })).toEqual({ result: 'keep' });
  });

  it('only reports leads with no proof of a delete', () => {
    expect(check({ project: 'Unknown Towers' })).toEqual({ result: 'unsure', text: 'Unknown Towers' });
    expect(check({}, { formName: 'CSV import' })).toEqual({ result: 'unsure', text: 'CSV import' });
  });
});
