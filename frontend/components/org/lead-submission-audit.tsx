"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import {
  getCrmLeadSubmissionHistory,
  type LeadFieldChange,
  type LeadSubmissionEntry,
} from "@/lib/api";

// Lead detail "Audit" panel: each time a known contact (same phone/email)
// resubmits a public form, the existing lead is updated and the backend logs
// which captured fields changed. Read-only.

const PAGE_SIZE = 10;

const FIELD_LABEL: Record<string, string> = {
  fullName: "Name",
  name: "Name",
  phone: "Phone",
  email: "Email",
  interestedIn: "Interested in",
  configuration: "Configuration",
  budget: "Budget",
  city: "City",
  location: "Location",
  message: "Message",
  comments: "Comments",
  whatsapp: "WhatsApp",
};

/** "preferredFloor" / "preferred_floor" → "Preferred floor". */
export function leadFieldLabel(field: string): string {
  if (FIELD_LABEL[field]) return FIELD_LABEL[field];
  const words = field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : field;
}

// Standard fields the backend fills from the form's own field when a lead is
// saved (e.g. a form field labelled "Choose" is also stored as interestedIn).
// Both keys then change together, so the same change would be listed twice.
const STANDARD_FIELDS = new Set(["fullName", "phone", "email", "interestedIn"]);

/**
 * Drops a form's own field when it changed exactly like a standard field in
 * the same entry ("Choose: 30×40 → 30×50" next to "Interested in: 30×40 →
 * 30×50" shows only "Interested in"). Display only — stored history is kept.
 */
export function dedupeLeadChanges(changes: LeadFieldChange[]): LeadFieldChange[] {
  const standard = changes.filter((c) => STANDARD_FIELDS.has(c.field));
  if (standard.length === 0) return changes;
  return changes.filter(
    (c) =>
      STANDARD_FIELDS.has(c.field) ||
      !standard.some((s) => s.from === c.from && s.to === c.to),
  );
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ChangeLine({ c }: { c: LeadFieldChange }) {
  return (
    <div style={{ wordBreak: "break-word" }}>
      <b>{leadFieldLabel(c.field)}:</b>{" "}
      <span style={{ color: "#94a3b8" }}>{c.from ?? "Not set"}</span>
      {" → "}
      <span style={{ fontWeight: 600, color: "#0f172a" }}>{c.to ?? "Not set"}</span>
    </div>
  );
}

function EntryChanges({ e }: { e: LeadSubmissionEntry }) {
  if (e.kind === "created") {
    return (
      <span style={{ color: "#64748b" }}>
        First submission — lead created{e.formName ? ` (${e.formName})` : ""}
      </span>
    );
  }
  if (e.changes.length === 0) {
    return (
      <span style={{ color: "#64748b" }}>
        Submitted again with no changes{e.formName ? ` (${e.formName})` : ""}
      </span>
    );
  }
  return (
    <>
      {dedupeLeadChanges(e.changes).map((c, i) => (
        <ChangeLine key={`${c.field}-${i}`} c={c} />
      ))}
    </>
  );
}

export function LeadSubmissionAudit({
  leadId,
  reloadKey,
  onLoaded,
  bare = false,
}: {
  leadId: string;
  /** Render without its own card (e.g. inside the lead detail tabs card). */
  bare?: boolean;
  /** Change to refetch. */
  reloadKey?: unknown;
  /** Called once the log has loaded and been shown (e.g. to clear the badge). */
  onLoaded?: () => void;
}) {
  const [entries, setEntries] = useState<LeadSubmissionEntry[] | null>(null);
  const [updates, setUpdates] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // Latest callback without refetching when the parent passes a new function.
  const onLoadedRef = useRef(onLoaded);
  useEffect(() => {
    onLoadedRef.current = onLoaded;
  }, [onLoaded]);

  useEffect(() => {
    let cancelled = false;
    getCrmLeadSubmissionHistory(leadId)
      .then((res) => {
        if (cancelled) return;
        setEntries(res?.entries ?? []);
        setUpdates(res?.updates ?? 0);
        setError(null);
        setPage(1);
        onLoadedRef.current?.();
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load audit log.");
      });
    return () => {
      cancelled = true;
    };
  }, [leadId, reloadKey]);

  const total = entries?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const pageRows = useMemo(
    () => (entries ?? []).slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [entries, currentPage],
  );

  const pagerBtn = (disabled: boolean) => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "6px 14px",
    borderRadius: 8,
    border: "1px solid #cbd5e1",
    background: disabled ? "#f1f5f9" : "#fff",
    color: disabled ? "#94a3b8" : "#334155",
    fontSize: 12.5,
    fontWeight: 600,
    cursor: disabled ? "not-allowed" : "pointer",
  });

  const cell = { fontSize: 13, verticalAlign: "top" as const, padding: "14px 18px", borderTop: "1px solid #eef2f7" };
  const head = {
    textAlign: "left" as const,
    fontSize: 11.5,
    fontWeight: 700,
    letterSpacing: "0.06em",
    color: "#64748b",
    padding: "12px 18px",
    background: "#f8fafc",
  };

  return (
    <div
      className={bare ? undefined : "ld-card"}
      style={bare ? undefined : { padding: 20, marginBottom: 22 }}
      data-testid="lead-audit-panel"
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, fontWeight: 700, fontSize: 15, color: "#0f172a" }}>
        <Icon name="clock" size={16} /> Audit logs
      </div>
      <p style={{ margin: "0 0 14px", fontSize: 12.5, color: "#64748b" }}>
        Every time this contact submitted a form again with the same phone or email, and what they changed.
        {entries ? ` Updated ${updates} ${updates === 1 ? "time" : "times"}.` : ""}
      </p>

      {error ? (
        <div style={{ fontSize: 13, color: "#64748b" }}>{error}</div>
      ) : entries === null ? (
        <div style={{ fontSize: 13, color: "#64748b" }}>Loading…</div>
      ) : (
        <>
          <div style={{ overflowX: "auto", border: "1px solid #eef2f7", borderRadius: 12 }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={{ ...head, width: 200 }}>WHEN</th>
                  <th style={head}>CHANGES</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((e) => (
                  <tr key={e.id}>
                    <td style={{ ...cell, whiteSpace: "nowrap", color: "#0f172a" }}>{formatDateTime(e.at)}</td>
                    <td style={cell}>
                      <div style={{ display: "grid", gap: 6 }}>
                        <EntryChanges e={e} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 ? (
            <div
              style={{
                marginTop: 12,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              <div style={{ fontSize: 12.5, color: "#64748b", fontWeight: 600 }}>
                Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, total)} of {total}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage(currentPage - 1)}
                  style={pagerBtn(currentPage <= 1)}
                >
                  <Icon name="chevron-left" size={14} /> Previous
                </button>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a", padding: "0 8px" }}>
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage(currentPage + 1)}
                  style={pagerBtn(currentPage >= totalPages)}
                >
                  Next <Icon name="chevron-right" size={14} />
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
