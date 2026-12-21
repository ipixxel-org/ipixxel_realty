"use client";

import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { Check, CheckCircle2, Clock, Copy, Download, FolderKanban, Globe, RefreshCw, Trash2 } from "lucide-react";
import {
  ApiError,
  addEmbedDomain,
  deleteEmbedDomain,
  getEmbedDomainFile,
  listEmbedDomains,
  updateEmbedDomain,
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
 * Forms → Embed, for organisations and the Super Admin. A form has one
 * external website. Until it's verified, it can be deleted to add another;
 * after that it's final, and its code appears. The server enforces all of
 * this too.
 */
export function EmbedCodePanel({
  scope,
  form,
  canEdit,
  onChange,
}: {
  scope: FormScope;
  form: BackedForm;
  canEdit: boolean;
  /** A website was added, verified or deleted. */
  onChange?: () => void;
}) {
  const formId = form.backendId;
  const [domains, setDomains] = useState<FormEmbedDomain[] | null>(null);
  const [input, setInput] = useState("");
  /** Project name shown in Lead Center for external page leads ("Project Name (External)"). */
  const [projectName, setProjectName] = useState("");
  /** Reuse a website already verified for another form (no new file). */
  const [useVerified, setUseVerified] = useState(false);
  /** What's running: "add", or "<action>:<domain id>". */
  const [busy, setBusy] = useState<string | null>(null);
  /** The last error, shown next to what caused it ("form" = the panel). */
  const [error, setError] = useState<{ at: string; text: string } | null>(null);
  /** Transient message shown after a successful save. */
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const list = await listEmbedDomains(scope, formId);
      setDomains(list);
      setProjectName(list[0]?.projectName || "");
    } catch (e) {
      setError({ at: "form", text: errorText(e) });
    }
  }, [scope, formId]);

  useEffect(() => {
    let cancelled = false;
    listEmbedDomains(scope, formId)
      .then((list) => {
        if (!cancelled) {
          setDomains(list);
          setProjectName(list[0]?.projectName || "");
        }
      })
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
      // Changed in another tab or by someone else: show how it is now.
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) {
        try {
          setDomains(await listEmbedDomains(scope, formId));
          onChange?.();
        } catch {
          /* the error above is still shown */
        }
      }
    } finally {
      setBusy(null);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const domain = input.trim();
    const name = projectName.trim();
    if (!domain || !name) return;
    void run("add", useVerified ? "reuse" : "form", async () => {
      const created = await addEmbedDomain(scope, formId, domain, useVerified, name);
      setDomains((list) => [...(list ?? []), created]);
      setInput("");
      // Keep the saved name in the edit box below, so it can be changed later.
      setProjectName(created.projectName || name);
      onChange?.();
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
      onChange?.();
    });

  const remove = (d: FormEmbedDomain) =>
    run(`delete:${d.id}`, d.id, async () => {
      await deleteEmbedDomain(scope, formId, d.id);
      setDomains((list) => (list ?? []).filter((x) => x.id !== d.id));
      setProjectName("");
      onChange?.();
    });

  const updateProjectName = (d: FormEmbedDomain) =>
    run(`project:${d.id}`, d.id, async () => {
      const updated = await updateEmbedDomain(scope, formId, d.id, projectName);
      setDomains((list) => (list ?? []).map((x) => (x.id === updated.id ? updated : x)));
      setProjectName(updated.projectName || "");
      setMessage("Saved");
      setTimeout(() => setMessage(null), 2500);
      onChange?.();
    });

  // An error about a website that's no longer listed goes to the panel.
  const errorAt =
    error && (error.at === "reuse" || (domains ?? []).some((d) => d.id === error.at)) ? error.at : "form";
  const alert = (at: string) =>
    error && errorAt === at ? (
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
          Each form works on one external website, on any of its pages. Verify that you own the website to get the
          code. The website must use HTTPS. To use another website, use another form.
        </p>

        {canEdit && domains?.length === 0 ? (
          <form onSubmit={add} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {/* Step 1: the project name (required), then the website to verify. */}
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label htmlFor="embed-project-name" style={{ fontSize: 12.5, color: "var(--muted)", margin: 0 }}>
                Project name for Lead Center <span style={{ color: "#dc2626" }}>*</span>
              </label>
              <input
                id="embed-project-name"
                className="inp"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g. Saritha Serena"
                aria-label="Project name"
                aria-required="true"
                required
                maxLength={200}
              />
              <span style={{ ...muted, fontSize: 12 }}>
                Leads from this website show as “{projectName.trim() || "Project name"} (External)”. You can
                change it later.
              </span>
            </div>
            <div style={row}>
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
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!input.trim() || !projectName.trim() || busy !== null}
                title={!projectName.trim() ? "Enter the project name first" : undefined}
              >
                {busy === "add"
                  ? useVerified
                    ? "Checking…"
                    : "Adding…"
                  : useVerified
                    ? "Use verified website"
                    : "Add website"}
              </button>
            </div>
            <label style={{ ...row, gap: 8, fontSize: 13, cursor: "pointer", alignItems: "flex-start" }}>
              <input
                type="checkbox"
                checked={useVerified}
                onChange={(e) => {
                  setUseVerified(e.target.checked);
                  if (error?.at === "reuse") setError(null);
                }}
                style={{ marginTop: 3, accentColor: "#059669" }}
              />
              <span>
                This website is already verified for another of my forms
                <span style={{ ...muted, display: "block", fontSize: 12.5 }}>
                  We&apos;ll check it, and if it&apos;s verified, this form gets the code straight away, with no file
                  to upload.
                </span>
              </span>
            </label>
            {alert("reuse")}
          </form>
        ) : null}
        {alert("form")}

        {domains === null ? (
          error?.at === "form" ? (
            <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => void load()}>
              Try again
            </button>
          ) : (
            <p style={muted}>Loading website…</p>
          )
        ) : domains.length === 0 && !canEdit ? (
          <p style={muted}>No website added yet. Ask someone who can edit forms to add one.</p>
        ) : null}

        {(domains ?? []).map((d) => (
          <div key={d.id} style={card} data-testid={`embed-domain-${d.domain}`}>
            <div style={{ ...row, justifyContent: "space-between" }}>
              <span style={{ ...row, fontWeight: 700 }}>
                <Globe size={15} /> {d.domain}
                {d.projectName ? (
                  <span
                    title="Project name shown in Lead Center"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "1px 9px",
                      borderRadius: 999,
                      background: "#eef2ff",
                      border: "1px solid #c7d2fe",
                      color: "#4338ca",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    <FolderKanban size={12} />
                    {d.projectName}
                  </span>
                ) : null}
              </span>
              <span style={{ ...row, gap: 5, fontSize: 13, color: d.verified ? "#059669" : "#b45309" }}>
                {d.verified ? <CheckCircle2 size={14} /> : <Clock size={14} />}
                {d.verified ? "Verified" : "Not verified"}
              </span>
            </div>

            {d.verified ? (
              <p style={muted}>
                Works on: <strong>{d.verifiedHosts.join(", ")}</strong>
              </p>
            ) : (
              <ol style={{ ...muted, paddingLeft: 20, listStyle: "decimal" }}>
                <li>
                  Download <code>{d.fileName}</code>. It&apos;s only for this form. Don&apos;t rename or change it.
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
                  shows the file&apos;s text. If your website also opens with www, check{" "}
                  <a href={`https://www.${d.domain}/${d.fileName}`} target="_blank" rel="noopener noreferrer">
                    the www address
                  </a>{" "}
                  too. The form works only where the file is found, and you can&apos;t add an address later.
                </li>
                <li>Click Verify. After that, you can&apos;t change or delete the website.</li>
              </ol>
            )}

            {!d.verified && canEdit ? (
              <p style={muted}>
                Wrong website? Delete it and add the right one. You&apos;ll need to download and upload a new file, even
                if you add the same website again.
              </p>
            ) : null}

            {!d.verified ? (
              <div style={row}>
                <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void download(d)}>
                  <Download size={13} /> Download file
                </button>
                {canEdit ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy !== null}
                      onClick={() => void verify(d)}
                    >
                      <RefreshCw size={13} /> {busy === `verify:${d.id}` ? "Checking…" : "Verify"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ color: "#dc2626" }}
                      disabled={busy !== null}
                      onClick={() => void remove(d)}
                    >
                      <Trash2 size={13} /> {busy === `delete:${d.id}` ? "Deleting…" : "Delete"}
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
            {alert(d.id)}
          </div>
        ))}

        {/* Project name for Lead Center — editable for any domain, verified or not */}
        {(domains ?? []).length > 0 && canEdit && (
          <div style={card}>
            <div style={{ ...row, justifyContent: "space-between" }}>
              <span style={{ ...row, fontWeight: 700 }}>Project name for Lead Center</span>
            </div>
            <div style={{ ...row, gap: 8, alignItems: "center", marginTop: 8 }}>
              <input
                className="inp"
                style={{ flex: 1, minWidth: 200 }}
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g. Saritha Serena"
                aria-label="Project name"
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={
                  busy !== null ||
                  !projectName.trim() ||
                  projectName.trim() === ((domains ?? [])[0]?.projectName ?? "").trim()
                }
                onClick={() => {
                  const d = (domains ?? [])[0];
                  if (d) void updateProjectName(d);
                }}
              >
                Save
              </button>
              {error && error.at === `project:${(domains ?? [])[0]?.id}` && (
                <div className="form-alert" role="alert">{error.text}</div>
              )}
              {message && (
                <div style={{ ...row, gap: 8, alignItems: "center", marginTop: 8 }}>
                  <span style={{ fontSize: 12.5, color: "#059669" }}>{message}</span>
                </div>
              )}
            </div>
            <p style={muted}>
              Shown in Lead Center as “<strong>{projectName.trim() || "Project name"}</strong> (External)” for
              every lead from this form’s external website, including earlier ones. A project name is required.
            </p>
          </div>
        )}

        {anyVerified ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p style={muted}>
              Use <strong>one</strong> of these on your verified website (WordPress, PHP, React or any other). In
              React, use the iframe code and change <code>style</code> and <code>referrerpolicy</code> to React&apos;s
              format.
            </p>
            <CopyField label="Iframe code" value={iframeSnippet(formId)} />
            <CopyField label="HTML code (script)" value={embedSnippet(formId)} />
          </div>
        ) : domains !== null && domains.length > 0 ? (
          <p style={muted}>The code appears here after you verify the website.</p>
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
