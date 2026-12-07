"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LeadTemperatureTier } from "@/lib/api";

/**
 * Lead Center "All Temperatures" filter. A custom dropdown (not a native
 * <select>) so options can show their uploaded logo — <option> is text only.
 * Same pill look as the other toolbar filters (.lc-select-pill).
 *
 * The menu is portalled to <body> and placed under the button: the toolbar
 * scrolls sideways and the card clips (overflow), which would cut it off.
 * It closes on page scroll or resize rather than drifting.
 */
export function LeadTemperatureFilter({
  options,
  value,
  onChange,
}: {
  options: LeadTemperatureTier[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.id === value) ?? null;

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (buttonRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onScroll = (e: Event) => {
      // Scrolling inside the menu itself is fine.
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const r = buttonRef.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ top: r.bottom + 6, left: r.left, width: r.width });
    setOpen(true);
  }

  function pick(id: string) {
    onChange(id);
    setOpen(false);
  }

  return (
    <div style={{ flexShrink: 0 }} data-testid="lead-temperature-filter">
      <button
        ref={buttonRef}
        type="button"
        className="lc-select-pill"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Filter by lead temperature"
        onClick={toggle}
        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        {selected ? <TierMark tier={selected} /> : null}
        <span>{selected ? selected.label : "All Temperatures"}</span>
      </button>

      {open && pos ? createPortal(
        <div
          ref={menuRef}
          role="listbox"
          aria-label="Lead temperature"
          style={{
            position: "fixed",
            top: pos.top,
            left: pos.left,
            minWidth: pos.width,
            maxHeight: 320,
            overflowY: "auto",
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 12,
            boxShadow: "0 10px 30px rgba(15, 23, 42, 0.12)",
            padding: 4,
            zIndex: 1000,
          }}
        >
          <FilterOption active={value === ""} onClick={() => pick("")}>
            <span>All Temperatures</span>
          </FilterOption>
          {options.map((t) => (
            <FilterOption key={t.id} active={value === t.id} onClick={() => pick(t.id)}>
              <TierMark tier={t} />
              <span>{t.label}</span>
            </FilterOption>
          ))}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

/** The option's logo, else its emoji, else nothing. */
function TierMark({ tier }: { tier: LeadTemperatureTier }) {
  if (tier.iconUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={tier.iconUrl}
        alt=""
        style={{ width: 18, height: 18, objectFit: "contain", borderRadius: 4, flexShrink: 0 }}
      />
    );
  }
  if (tier.icon) return <span style={{ width: 18, textAlign: "center", flexShrink: 0 }}>{tier.icon}</span>;
  return <span style={{ width: 18, flexShrink: 0 }} />;
}

function FilterOption({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        width: "100%",
        padding: "8px 12px",
        border: "none",
        borderRadius: 8,
        background: active ? "#eff6ff" : "transparent",
        color: active ? "#1d4ed8" : "#1e293b",
        fontSize: 13,
        fontWeight: active ? 600 : 500,
        textAlign: "left",
        whiteSpace: "nowrap",
        cursor: "pointer",
      }}
      onMouseEnter={(e) => {
        if (!active) e.currentTarget.style.background = "#f8fafc";
      }}
      onMouseLeave={(e) => {
        if (!active) e.currentTarget.style.background = "transparent";
      }}
    >
      {children}
    </button>
  );
}
