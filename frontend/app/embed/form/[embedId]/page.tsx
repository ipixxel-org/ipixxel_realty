"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { SiteConfig } from "@/components/openpage/blocks/types";
import { SiteRenderer } from "@/components/openpage/renderer/SiteRenderer";
import type { SiteConfig as LegacySiteConfig } from "@/lib/openpage/types";
import type { FormDefinition } from "@/lib/openpage/forms-store";
import { findFormByEmbedId, loadFormLibrary } from "@/lib/openpage/forms-store";
import { formDefFromRecord } from "@/lib/openpage/forms-backend";
import { ApiError, openEmbedSession } from "@/lib/api";
import { EmbedTokenProvider, embedParent } from "@/lib/openpage/embed-session";
import { loadPages } from "@/lib/openpage/persist";
import { ensureConfig } from "@/lib/openpage/site-config";

/** Normalise a legacy per-page form into a full FormDefinition so the OpenPage
 *  lead-form block can resolve it by id. */
function withEmbedId(form: LegacySiteConfig["form"], embedId: string): FormDefinition {
  const now = new Date().toISOString();
  const raw = form as FormDefinition;
  return {
    ...raw,
    id: raw.id || embedId,
    pageId: raw.pageId || "",
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  };
}

export default function EmbedFormPage({ params }: { params: Promise<{ embedId: string }> }) {
  const [embedId, setEmbedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormDefinition | null>(null);
  const [problem, setProblem] = useState<"blocked" | "missing" | "error" | null>(null);
  /** In an iframe (on any website)? Null until known. */
  const [framed, setFramed] = useState<boolean | null>(null);

  useEffect(() => {
    void params.then((p) => {
      setFramed(window.parent !== window);
      setEmbedId(p.embedId);
    });
  }, [params]);

  useEffect(() => {
    if (!embedId) return;
    let cancelled = false;

    // The server decides whether this form may open here, and is the source
    // of truth for saved Form Builder forms.
    const parent = embedParent();
    void openEmbedSession(embedId, parent)
      .then(({ form: rec }) => {
        if (!cancelled) setForm(formDefFromRecord(rec));
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const status = e instanceof ApiError ? e.status : 0;
        // Saved copies in this browser are only for previewing an unsaved form
        // directly: never in an iframe, and never after the server refused.
        if (status !== 404 || parent.framed) {
          setProblem(status === 403 ? "blocked" : status === 404 ? "missing" : "error");
          return;
        }
        setProblem("missing");
        // Fall back to the local forms library (reusable forms), then page
        // configs (per-template form).
        const lib = loadFormLibrary();
        const fromLib = findFormByEmbedId(embedId, lib);
        if (fromLib) {
          setForm(fromLib);
          return;
        }
        const pages = loadPages();
        for (const pg of pages) {
          const cfg = ensureConfig(pg);
          const f = cfg.form;
          if (f.embed?.id === embedId || pg.slug === embedId) {
            setForm(withEmbedId(f, embedId));
            return;
          }
        }
        // Fallback: first page's form
        const fallback = pages[0] ? ensureConfig(pages[0]).form : null;
        setForm(fallback ? withEmbedId(fallback, embedId) : null);
      });

    return () => {
      cancelled = true;
    };
  }, [embedId]);

  useEffect(() => {
    if (!embedId || typeof window === "undefined") return;
    const sendHeight = () => {
      const height = document.documentElement.scrollHeight || document.body.scrollHeight;
      window.parent?.postMessage(
        { prestateEmbedId: embedId, height, type: "embed-resize" },
        "*",
      );
    };
    sendHeight();
    const ro = new ResizeObserver(sendHeight);
    if (document.body) ro.observe(document.body);
    return () => ro.disconnect();
  }, [embedId, form]);

  // A new token for every submission, so slow visitors aren't blocked. It
  // also repeats the server's check.
  const getEmbedToken = useCallback(async () => {
    if (!embedId) throw new Error("This form is still loading. Please try again.");
    return (await openEmbedSession(embedId, embedParent())).token;
  }, [embedId]);

  const site = useMemo<SiteConfig | null>(() => {
    if (!form) return null;
    return {
      engine: "openpage",
      name: form.name || "Enquiry",
      pages: [
        {
          id: "page-embed",
          name: form.name || "Enquiry",
          path: "/",
          blocks: [
            {
              id: "embed_lead_form",
              type: "lead-form",
              variant: "card",
              props: {
                formId: form.id,
                title: form.name || "Enquiry",
                subtitle: form.description || "",
              },
            },
          ],
        },
      ],
      blocks: [],
      forms: [form],
    };
  }, [form]);

  // In an iframe, only the form itself ever shows: while loading, and when
  // the server refuses (e.g. a website that isn't verified), the frame stays
  // blank. Any website may frame this page; the server decides what opens.
  if (framed !== false && (!form || !site)) return <div style={{ background: "#fff" }} />;
  if (!embedId)
    return <div style={{ padding: 40, fontFamily: "Inter, sans-serif", color: "#64748b" }}>Loading embed…</div>;
  if (!form && problem !== "missing")
    return (
      <div style={{ padding: 40, fontFamily: "Inter, sans-serif", color: "#64748b" }}>
        {problem === "blocked"
          ? "This form is not available on this page."
          : problem === "error"
            ? "This form couldn't be loaded. Please reload the page."
            : "Loading form…"}
      </div>
    );
  if (!form || !site)
    return (
      <div style={{ padding: 40, fontFamily: "Inter, sans-serif", color: "#64748b" }}>
        Form not found for “{embedId}”. Save the form in the builder to generate its latest version — the embed always
        loads the current config.
      </div>
    );

  // Render just the lead-form as a standalone page — no header/footer chrome.
  // SiteRenderer with a single lead-form block keeps all the validation / PDF /
  // thank-you logic consolidated in the OpenPage lead-form block (and its
  // DynamicLeadForm), so embeds match the editor exactly.
  return (
    <div style={{ minHeight: "auto", background: "#fff", padding: 0 }}>
      <style>{`body{margin:0;padding:0}`}</style>
      <EmbedTokenProvider value={getEmbedToken}>
        <SiteRenderer site={site} live pageId={`embed_${embedId}`} projectName={form.name} />
      </EmbedTokenProvider>
      <div
        style={{
          textAlign: "center",
          padding: "10px 12px",
          fontSize: 11,
          color: "#94a3b8",
          fontFamily: "Inter, sans-serif",
          borderTop: "1px solid #f1f5f9",
        }}
      >
        Powered by OpenPage · Form <code>{embedId}</code> · always shows the latest saved version
      </div>
    </div>
  );
}