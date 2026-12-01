"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleAlert, X } from "lucide-react";
import type { FormScope } from "@/lib/api";
import { setFlash, useFlash } from "@/lib/flash";
import { saveFormDef, type BackedForm } from "@/lib/openpage/forms-backend";
import styles from "./FormNotice.module.css";

const SUCCESS_MS = 5000;

const savedKey = (scope: FormScope) => `forms:${scope}:saved`;

function FormNotice({
  kind,
  title,
  message,
  onClose,
}: {
  kind: "success" | "error";
  title: string;
  message: string;
  onClose: () => void;
}) {
  return createPortal(
    <div
      className={kind === "error" ? `${styles.notice} ${styles.error}` : styles.notice}
      role={kind === "error" ? "alert" : "status"}
    >
      <span className={styles.icon}>{kind === "error" ? <CircleAlert size={20} /> : <CheckCircle2 size={20} />}</span>
      <div className={styles.text}>
        <strong className={styles.title}>{title}</strong>
        <p className={styles.message}>{message}</p>
      </div>
      <button type="button" className={styles.close} onClick={onClose} aria-label="Close message">
        <X size={16} />
      </button>
    </div>,
    document.body,
  );
}

/** On the forms list: says a form was saved, after its editor returns here. */
export function FormSavedNotice({ scope }: { scope: FormScope }) {
  const [message, setMessage] = useState<string | null>(null);
  useFlash(savedKey(scope), (flash) => setMessage(flash.message));

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), SUCCESS_MS);
    return () => clearTimeout(timer);
  }, [message]);

  if (!message) return null;
  return (
    <FormNotice
      kind="success"
      title="Form saved successfully"
      message={message}
      onClose={() => setMessage(null)}
    />
  );
}

/**
 * For a form's editor: saves, then goes back to the forms list, which shows
 * FormSavedNotice. If saving fails, it stays in the editor and `notice` says
 * why, until it's closed or the form is saved again.
 */
export function useSaveForm(scope: FormScope, listHref: string) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Whoever leaves the editor during a save isn't pulled back to the list.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const save = async (id: string, form: BackedForm) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveFormDef(scope, id, form);
      if (!open.current) return;
      setFlash(savedKey(scope), { message: `Your changes to “${saved.name}” are saved.` });
      // Still "saving" until the list opens, so it can't be clicked twice.
      router.push(listHref);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
      setSaving(false);
    }
  };

  const notice = error ? (
    <FormNotice kind="error" title="Form not saved" message={error} onClose={() => setError(null)} />
  ) : null;

  return { save, saving, notice };
}
