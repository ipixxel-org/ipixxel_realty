"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { Building2, ChevronRight, FileText, Home, type LucideIcon } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { listFormPages } from "@/lib/api";
import type { FormPage, LandingPageStatus } from "@/lib/types";

export type FormPages = Record<string, FormPage[]>;

const KINDS: { kind: FormPage["kind"]; label: string; icon: LucideIcon }[] = [
  { kind: "project", label: "project landing page", icon: Building2 },
  { kind: "unit", label: "standalone unit landing page", icon: Home },
  // Pages that aren't linked to a project or a standalone unit.
  { kind: "other", label: "other landing page", icon: FileText },
];

const STATUS_LABEL: Record<LandingPageStatus, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  approved: "Approved",
  rejected: "Rejected",
  published: "Published",
  unpublished: "Unpublished",
};

const line: CSSProperties = { display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 };

const countLabel = (count: number, label: string) => `${count} ${label}${count === 1 ? "" : "s"}`;

/**
 * The organisation's own landing pages that use each form, by form row id.
 * Null until loaded (or if it couldn't be loaded), so a form is never wrongly
 * shown as unused.
 */
export function useFormPages(enabled: boolean): FormPages | null {
  const [pages, setPages] = useState<FormPages | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listFormPages()
      .then((list) => !cancelled && setPages(Object.fromEntries(list.map((f) => [f.formId, f.pages]))))
      .catch(() => !cancelled && setPages(null));
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return pages;
}

/** On a form's card and table row: its landing pages by type; click for their names. */
export function FormPagesLabel({
  pages,
  formId,
  formName,
}: {
  pages: FormPages | null;
  formId: string;
  formName: string;
}) {
  const [open, setOpen] = useState<FormPage["kind"] | null>(null);

  if (!pages) return null;
  const all = pages[formId] ?? [];
  if (all.length === 0) {
    return (
      <div style={{ ...line, color: "var(--muted)" }}>
        <FileText size={13} /> No landing pages
      </div>
    );
  }

  const groups = KINDS.map((k) => ({ ...k, pages: all.filter((p) => p.kind === k.kind) })).filter(
    (g) => g.pages.length > 0,
  );
  const shown = groups.find((g) => g.kind === open);

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
        {groups.map(({ kind, label, icon: Icon, pages: list }) => (
          <button
            key={kind}
            type="button"
            aria-haspopup="dialog"
            onClick={() => setOpen(kind)}
            style={{
              ...line,
              padding: 0,
              border: 0,
              background: "none",
              color: "var(--ink)",
              font: "inherit",
              fontSize: 12.5,
              fontWeight: 600,
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <Icon size={13} style={{ color: "var(--muted)", flexShrink: 0 }} />
            <span style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>{countLabel(list.length, label)}</span>
            <ChevronRight size={13} style={{ color: "var(--muted)", flexShrink: 0 }} />
          </button>
        ))}
      </div>

      <Modal
        open={Boolean(shown)}
        onClose={() => setOpen(null)}
        title={shown ? countLabel(shown.pages.length, shown.label) : ""}
        description={`Using “${formName}”`}
        size="sm"
      >
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          {shown?.pages.map((page) => (
            <li
              key={page.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "10px 12px",
                border: "1px solid var(--line-2)",
                borderRadius: 10,
              }}
            >
              <strong style={{ fontSize: 13.5, overflowWrap: "anywhere", minWidth: 0 }}>{page.name}</strong>
              <span
                style={{
                  flexShrink: 0,
                  fontSize: 12,
                  fontWeight: 600,
                  color: page.status === "published" ? "#059669" : "var(--muted)",
                }}
              >
                {STATUS_LABEL[page.status]}
              </span>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
