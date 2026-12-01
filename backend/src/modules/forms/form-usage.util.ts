/**
 * Works out which forms a landing page shows, from its saved content.
 *
 * This follows how the live page picks forms (frontend: ensureSiteForms in
 * lib/openpage/content.ts, OpenPageRuntime.tsx, popup-links.ts and the blocks
 * themselves). A new block that shows a form must be added to `formOfBlock`.
 *
 * Form copies saved on the page, and form ids on blocks that don't show a
 * form, don't count: a page can have both without using the form.
 */

type Obj = Record<string, unknown>;

interface Block {
  type: string;
  variant: string;
  props: Obj;
}
interface PageForm {
  id: string;
  embedId: string;
}

const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

// Top-level blocks of these types that have no form get the page's first one
// (FORM_BLOCK_TYPES on the frontend).
const GETS_FIRST_FORM = new Set([
  'lead-form',
  'site-visit',
  'project-banner',
  'ipx-form',
  'contact',
  'newsletter',
  'download-brochure',
  'cta',
  'floor-plans',
  'off-canvas',
]);

// Old pages made of sections, shown as these blocks (sectionToBlock on the
// frontend). Other sections never show a form.
const SECTION_BLOCKS: Record<string, string> = {
  hero: 'project-banner',
  'lead-form': 'lead-form',
  'floor-plans': 'floor-plans',
  'cta-banner': 'cta',
  cta: 'cta',
};

const toBlock = (raw: Obj): Block => ({
  type: str(raw.type),
  variant: str(raw.variant),
  props: obj(raw.props),
});

function pageParts(content: unknown) {
  const root = obj(content);
  const config = obj(root.config);
  const site = [root.site, config.site]
    .map(obj)
    .find((s) => Array.isArray(s.blocks) || list(s.pages).length > 0);

  let blocks: Block[];
  if (site) {
    const firstPage = list(list(site.pages)[0]?.blocks);
    blocks = (firstPage.length ? firstPage : list(site.blocks)).map(toBlock);
  } else {
    blocks = list(root.sections).map((section) => ({
      type: SECTION_BLOCKS[str(section.type)] ?? 'custom-section',
      variant: 'default',
      props: obj(section.settings),
    }));
  }

  const siteForms = list(site?.forms);
  const forms = (siteForms.length ? siteForms : list(config.forms)).map(
    (form): PageForm => ({
      id: str(form.id),
      embedId: str(obj(form.embed).id),
    }),
  );
  return { blocks, forms, popups: list(site?.popups) };
}

/** Form ids in button links, popup links and pasted embed code. */
function linkRefs(text: string): string[] {
  const found = [
    ...text.matchAll(/#popup(?![\w-])(?::([^\s"'<>|\\]*))?/gi),
    ...text.matchAll(/\/embed\/form\/([^\s/?#"'<>|\\]+)/gi),
    ...text.matchAll(/data-(?:prestate-)?form\s*=\s*["']([^"']+)["']/gi),
  ];
  return found.map((match) => {
    const ref = match[1] ?? '';
    try {
      return decodeURIComponent(ref).trim();
    } catch {
      return ref.trim();
    }
  });
}

function eachText(value: unknown, visit: (text: string) => void) {
  if (typeof value === 'string') visit(value);
  else if (Array.isArray(value)) value.forEach((v) => eachText(v, visit));
  else if (isObj(value)) {
    Object.values(value).forEach((v) => eachText(v, visit));
  }
}

/**
 * The ids of the forms shown by one version of a page: form ids, embed ids or
 * saved form (row) ids, as used on the page.
 */
export function formRefsInContent(content: unknown): Set<string> {
  const { blocks, forms, popups } = pageParts(content);
  const firstForm = forms[0]?.id ?? '';
  const refs = new Set<string>();

  const use = (ref: string) => {
    if (!ref) return;
    // The page's own copy may be used by its embed id.
    const copy = forms.find((f) => f.id === ref || f.embedId === ref);
    refs.add(copy?.id || ref);
  };
  /** The form in a popup; without an id, the page's first popup. */
  const popupForm = (popupId = '') => {
    const popup = popupId
      ? popups.find((p) => str(p.id) === popupId)
      : popups[0];
    return str(popup?.formId) || firstForm;
  };

  const formOfBlock = (block: Block, nested: boolean): string => {
    const { type, variant, props } = block;
    const own =
      str(props.formId) ||
      (!nested && GETS_FIRST_FORM.has(type) ? firstForm : '');
    switch (type) {
      case 'lead-form':
      case 'site-visit':
      case 'contact':
      case 'newsletter':
      case 'ipx-form':
        return own || firstForm;
      case 'project-banner':
        return variant === 'split-form' ? own || firstForm : '';
      case 'ipixxel-hero':
        return variant === 'modern-form' ? own || firstForm : '';
      case 'off-canvas':
        return String(props.showForm) === 'false' ? '' : own || firstForm;
      case 'floor-plans':
        if (props.gateEnabled === false) return '';
        return (
          own || forms.find((f) => f.id.includes('floor'))?.id || firstForm
        );
      case 'download-brochure':
        return own || popupForm(str(props.popupId));
      default:
        return '';
    }
  };

  const visit = (block: Block, nested: boolean) => {
    const { type, props } = block;
    use(formOfBlock(block, nested));

    // Buttons that open a popup. (Floor plans and brochures are above: the
    // form they choose replaces the popup's.)
    if (type === 'cta' && str(props.popupId)) {
      use(popupForm(str(props.popupId)));
    }
    if (
      type === 'project-banner' &&
      str(props.secondaryCta) &&
      (str(props.popupId) || !str(props.secondaryCtaUrl))
    ) {
      use(popupForm(str(props.popupId)));
    }

    if (type === 'columns') {
      for (const column of list(props.columns)) {
        for (const child of list(column.blocks)) visit(toBlock(child), true);
      }
    }
  };

  for (const block of blocks) {
    visit(block, false);
    eachText(block.props, (text) => {
      for (const ref of linkRefs(text)) use(ref || popupForm());
    });
  }
  return refs;
}

export type PageKind = 'project' | 'unit' | 'other';

/**
 * What a page was made for. A page can be linked to a unit only if it's a
 * standalone one (resolveBinding in OrgLandingPagesService).
 */
export function pageKind(content: unknown): PageKind {
  const root = obj(content);
  const config = obj(root.config);
  const binding = [
    config.propertyBinding,
    obj(root.site).propertyBinding,
    obj(config.site).propertyBinding,
  ].find(isObj);
  if (binding?.kind === 'project' && str(binding.projectId)) return 'project';
  if (binding?.kind === 'unit' && str(binding.unitId)) return 'unit';
  return 'other';
}
