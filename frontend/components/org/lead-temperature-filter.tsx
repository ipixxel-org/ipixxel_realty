"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LeadTemperatureTier } from "@/lib/api";
import { NEW_LEAD_TYPE_LABEL, tierColors } from "@/lib/lead-temperature-rules";

/** Filter value for leads with no lead type picked yet (backend: '__new'). */
export const NEW_LEAD_TYPE_FILTER = "__new";

type MenuPos = { top: number; left: number; width: number };

/**
 * A menu portalled to <body> and placed under its button: the Lead Center
 * toolbar/table scroll sideways and the card clips (overflow), which would cut
 * an in-place menu off. It closes on outside click, Escape, page scroll or
 * resize rather than drifting.
 */
function usePortalMenu() {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<MenuPos | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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
    // Keep the menu on screen near the right edge.
    const left = Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 180) - 8));
    setPos({ top: r.bottom + 6, left, width: r.width });
    setOpen(true);
  }

  return { open, setOpen, pos, buttonRef, menuRef, toggle };
}

function Menu({
  menuRef,
  pos,
  label,
  children,
}: {
  menuRef: React.RefObject<HTMLDivElement | null>;
  pos: MenuPos;
  label: string;
  children: React.ReactNode;
}) {
  return createPortal(
    <div
      ref={menuRef}
      role="listbox"
      aria-label={label}
      style={{
        position: "fixed",
        top: pos.top,
        left: pos.left,
        minWidth: Math.max(pos.width, 160),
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
      {children}
    </div>,
    document.body,
  );
}

/**
 * Lead Center "All Lead Type" filter. A custom dropdown (not a native
 * <select>) so options can show their uploaded icon — <option> is text only.
 * Same pill look as the other toolbar filters (.lc-select-pill).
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
  const { open, setOpen, pos, buttonRef, menuRef, toggle } = usePortalMenu();
  const selected = options.find((o) => o.id === value) ?? null;
  const isNew = value === NEW_LEAD_TYPE_FILTER;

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
        aria-label="Filter by lead type"
        onClick={toggle}
        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        {selected ? <TierMark tier={selected} /> : null}
        <span>{selected ? selected.label : isNew ? NEW_LEAD_TYPE_LABEL : "All Lead Type"}</span>
      </button>

      {open && pos ? (
        <Menu menuRef={menuRef} pos={pos} label="Lead type">
          <MenuOption active={value === ""} onClick={() => pick("")}>
            <span>All Lead Type</span>
          </MenuOption>
          <MenuOption active={isNew} onClick={() => pick(NEW_LEAD_TYPE_FILTER)}>
            <span style={{ width: 18, flexShrink: 0 }} />
            <span>{NEW_LEAD_TYPE_LABEL}</span>
          </MenuOption>
          {options.map((t) => (
            <MenuOption key={t.id} active={value === t.id} onClick={() => pick(t.id)}>
              <TierMark tier={t} />
              <span>{t.label}</span>
            </MenuOption>
          ))}
        </Menu>
      ) : null}
    </div>
  );
}

/**
 * The lead type a telecaller picks after calling the client: "New" (nothing
 * picked yet) first, then the org's options (Settings > Lead configuration).
 * Read-only (a plain pill) when there is no onChange.
 *
 * variant "pill" (tables, lead header) is tinted by the type; "field" (forms)
 * is a full-width control with the page's .inp look. Both show uploaded icons,
 * which a native <select> cannot.
 */
export function LeadTypeSelect({
  options,
  value,
  onChange,
  disabled,
  size = "md",
  variant = "pill",
  id,
  width,
}: {
  options: LeadTemperatureTier[];
  value: string | null | undefined;
  onChange?: (id: string | null) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  variant?: "pill" | "field";
  id?: string;
  /** Fixed pill width (px), so every row lines up; long labels get "…". */
  width?: number;
}) {
  const { open, setOpen, pos, buttonRef, menuRef, toggle } = usePortalMenu();
  const current = value || null;
  const selected = current ? options.find((o) => o.id === current) ?? null : null;
  // A type that was removed from Settings still shows what the lead holds.
  const label = selected
    ? selected.label
    : current
      ? current.charAt(0).toUpperCase() + current.slice(1)
      : NEW_LEAD_TYPE_LABEL;
  const colors = current
    ? tierColors(current)
    : { bg: "#ffffff", color: "#475569", border: "#cbd5e1" };
  const readOnly = !onChange;
  const sm = size === "sm";
  const field = variant === "field";

  function pick(id: string | null) {
    setOpen(false);
    if (id !== current) onChange?.(id);
  }

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className={field ? "inp" : undefined}
        aria-haspopup={readOnly ? undefined : "listbox"}
        aria-expanded={readOnly ? undefined : open}
        aria-label={`Lead type: ${label}`}
        title={label}
        data-testid="lead-type-select"
        disabled={disabled || readOnly}
        onClick={toggle}
        style={field ? {
          display: "flex",
          alignItems: "center",
          gap: 8,
          width: "100%",
          textAlign: "left",
          color: "#0f172a",
          cursor: readOnly ? "default" : disabled ? "wait" : "pointer",
        } : {
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          height: sm ? 32 : 34,
          ...(width ? { width, justifyContent: "space-between" } : { maxWidth: 200 }),
          padding: readOnly ? "0 12px" : "0 10px 0 12px",
          borderRadius: 999,
          border: `1px solid ${colors.border}`,
          background: colors.bg,
          color: colors.color,
          fontSize: 12.5,
          fontWeight: 600,
          whiteSpace: "nowrap",
          cursor: readOnly ? "default" : disabled ? "wait" : "pointer",
          opacity: disabled && !readOnly ? 0.7 : 1,
        }}
      >
        {selected ? <TierMark tier={selected} size={16} /> : null}
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            flex: field || width ? 1 : undefined,
            minWidth: 0,
            textAlign: "left",
          }}
        >
          {label}
        </span>
        {readOnly ? null : (
          <svg
            width={field ? 10 : 8}
            height={field ? 6 : 5}
            viewBox="0 0 8 5"
            fill="none"
            aria-hidden
            style={{ flexShrink: 0, marginLeft: 2, color: field ? "#475569" : undefined }}
          >
            <path d="M1 1L4 4L7 1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      {open && pos && !readOnly ? (
        <Menu menuRef={menuRef} pos={pos} label="Lead type">
          <MenuOption active={current == null} onClick={() => pick(null)}>
            <span style={{ width: 18, flexShrink: 0 }} />
            <span>{NEW_LEAD_TYPE_LABEL}</span>
          </MenuOption>
          {options.map((t) => (
            <MenuOption key={t.id} active={current === t.id} onClick={() => pick(t.id)}>
              <TierMark tier={t} />
              <span>{t.label}</span>
            </MenuOption>
          ))}
        </Menu>
      ) : null}
    </>
  );
}

/** The option's logo, else its emoji, else nothing. */
export function TierMark({ tier, size = 18 }: { tier: Pick<LeadTemperatureTier, "icon" | "iconUrl">; size?: number }) {
  if (tier.iconUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={tier.iconUrl}
        alt=""
        style={{ width: size, height: size, objectFit: "contain", borderRadius: 4, flexShrink: 0 }}
      />
    );
  }
  if (tier.icon) return <span style={{ width: size, textAlign: "center", flexShrink: 0 }}>{tier.icon}</span>;
  return <span style={{ width: size, flexShrink: 0 }} />;
}

function MenuOption({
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
