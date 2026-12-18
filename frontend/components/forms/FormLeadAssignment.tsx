"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Info, Search, Users, X } from "lucide-react";
import { getFormAssignmentOptions, type FormAssignmentUser } from "@/lib/api";
import styles from "./FormLeadAssignment.module.css";

export interface FormAssignmentValue {
  managerId: string | null;
  agentIds: string[];
}

interface Props {
  value: FormAssignmentValue | undefined;
  onChange: (next: FormAssignmentValue) => void;
}

const AVATAR_TONES = [
  { bg: "#e0e7ff", fg: "#3730a3" },
  { bg: "#fce7f3", fg: "#9d174d" },
  { bg: "#dcfce7", fg: "#166534" },
  { bg: "#ffedd5", fg: "#9a3412" },
  { bg: "#e0f2fe", fg: "#075985" },
  { bg: "#f3e8ff", fg: "#6b21a8" },
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

function Avatar({ user }: { user: { id: string; name: string } }) {
  let hash = 0;
  for (const ch of user.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const tone = AVATAR_TONES[hash % AVATAR_TONES.length];
  return (
    <span className={styles.avatar} style={{ background: tone.bg, color: tone.fg }}>
      {initials(user.name)}
    </span>
  );
}

function RoleBadge({ role }: { role: FormAssignmentUser["role"] }) {
  if (!role) return null;
  const tone = role.key === "telecaller" ? styles.badgeTelecaller : styles.badgeSales;
  return <span className={`${styles.badge} ${tone}`}>{role.name}</span>;
}

/** Closes a popover on an outside click or Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

/**
 * Org form "Lead assignment": who leads from the form's external website go
 * to. The Manager gets each new lead (no Manager: the org admin); the Agents
 * are who Lead Center lets you reassign it to. Leads from the org's own
 * project / unit pages ignore this and follow that project's team.
 */
export function FormLeadAssignment({ value, onChange }: Props) {
  const managerId = value?.managerId ?? null;
  const agentIds = useMemo(() => value?.agentIds ?? [], [value?.agentIds]);

  const [managers, setManagers] = useState<FormAssignmentUser[] | null>(null);
  const [agents, setAgents] = useState<FormAssignmentUser[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    getFormAssignmentOptions()
      .then((res) => {
        if (!alive) return;
        setManagers(res.managers);
        setAgents(res.agents);
      })
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, []);

  const managerRef = useDismiss(managerOpen, () => setManagerOpen(false));
  const agentsRef = useDismiss(agentsOpen, () => {
    setAgentsOpen(false);
    setQuery("");
  });

  const manager = managers?.find((m) => m.id === managerId) ?? null;
  // Only people still active with the right role are shown; anyone else in
  // the saved list is ignored by the server too.
  const selectedAgents = useMemo(
    () => (agents ?? []).filter((a) => agentIds.includes(a.id)),
    [agents, agentIds],
  );
  const filteredAgents = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = agents ?? [];
    return q
      ? list.filter((a) => a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q))
      : list;
  }, [agents, query]);

  const setManager = (id: string | null) => {
    onChange({ managerId: id, agentIds: selectedAgents.map((a) => a.id) });
    setManagerOpen(false);
  };
  const toggleAgent = (id: string) => {
    const current = selectedAgents.map((a) => a.id);
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    onChange({ managerId, agentIds: next });
  };

  const loading = !loadError && (managers === null || agents === null);
  const shownChips = selectedAgents.slice(0, 2);
  const moreChips = selectedAgents.length - shownChips.length;

  return (
    <div className={styles.root}>
      <div className={styles.intro}>
        <span className={styles.introIcon}>
          <Users size={16} />
        </span>
        <div>
          <div className={styles.introTitle}>Lead assignment</div>
          <div className={styles.introSub}>For external website leads</div>
        </div>
      </div>

      {/* Manager */}
      <div className={styles.field}>
        <span className={styles.label}>Manager</span>
        <div className={styles.anchor} ref={managerRef}>
          <button
            type="button"
            className={`${styles.control} ${managerOpen ? styles.controlOpen : ""}`}
            onClick={() => setManagerOpen((o) => !o)}
            disabled={loading || loadError}
            aria-haspopup="listbox"
            aria-expanded={managerOpen}
          >
            {manager ? (
              <span className={styles.value}>
                <Avatar user={manager} />
                <span className={styles.valueText}>{manager.name}</span>
              </span>
            ) : (
              <span className={styles.placeholder}>
                {loading ? "Loading…" : "No manager (org admin)"}
              </span>
            )}
            <ChevronDown size={16} className={styles.chevron} />
          </button>
          {managerOpen ? (
            <div className={styles.popover} role="listbox">
              <div className={styles.list}>
                <button
                  type="button"
                  className={`${styles.option} ${!managerId ? styles.optionOn : ""}`}
                  onClick={() => setManager(null)}
                >
                  <span className={styles.optionName}>No manager — goes to org admin</span>
                  {!managerId ? <Check size={15} className={styles.tick} /> : null}
                </button>
                {(managers ?? []).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`${styles.option} ${m.id === managerId ? styles.optionOn : ""}`}
                    onClick={() => setManager(m.id)}
                  >
                    <Avatar user={m} />
                    <span className={styles.optionName}>{m.name}</span>
                    {m.id === managerId ? <Check size={15} className={styles.tick} /> : null}
                  </button>
                ))}
                {managers?.length === 0 ? (
                  <div className={styles.empty}>No active users with the Manager role.</div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Agents */}
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <span className={styles.label}>Agents</span>
        <div className={styles.anchor} ref={agentsRef}>
          <div
            role="button"
            tabIndex={loading || loadError ? -1 : 0}
            className={`${styles.control} ${agentsOpen ? styles.controlOpen : ""} ${
              loading || loadError ? styles.controlDisabled : ""
            }`}
            onClick={() => !loading && !loadError && setAgentsOpen((o) => !o)}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !loading && !loadError) {
                e.preventDefault();
                setAgentsOpen((o) => !o);
              }
            }}
            aria-haspopup="listbox"
            aria-expanded={agentsOpen}
          >
            <span className={styles.chips}>
              {shownChips.length === 0 ? (
                <span className={styles.placeholder}>
                  {loading ? "Loading…" : "Any CRM user"}
                </span>
              ) : (
                shownChips.map((a) => (
                  <span key={a.id} className={styles.chip}>
                    {a.name}
                    <button
                      type="button"
                      className={styles.chipX}
                      aria-label={`Remove ${a.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleAgent(a.id);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))
              )}
              {moreChips > 0 ? <span className={styles.chipMore}>+{moreChips}</span> : null}
            </span>
            <ChevronDown size={16} className={styles.chevron} />
          </div>
          {agentsOpen ? (
            <div className={`${styles.popover} ${styles.popoverWide}`}>
              <div className={styles.search}>
                <Search size={15} />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search agents by name or email"
                />
              </div>
              <div className={styles.list} role="listbox" aria-multiselectable="true">
                {filteredAgents.map((a) => {
                  const on = agentIds.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="option"
                      aria-selected={on}
                      className={`${styles.option} ${on ? styles.optionOn : ""}`}
                      onClick={() => toggleAgent(a.id)}
                    >
                      <span className={`${styles.check} ${on ? styles.checkOn : ""}`}>
                        {on ? <Check size={12} strokeWidth={3} /> : null}
                      </span>
                      <Avatar user={a} />
                      <span className={styles.optionName}>{a.name}</span>
                      <RoleBadge role={a.role} />
                    </button>
                  );
                })}
                {filteredAgents.length === 0 ? (
                  <div className={styles.empty}>
                    {agents?.length ? "No one matches your search." : "No active users who can take leads (anyone except Admins and Managers)."}
                  </div>
                ) : null}
              </div>
              <div className={styles.footer}>
                <span>{selectedAgents.length} selected · active users only</span>
                <Link href="/org/users" className={styles.footerLink}>
                  Manage in Users
                </Link>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className={styles.note}>
        <Info size={15} className={styles.noteIcon} />
        <span>
          {loadError
            ? "Couldn't load your users. Refresh the page to try again."
            : "Leads from internal project or unit pages still go to that project's team. These people get only external website leads."}
        </span>
      </div>
    </div>
  );
}
