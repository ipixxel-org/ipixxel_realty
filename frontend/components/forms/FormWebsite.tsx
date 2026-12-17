"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, FolderKanban, Globe } from "lucide-react";
import { listFormWebsites, type FormScope } from "@/lib/api";
import type { FormWebsite } from "@/lib/types";

export type FormWebsites = Record<string, FormWebsite[]>;

/**
 * Each form's external website, by form row id. Null until loaded (or if it
 * couldn't be loaded), so a form is never wrongly shown as having none.
 */
export function useFormWebsites(scope: FormScope, enabled = true) {
  const [websites, setWebsites] = useState<FormWebsites | null>(null);

  const reload = useCallback(() => {
    if (!enabled) return;
    listFormWebsites(scope)
      .then((list) => {
        const byForm: FormWebsites = {};
        for (const w of list) (byForm[w.formId] ??= []).push(w);
        setWebsites(byForm);
      })
      .catch(() => setWebsites(null));
  }, [scope, enabled]);

  useEffect(reload, [reload]);

  return { websites, reload };
}

/** The website line on a form's card and table row. */
export function FormWebsiteLabel({ websites, formId }: { websites: FormWebsites | null; formId: string }) {
  if (!websites) return null;
  const list = websites[formId] ?? [];
  const line = { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12.5 } as const;

  if (list.length === 0) {
    return (
      <div style={{ ...line, color: "var(--muted)" }}>
        <Globe size={13} /> No external page
      </div>
    );
  }
  return (
    <>
      {list.map((w) => (
        <div key={w.domain} style={{ ...line, gap: 8 }}>
          <Globe size={13} style={{ color: "var(--muted)" }} />
          <strong style={{ color: "var(--ink)", overflowWrap: "anywhere" }}>{w.domain}</strong>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontWeight: 600,
              color: w.verified ? "#059669" : "#b45309",
            }}
          >
            {w.verified ? <CheckCircle2 size={12} /> : <Clock size={12} />}
            {w.verified ? "Verified" : "Not verified"}
          </span>
          {w.projectName && (
            <span
              title="Project name shown in Lead Center"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "1px 8px",
                borderRadius: 999,
                background: "#eef2ff",
                border: "1px solid #c7d2fe",
                color: "#4338ca",
                fontSize: 11.5,
                fontWeight: 600,
                overflowWrap: "anywhere",
              }}
            >
              <FolderKanban size={11} />
              {w.projectName}
            </span>
          )}
        </div>
      ))}
    </>
  );
}
