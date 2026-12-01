import type { PrismaService } from '../../database/prisma.service';
import { FormUsageService } from './form-usage.service';
import { formRefsInContent, pageKind } from './form-usage.util';

type Obj = Record<string, unknown>;

const block = (type: string, props: Obj = {}, variant = 'default') => ({
  id: `b-${type}`,
  type,
  variant,
  props,
});
const formCopy = (id: string, embedId = `emb-${id}`) => ({
  id,
  embed: { id: embedId },
});
const site = (blocks: unknown[], more: Obj = {}) => ({
  site: { pages: [{ id: 'home', blocks }], ...more },
});
const refs = (content: unknown) => [...formRefsInContent(content)].sort();

describe('formRefsInContent', () => {
  const FORMS = { forms: [formCopy('first'), formCopy('my-floor')] };

  it('ignores form copies the page never shows', () => {
    expect(refs(site([block('faq')], FORMS))).toEqual([]);
  });

  it.each([
    ['lead-form'],
    ['site-visit'],
    ['contact'],
    ['newsletter'],
    ['ipx-form'],
    ['off-canvas'],
    ['floor-plans'],
    ['download-brochure'],
  ])('%s shows its own form', (type) => {
    expect(refs(site([block(type, { formId: 'x' })], FORMS))).toEqual(['x']);
  });

  it.each([
    ['project-banner', 'split-form', 'classic'],
    ['ipixxel-hero', 'modern-form', 'offer-slider'],
  ])('%s shows its form only as %s', (type, withForm, without) => {
    const page = (variant: string) =>
      refs(site([block(type, { formId: 'x' }, variant)], FORMS));
    expect(page(withForm)).toEqual(['x']);
    expect(page(without)).toEqual([]);
  });

  it("ignores form ids on blocks that don't show a form", () => {
    const blocks = [
      block('cta', { formId: 'x', buttonUrl: '#enquire' }),
      block('off-canvas', { formId: 'x', showForm: false }),
      block('off-canvas', { formId: 'x', showForm: 'false' }),
      block('floor-plans', { formId: 'x', gateEnabled: false }),
      block('heading', { formId: 'x' }),
    ];
    expect(refs(site(blocks, FORMS))).toEqual([]);
  });

  it("uses the page's first form when a block has none", () => {
    expect(refs(site([block('lead-form', { formId: '' })], FORMS))).toEqual([
      'first',
    ]);
    expect(
      refs(site([block('ipixxel-hero', {}, 'modern-form')], FORMS)),
    ).toEqual(['first']);
    expect(refs(site([block('lead-form')]))).toEqual([]);
  });

  it('finds blocks inside containers, at any depth', () => {
    const columns = (...blocks: unknown[]) =>
      block('columns', { columns: [{ blocks: [] }, { blocks }] });
    expect(
      refs(site([columns(columns(block('lead-form', { formId: 'x' })))])),
    ).toEqual(['x']);
    // As on the page, only top-level floor plans get the first form.
    expect(refs(site([block('floor-plans')], FORMS))).toEqual(['first']);
    expect(refs(site([columns(block('floor-plans'))], FORMS))).toEqual([
      'my-floor',
    ]);
  });

  it('counts only popups that something opens', () => {
    const more = {
      ...FORMS,
      popups: [
        { id: 'p1', formId: 'one' },
        { id: 'p2', formId: 'two' },
        { id: 'p3' },
      ],
    };
    const page = (...blocks: unknown[]) => refs(site(blocks, more));
    expect(page(block('faq'))).toEqual([]);
    expect(page(block('cta', { popupId: 'p2' }))).toEqual(['two']);
    expect(page(block('cta', { popupId: 'p3' }))).toEqual(['first']);
    expect(page(block('cta', { buttonUrl: '#popup' }))).toEqual(['one']);
    expect(page(block('project-banner', { secondaryCta: 'Get' }))).toEqual([
      'one',
    ]);
    expect(
      page(
        block('project-banner', { secondaryCta: 'Get', secondaryCtaUrl: '/x' }),
      ),
    ).toEqual([]);
    // The form chosen on the block replaces the popup's.
    expect(
      page(block('download-brochure', { popupId: 'p2', formId: 'x' })),
    ).toEqual(['x']);
  });

  it.each([
    ['#popup:emb_abc', 'emb_abc'],
    ['Enquire | #popup:emb_abc\nHome | #top', 'emb_abc'],
    ['http://localhost:3001/embed/form/emb_abc', 'emb_abc'],
    ['https://app.test/embed/form/emb_abc?x=1#y', 'emb_abc'],
    ['/embed/form/a%20b', 'a b'],
    ['<iframe src="https://app.test/embed/form/emb_abc"></iframe>', 'emb_abc'],
    ['<div data-prestate-form="emb_abc"></div>', 'emb_abc'],
  ])('finds the form in %j', (text, ref) => {
    expect(refs(site([block('text', { items: [{ url: text }] })]))).toEqual([
      ref,
    ]);
  });

  it.each([
    '#popular',
    '#popup-section',
    '#enquire',
    '/forms/x',
    'https://x.com/embed/video/1',
  ])('ignores the link %s', (url) => {
    expect(refs(site([block('text', { url })], FORMS))).toEqual([]);
  });

  it("turns the embed id of the page's own copy into its form id", () => {
    expect(
      refs(site([block('text', { url: '#popup:emb-first' })], FORMS)),
    ).toEqual(['first']);
  });

  it('reads every way a page is saved', () => {
    const blocks = [block('lead-form', { formId: 'x' })];
    expect(refs({ site: { blocks } })).toEqual(['x']);
    expect(refs({ site: null, config: { site: { blocks } } })).toEqual(['x']);
    expect(
      refs({ site: { blocks: [block('lead-form')] }, config: FORMS }),
    ).toEqual(['first']);
    // Old pages made of sections.
    expect(
      refs({
        sections: [
          { type: 'lead-form', settings: { formId: 'x' } },
          { type: 'gallery', settings: { formId: 'y' } },
        ],
      }),
    ).toEqual(['x']);
    // The page that's shown, not a leftover copy of its blocks.
    expect(
      refs(site(blocks, { blocks: [block('lead-form', { formId: 'old' })] })),
    ).toEqual(['x']);
  });

  it.each([
    [null],
    ['text'],
    [5],
    [[]],
    [{}],
    [{ site: { blocks: [null, 'x', {}, { type: 5, props: 'x' }] } }],
    [{ site: { pages: [null] }, sections: 'x', config: [] }],
  ])('copes with unexpected content: %j', (content) => {
    expect(refs(content)).toEqual([]);
    expect(pageKind(content)).toBe('other');
  });
});

describe('pageKind', () => {
  const project = { kind: 'project', projectId: 'p' };
  const unit = { kind: 'unit', unitId: 'u' };
  it('uses the page’s link to a project or standalone unit', () => {
    expect(pageKind({ config: { propertyBinding: project } })).toBe('project');
    expect(pageKind({ config: { propertyBinding: unit } })).toBe('unit');
    expect(pageKind({ site: { propertyBinding: unit } })).toBe('unit');
    // The builder uses config first too.
    expect(
      pageKind({
        config: { propertyBinding: project },
        site: { propertyBinding: unit },
      }),
    ).toBe('project');
    expect(pageKind({ config: {}, site: {} })).toBe('other');
  });
});

describe('FormUsageService', () => {
  interface Form {
    id: string;
    orgId: string | null;
    content: unknown;
  }
  interface Page {
    id: string;
    orgId: string;
    name: string;
    status: string;
    parentId: string | null;
    content: unknown;
    publishedContent: unknown;
  }
  const form = (id: string, orgId: string | null, contentId: string): Form => ({
    id,
    orgId,
    content: formCopy(contentId),
  });
  const uses = (formId: string, binding?: Obj) => ({
    ...site([block('lead-form', { formId })]),
    config: binding ? { propertyBinding: binding } : {},
  });
  const page = (
    id: string,
    content: unknown,
    more: Partial<Page> = {},
  ): Page => ({
    id,
    orgId: 'org-a',
    name: `Page ${id}`,
    status: 'published',
    parentId: null,
    content,
    publishedContent: null,
    ...more,
  });

  /** Just enough of Prisma, with real filtering. Forms are oldest first. */
  function setup(forms: Form[], pages: Page[]) {
    const findPages = jest.fn(
      ({
        where,
        take,
      }: {
        where: { orgId: string; id?: { gt: string } };
        take: number;
      }) =>
        Promise.resolve(
          pages
            .filter(
              (p) =>
                p.orgId === where.orgId && (!where.id || p.id > where.id.gt),
            )
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, take),
        ),
    );
    const prisma = {
      leadForm: {
        findMany: ({ where }: { where: { orgId: string } }) =>
          Promise.resolve(forms.filter((f) => f.orgId === where.orgId)),
      },
      landingPage: { findMany: findPages },
    };
    const service = new FormUsageService(prisma as unknown as PrismaService);
    const usage = async (orgId = 'org-a') =>
      Object.fromEntries(
        (await service.listPages(orgId)).map((f) => [f.formId, f.pages]),
      );
    return { usage, findPages };
  }

  it('lists each form’s pages by type, sorted by name', async () => {
    const project = { kind: 'project', projectId: 'p' };
    const unit = { kind: 'unit', unitId: 'u' };
    const { usage } = setup(
      [form('f1', 'org-a', 'one'), form('f2', 'org-a', 'two')],
      [
        page('1', uses('one', project), { name: 'Zed', status: 'draft' }),
        page('2', uses('one', unit), { name: 'Amber' }),
        page('3', uses('emb-one'), { name: 'Mid' }),
        page('4', uses('deleted-form')),
      ],
    );
    expect(await usage()).toEqual({
      f1: [
        { id: '2', name: 'Amber', status: 'published', kind: 'unit' },
        { id: '3', name: 'Mid', status: 'published', kind: 'other' },
        { id: '1', name: 'Zed', status: 'draft', kind: 'project' },
      ],
    });
  });

  it("never mixes organisations, even when their forms' ids match", async () => {
    const { usage } = setup(
      [
        form('a', 'org-a', 'form-site-visit'),
        form('b', 'org-b', 'form-site-visit'),
        form('admin', null, 'form-site-visit'),
      ],
      [
        page('1', uses('form-site-visit')),
        page('2', uses('form-site-visit'), { orgId: 'org-b' }),
        // Another organisation's form, by its row id.
        page('3', uses('b')),
      ],
    );
    expect(Object.entries(await usage('org-a'))).toMatchObject([
      ['a', [{ id: '1' }]],
    ]);
    expect(Object.entries(await usage('org-b'))).toMatchObject([
      ['b', [{ id: '2' }]],
    ]);
  });

  it('checks the live version too, but only while the page is published', async () => {
    const edited = { publishedContent: uses('live') };
    const forms = [form('f1', 'org-a', 'draft'), form('f2', 'org-a', 'live')];
    const published = setup(forms, [page('1', uses('draft'), edited)]);
    expect(Object.keys(await published.usage())).toEqual(['f1', 'f2']);
    const offline = setup(forms, [
      page('1', uses('draft'), { ...edited, status: 'unpublished' }),
    ]);
    expect(Object.keys(await offline.usage())).toEqual(['f1']);
  });

  it('counts a thank-you page as its landing page, once', async () => {
    const unit = { kind: 'unit', unitId: 'u' };
    const { usage } = setup(
      [form('f1', 'org-a', 'one'), form('f2', 'org-a', 'two')],
      [
        // Listed before its landing page.
        page(
          '1',
          site([
            block('lead-form', { formId: 'one' }),
            block('contact', { formId: 'two' }),
          ]),
          { parentId: '2' },
        ),
        page('2', uses('one', unit)),
      ],
    );
    const result = await usage();
    expect(result.f1).toMatchObject([{ id: '2', kind: 'unit' }]);
    expect(result.f2).toMatchObject([{ id: '2', kind: 'unit' }]);
    expect(result.f1).toHaveLength(1);
  });

  it('uses the older of two forms with the same id, and row ids for the other', async () => {
    const { usage } = setup(
      [form('old', 'org-a', 'same'), form('new', 'org-a', 'same')],
      [page('1', uses('same')), page('2', uses('new'))],
    );
    expect(await usage()).toMatchObject({
      old: [{ id: '1' }],
      new: [{ id: '2' }],
    });
  });

  it('reads every page when there are more than one batch', async () => {
    const pages = Array.from({ length: 100 }, (_, i) =>
      page(String(i).padStart(3, '0'), uses('one')),
    );
    const { usage, findPages } = setup([form('f1', 'org-a', 'one')], pages);
    expect((await usage()).f1).toHaveLength(100);
    expect(findPages).toHaveBeenCalledTimes(3);
  });
});
