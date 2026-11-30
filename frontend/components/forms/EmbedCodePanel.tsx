"use client";

import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { Check, CheckCircle2, Clock, Copy, Download, Globe, RefreshCw, Trash2 } from "lucide-react";
import {
  addEmbedDomain,
  getEmbedDomainFile,
  listEmbedDomains,
  removeEmbedDomain,
  verifyEmbedDomain,
  type FormScope,
} from "@/lib/api";
import type { FormEmbedDomain } from "@/lib/types";
import type { BackedForm } from "@/lib/openpage/forms-backend";
import { embedSnippet, iframeSnippet } from "@/lib/openpage/forms-store";

const card: CSSProperties = {
  border: "1px solid var(--line-2)",
  borderRadius: 12,
  padding: 14,
  display: "flex",
  flexDirection: "column",
  gap: 12,
};
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const muted: CSSProperties = { color: "var(--muted)", fontSize: 13, margin: 0, lineHeight: 1.6 };
const codeBox: CSSProperties = {
  margin: 0,
  padding: 12,
  borderRadius: 10,
  background: "#0f172a",
  color: "#38bdf8",
  fontFamily: "var(--font-mono), monospace",
  fontSize: 12,
  lineHeight: 1.6,
  whiteSpace: "pre-wrap",
  wordBreak: "break-all",
  maxHeight: 160,
  overflowY: "auto",
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

function saveTextFile(fileName: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the code can still be selected by hand */
    }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <strong style={{ fontSize: 13 }}>{label}</strong>
        <button type="button" className="btn btn-sm" onClick={() => void copy()} aria-label={`Copy ${label}`}>
          {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre style={codeBox}>{value}</pre>
    </div>
  );
}

/**
 * Forms → Embed, for organisations and the Super Admin. External code appears
 * only once a website is verified; the server enforces it either way.
 */
export function EmbedCodePanel({ scope, form, canEdit }: { scope: FormScope; form: BackedForm; canEdit: boolean }) {
  const formId = form.backendId;
  const [domains, setDomains] = useState<FormEmbedDomain[] | null>(null);
  const [input, setInput] = useState("");
  /** What's running: "add", or "<action>:<domain id>". */
  const [busy, setBusy] = useState<string | null>(null);
  /** The last error, shown next to what caused it ("form" = the panel). */
  const [error, setError] = useState<{ at: string; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDomains(await listEmbedDomains(scope, formId));
    } catch (e) {
      setError({ at: "form", text: errorText(e) });
    }
  }, [scope, formId]);

  useEffect(() => {
    let cancelled = false;
    listEmbedDomains(scope, formId)
      .then((list) => !cancelled && setDomains(list))
      .catch((e: unknown) => !cancelled && setError({ at: "form", text: errorText(e) }));
    return () => {
      cancelled = true;
    };
  }, [scope, formId]);

  const run = async (key: string, at: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError({ at, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const domain = input.trim();
    if (!domain) return;
    void run("add", "form", async () => {
      const created = await addEmbedDomain(scope, formId, domain);
      setDomains((list) => [...(list ?? []), created]);
      setInput("");
    });
  };

  const download = (d: FormEmbedDomain) =>
    run(`file:${d.id}`, d.id, async () => {
      const file = await getEmbedDomainFile(scope, formId, d.id);
      saveTextFile(file.fileName, file.content);
    });

  const verify = (d: FormEmbedDomain) =>
    run(`verify:${d.id}`, d.id, async () => {
      const updated = await verifyEmbedDomain(scope, formId, d.id);
      setDomains((list) => (list ?? []).map((x) => (x.id === updated.id ? updated : x)));
    });

  const remove = (d: FormEmbedDomain) =>
    run(`remove:${d.id}`, d.id, async () => {
      await removeEmbedDomain(scope, formId, d.id);
      setDomains((list) => (list ?? []).filter((x) => x.id !== d.id));
      setConfirmRemove(null);
    });

  const alert = (at: string) =>
    error?.at === at ? (
      <div className="form-alert" role="alert">
        {error.text}
      </div>
    ) : null;

  const anyVerified = (domains ?? []).some((d) => d.verified);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h3 style={{ fontSize: 15, margin: 0 }}>External website</h3>
        <p style={muted}>
          Verify that you own a website to get code for it. The form works on every page of that website, and on no
          other website. The website must use HTTPS.
        </p>

        {canEdit ? (
          <form onSubmit={add} style={row}>
            <input
              className="inp"
              style={{ flex: "1 1 220px" }}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="abc.com"
              aria-label="Website domain"
              autoCapitalize="none"
              spellCheck={false}
            />
            <button type="submit" className="btn btn-primary" disabled={!input.trim() || busy !== null}>
              {busy === "add" ? "Adding…" : "Add website"}
            </button>
          </form>
        ) : null}
        {alert("form")}

        {domains === null ? (
          error?.at === "form" ? (
            <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => void load()}>
              Try again
            </button>
          ) : (
            <p style={muted}>Loading websites…</p>
          )
        ) : domains.length === 0 ? (
          <p style={muted}>
            {canEdit ? "No websites added yet." : "No websites added yet. Ask someone who can edit forms to add one."}
          </p>
        ) : null}

        {(domains ?? []).map((d) => (
          <div key={d.id} style={card} data-testid={`embed-domain-${d.domain}`}>
            <div style={{ ...row, justifyContent: "space-between" }}>
              <span style={{ ...row, fontWeight: 700 }}>
                <Globe size={15} /> {d.domain}
              </span>
              <span style={{ ...row, gap: 5, fontSize: 13, color: d.verified ? "#059669" : "#b45309" }}>
                {d.verified ? <CheckCircle2 size={14} /> : <Clock size={14} />}
                {d.verified ? "Verified" : "Not verified"}
              </span>
            </div>

            {d.verified ? (
              <p style={muted}>
                Works on: <strong>{d.verifiedHosts.join(", ")}</strong>. Keep the file on your website. If it&apos;s
                also available on another version of the address (with or without www), check again to add that one.
              </p>
            ) : (
              <ol style={{ ...muted, paddingLeft: 18 }}>
                <li>
                  Download <code>{d.fileName}</code>. Don&apos;t rename or change it.
                </li>
                <li>
                  Upload it to your website&apos;s root folder (often <code>public_html</code>; in React or Next.js,
                  the <code>public</code> folder, then deploy).
                </li>
                <li>
                  Check that{" "}
                  <a href={`https://${d.domain}/${d.fileName}`} target="_blank" rel="noopener noreferrer">
                    https://{d.domain}/{d.fileName}
                  </a>{" "}
                  shows the file&apos;s text, then click Verify.
                </li>
              </ol>
            )}

            <div style={row}>
              <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void download(d)}>
                <Download size={13} /> Download file
              </button>
              {canEdit ? (
                <>
                  <button
                    type="button"
                    className={d.verified ? "btn btn-sm" : "btn btn-sm btn-primary"}
                    disabled={busy !== null}
                    onClick={() => void verify(d)}
                  >
                    <RefreshCw size={13} />{" "}
                    {busy === `verify:${d.id}` ? "Checking…" : d.verified ? "Check again" : "Verify"}
                  </button>
                  {confirmRemove === d.id ? null : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy !== null}
                      onClick={() => setConfirmRemove(d.id)}
                      aria-label={`Remove ${d.domain}`}
                    >
                      <Trash2 size={13} /> Remove
                    </button>
                  )}
                </>
              ) : null}
            </div>

            {confirmRemove === d.id ? (
              <div style={row} role="alertdialog" aria-label={`Remove ${d.domain}?`}>
                <span style={{ fontSize: 13 }}>
                  {d.verified ? `The form will stop working on ${d.domain} straight away.` : `Remove ${d.domain}?`}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ background: "#e11d48", borderColor: "#e11d48", color: "#fff" }}
                  disabled={busy !== null}
                  onClick={() => void remove(d)}
                >
                  {busy === `remove:${d.id}` ? "Removing…" : "Yes, remove"}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setConfirmRemove(null)}>
                  Keep
                </button>
              </div>
            ) : null}
            {alert(d.id)}
          </div>
        ))}

        {anyVerified ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p style={muted}>
              Use <strong>one</strong> of these on any verified website above (WordPress, PHP, React or any other). In
              React, use the iframe code and change <code>style</code> and <code>referrerpolicy</code> to React&apos;s
              format.
            </p>
            <CopyField label="Iframe code" value={iframeSnippet(formId)} />
            <CopyField label="HTML code (script)" value={embedSnippet(formId)} />
          </div>
        ) : domains !== null && domains.length > 0 ? (
          <p style={muted}>The code appears here after you verify a website.</p>
        ) : null}
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h3 style={{ fontSize: 15, margin: 0 }}>Your landing pages</h3>
        <p style={muted}>
          On landing pages made here, use these IDs (for example, in a <code>#popup:ID</code> button link). No
          verification is needed, but they don&apos;t work on external websites.
        </p>
        <CopyField label="Embed ID" value={form.embed?.id || form.id} />
        <CopyField label="Form ID" value={form.id} />
      </section>
    </div>
  );
}
