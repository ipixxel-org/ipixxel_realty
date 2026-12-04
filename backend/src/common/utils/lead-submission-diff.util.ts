/**
 * What a repeat public form submission changed on an existing lead's captured
 * `data`, for the lead's resubmission audit trail (LeadSubmission.changes).
 *
 * Only what the visitor filled in is compared. Tracking / plumbing keys (UTM,
 * click ids, referrer, embed tags, captcha tokens) differ on almost every
 * visit and are not "changes the person made", so they are skipped.
 */

export interface LeadFieldChange {
  field: string;
  from: string | null;
  to: string | null;
}

const IGNORED_KEYS = new Set(
  [
    'embedFormId',
    'captureChannel',
    'embedHost',
    'referrer',
    'landingPageUrl',
    'landing_page_url',
    'Landing Page URL',
    'landingPage',
    'landing_page',
    'pageUrl',
    'page_url',
    'fbclid',
    'gclid',
    'msclkid',
    'unitId',
    'project',
    'projectId',
    'projectName',
    'formId',
    'formName',
    'source',
    'platform',
    'hp',
    'turnstileToken',
    'captchaToken',
    'first_touch_source',
    'last_touch_source',
  ].map((k) => k.toLowerCase()),
);

function isIgnoredKey(key: string): boolean {
  const k = key.toLowerCase();
  // utm_source / utmSource / …, and internal "_"-prefixed keys.
  return IGNORED_KEYS.has(k) || k.startsWith('utm') || k.startsWith('_');
}

/** Comparable, displayable form of one captured value; empty → null. */
export function leadValueText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (Array.isArray(value)) {
    const parts = value
      .map((v) => leadValueText(v))
      .filter((v): v is string => Boolean(v));
    return parts.length ? parts.join(', ') : null;
  }
  if (typeof value === 'object') {
    const json = JSON.stringify(value);
    return json && json !== '{}' ? json : null;
  }
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text || null;
}

/**
 * Field-by-field changes from `before` to `after`. Fields keep the order they
 * appear in `after`, then any that were dropped. A field whose text is equal
 * (ignoring surrounding / repeated whitespace) is not a change.
 */
export function diffLeadData(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): LeadFieldChange[] {
  const prev = before ?? {};
  const next = after ?? {};
  const keys = [...Object.keys(next)];
  for (const key of Object.keys(prev)) {
    if (!(key in next)) keys.push(key);
  }

  const changes: LeadFieldChange[] = [];
  for (const field of keys) {
    if (isIgnoredKey(field)) continue;
    const from = leadValueText(prev[field]);
    const to = leadValueText(next[field]);
    if (from === to) continue;
    changes.push({ field, from, to });
  }
  return changes;
}
