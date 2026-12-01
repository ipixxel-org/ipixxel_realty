import { Injectable } from '@nestjs/common';
import type { LandingPageStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { formRefsInContent, pageKind, type PageKind } from './form-usage.util';

// Pages are read in batches, since each one's content can be large.
const BATCH = 50;

const PAGE_SELECT = {
  id: true,
  name: true,
  status: true,
  parentId: true,
  content: true,
  publishedContent: true,
} satisfies Prisma.LandingPageSelect;

export interface FormPage {
  id: string;
  name: string;
  status: LandingPageStatus;
  kind: PageKind;
}

/** Where an organisation's forms are used on its own landing pages. */
@Injectable()
export class FormUsageService {
  constructor(private readonly prisma: PrismaService) {}

  /** Read only. Forms that aren't used on any page are left out. */
  async listPages(
    orgId: string,
  ): Promise<{ formId: string; pages: FormPage[] }[]> {
    const formIdOf = await this.formLookup(orgId);

    const pages = new Map<string, FormPage>();
    const used: { pageId: string; parentId: string | null; formId: string }[] =
      [];
    let after: string | undefined;
    for (;;) {
      const batch = await this.prisma.landingPage.findMany({
        where: { orgId, ...(after ? { id: { gt: after } } : {}) },
        select: PAGE_SELECT,
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      for (const page of batch) {
        const { id, name, status, parentId, content } = page;
        pages.set(id, { id, name, status, kind: pageKind(content) });

        const refs = formRefsInContent(content);
        // Visitors still see the published version until the next Publish.
        if (status === 'published' && page.publishedContent) {
          formRefsInContent(page.publishedContent).forEach((r) => refs.add(r));
        }
        for (const ref of refs) {
          const formId = formIdOf(ref);
          if (formId) used.push({ pageId: id, parentId, formId });
        }
      }
      if (batch.length < BATCH) break;
      after = batch[batch.length - 1].id;
    }

    const byForm = new Map<string, Map<string, FormPage>>();
    for (const { pageId, parentId, formId } of used) {
      // A thank-you page counts as part of its landing page.
      const page = (parentId && pages.get(parentId)) || pages.get(pageId);
      if (!page) continue;
      const formPages = byForm.get(formId) ?? new Map<string, FormPage>();
      byForm.set(formId, formPages.set(page.id, page));
    }
    return [...byForm].map(([formId, formPages]) => ({
      formId,
      pages: [...formPages.values()].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    }));
  }

  /**
   * Finds the organisation's form for an id used on a page. If two forms have
   * the same id in their content, it's the older one, as in the builder
   * (formDefsFromRecords), which uses the newer one by its row id.
   */
  private async formLookup(orgId: string) {
    const forms = await this.prisma.leadForm.findMany({
      where: { orgId },
      select: { id: true, content: true },
      orderBy: { createdAt: 'asc' },
    });
    const rowIds = new Set<string>();
    const contentIds = new Map<string, string>();
    const embedIds = new Map<string, string>();
    for (const { id, content } of forms) {
      const def = content as { id?: unknown; embed?: { id?: unknown } } | null;
      rowIds.add(id);
      for (const [ids, value] of [
        [contentIds, def?.id],
        [embedIds, def?.embed?.id],
      ] as const) {
        if (typeof value === 'string' && value && !ids.has(value)) {
          ids.set(value, id);
        }
      }
    }
    return (ref: string) =>
      rowIds.has(ref) ? ref : (contentIds.get(ref) ?? embedIds.get(ref));
  }
}
