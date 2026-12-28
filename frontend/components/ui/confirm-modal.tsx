"use client";

import type { ReactNode } from "react";
import { Modal } from "./modal";
import { Icon } from "@/components/icons";

/**
 * App-wide replacement for `window.confirm()`. Native browser dialogs are
 * not used anywhere in this app — route every "are you sure?" through this.
 *
 * Self-styled with Tailwind so it renders correctly inside any area
 * (org console, admin console, builder) regardless of the local CSS.
 */
export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onConfirm,
  onClose,
  containerClassName,
}: {
  open: boolean;
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /** Pass e.g. "z-[60]" when opening this on top of an already-open Modal — both default to the same stacking context otherwise. */
  containerClassName?: string;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm" closeDisabled={busy} containerClassName={containerClassName}>
      <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
        {/* Icon */}
        <div
          style={{
            width: 40,
            height: 40,
            borderRadius: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            background: destructive ? "#fef2f2" : "#eef2ff",
            color: destructive ? "#e11d48" : "#0f1424",
          }}
        >
          <Icon name={destructive ? "alert" : "info"} size={20} />
        </div>

        {/* Message */}
        <div style={{ flex: 1, paddingTop: 2 }}>
          {message ? (
            <div
              style={{
                fontSize: 14,
                lineHeight: 1.6,
                color: "#475569",
              }}
            >
              {message}
            </div>
          ) : null}
        </div>
      </div>

      {/* Actions */}
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          gap: 10,
          marginTop: 24,
          paddingTop: 16,
          borderTop: "1px solid #f1f5f9",
        }}
      >
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="btn btn-ghost"
          style={{ cursor: busy ? "not-allowed" : "pointer", opacity: busy ? 0.5 : 1 }}
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={`btn ${destructive ? "btn-danger" : "btn-primary"}`}
          style={{ cursor: busy ? "not-allowed" : "pointer", opacity: busy ? 0.5 : 1 }}
        >
          {busy ? (
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span
                style={{
                  width: 14,
                  height: 14,
                  border: "2px solid rgba(255,255,255,0.3)",
                  borderTopColor: "#fff",
                  borderRadius: "50%",
                  animation: "confirmSpin 0.6s linear infinite",
                }}
              />
              Working…
            </span>
          ) : (
            confirmLabel
          )}
        </button>
      </div>

      <style>{`
        @keyframes confirmSpin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </Modal>
  );
}
