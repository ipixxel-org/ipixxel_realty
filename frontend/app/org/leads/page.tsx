"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Reveal } from "@/components/superadmin/reveal";
import { CountUp } from "@/components/superadmin/count-up";
import { Icon } from "@/components/icons";
import {
  assignCrmLead,
  getCrmAssignableUsers,
  updateCrmLead,
  getCrmLeads,
  getLeadTemperatureOptions,
  getMarketingPlatform,
  syncAllOrgGoogleSheetsLeads,
  type LeadTemperatureTier,
} from "@/lib/api";
import { Modal, ModalActions } from "@/components/ui/modal";
import { LeadTemperatureFilter, LeadTypeSelect } from "@/components/org/lead-temperature-filter";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { LEAD_CENTER_ACTIONS } from "@/lib/permissions";
import type { CrmAssignableUser, CrmLead, CrmLeadStatus } from "@/lib/types";
import { deletedProjectLabel, externalProjectLabel } from "@/lib/external-lead-label";
import { assigneeOptionLabel } from "@/lib/assignee-label";
import { leadDisplayName, leadDisplayPhone, leadDisplaySource, leadField } from "@/lib/lead-display";
import { LEADS_FLASH_KEY } from "@/components/org/add-lead-form";
import { ImportLeadsModal } from "@/components/org/import-leads-modal";
import { useFlash } from "@/lib/flash";
import { useToast } from "@/components/ui/toast";
import { LIST_PAGE_SIZE, ListPager } from "@/components/ui/list-pager";
import { LeadStatusSelect } from "@/components/org/lead-status-select";
import { LEAD_STAGE_ORDER, StageBadge, useLeadStages } from "@/lib/lead-stages";
import { PlanLockBadge, usePlanLocks } from "@/components/billing/locked";
import "@/app/org/org.css";

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const leadName = leadDisplayName;
const leadPhone = leadDisplayPhone;

// Same source as the lead detail page's "Project" row: the linked project,
// else whatever the form captured.
function leadProject(lead: CrmLead): string {
  // Standalone-unit leads render the unit instead (their form's "project"
  // value is the unit label).
  if (lead.standaloneUnit) return "";
  const name = lead.project?.name ?? leadField(lead.data, "Project", "project");
  return name && name !== "—" ? name : "";
}

// External Page column: "https://abc.com/index.html" -> "abc.com/index.html".
function externalPageLabel(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

// When the lead came in (form submitted / lead created).
function leadDate(iso: string): { date: string; time: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
    time: d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }),
  };
}

export default function OrgLeadsPage() {
  const searchParams = useSearchParams();
  const { isOrgAdmin, hasPermission } = useAuth();
  const { label: stageLabel } = useLeadStages();
  const admin = Boolean(isOrgAdmin?.());
  // Lead Center > Assign: the Assigned To dropdown. Status: the status and
  // lead type dropdowns. The people list (for the assignee filter) also
  // loads with Edit, as before.
  // Enforced for the org admin too (Super Admin > Organisation roles > Admin).
  const canAssign = hasPermission("crm", LEAD_CENTER_ACTIONS.assign);
  const canChangeStatus = hasPermission("crm", LEAD_CENTER_ACTIONS.status);
  const canListAssignees = canAssign || hasPermission("crm", "edit");
  const canAdd = admin || hasPermission("crm", "add");

  const [leads, setLeads] = useState<CrmLead[] | null>(null);
  const [listTotal, setListTotal] = useState(0);
  const [kpi, setKpi] = useState({
    total: 0,
    unassigned: 0,
    new: 0,
    won: 0,
  });
  const [assignable, setAssignable] = useState<CrmAssignableUser[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState(() => searchParams.get("assignedTo") ?? "");
  // Lead type: the org's options from Settings > Lead configuration (filter +
  // the per-row LEAD TYPE dropdown a telecaller sets after the call).
  const [temperatureFilter, setTemperatureFilter] = useState("");
  const [temperatureOptions, setTemperatureOptions] = useState<LeadTemperatureTier[]>([]);
  useEffect(() => {
    let mounted = true;
    getLeadTemperatureOptions()
      .then((opts) => {
        if (mounted) setTemperatureOptions(opts);
      })
      .catch(() => {
        // No access: hide the filter; rows still show the lead's type.
      });
    return () => {
      mounted = false;
    };
  }, []);
  // Billing v2: leads whose assignee is paused by the plan ("Needs reassigning").
  const locks = usePlanLocks();
  const [needsReassign, setNeedsReassign] = useState(() => searchParams.get("needsReassign") === "1");
  const [needsReassignCount, setNeedsReassignCount] = useState(0);
  const [selectedLeads, setSelectedLeads] = useState<Set<string>>(new Set());
  const router = useRouter();
  const { toast } = useToast();
  // Success message from the Add lead page (the list reloads itself on mount).
  useFlash(LEADS_FLASH_KEY, (flash) => toast({ title: flash.message, variant: "success" }));

  // Google Sheets Sync state
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);
  const [sheetsConnected, setSheetsConnected] = useState<boolean | null>(null);
  const [showConnectModal, setShowConnectModal] = useState(false);
  // Import CSV popup. Old /org/leads/import links arrive as ?import=1 and
  // open it (still gated on canAdd where it renders); the query is then
  // dropped from the URL.
  const [importOpen, setImportOpen] = useState(() => searchParams.get("import") === "1");
  useEffect(() => {
    if (searchParams.get("import") === "1") router.replace("/org/leads");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only for the initial URL
  }, []);

  useEffect(() => {
    let mounted = true;
    getMarketingPlatform("google_sheets")
      .then((res) => {
        if (!mounted) return;
        const isConn = res?.status === "connected" && (res.connections?.length ?? 0) > 0;
        setSheetsConnected(isConn);
        const conn = res?.connections?.[0];
        const meta = (conn?.metadata as any) ?? {};
        const url =
          meta?.spreadsheetUrl ||
          (meta?.spreadsheetId
            ? `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`
            : null);
        if (url) setSheetUrl(url);
      })
      .catch(() => {
        // Silently skip if marketing permissions are restricted
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleSyncGoogleSheets = async () => {
    if (sheetsConnected === false) {
      setShowConnectModal(true);
      return;
    }

    setSyncingSheets(true);
    try {
      const res = await syncAllOrgGoogleSheetsLeads();
      if (res.spreadsheetUrl) {
        setSheetUrl(res.spreadsheetUrl);
      }
      setSheetsConnected(true);
      toast({
        title: "Google Sheets Synced",
        description:
          res.message ||
          `Successfully synced ${res.synced} lead${res.synced === 1 ? "" : "s"} to Google Sheets.`,
        variant: "success",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to sync with Google Sheet";
      if (
        msg.toLowerCase().includes("not connected") ||
        msg.toLowerCase().includes("not linked")
      ) {
        setSheetsConnected(false);
        setShowConnectModal(true);
      } else {
        toast({
          title: "Sync Failed",
          description: msg,
          variant: "error",
        });
      }
    } finally {
      setSyncingSheets(false);
    }
  };

  const filterKey = `${search}|${statusFilter}|${assigneeFilter}|${needsReassign}|${temperatureFilter}`;
  const [pageFor, setPageFor] = useState({ key: filterKey, page: 1 });
  const page = pageFor.key === filterKey ? pageFor.page : 1;
  const setPage = useCallback((p: number) => setPageFor({ key: filterKey, page: p }), [filterKey]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await getCrmLeads({
        page,
        limit: LIST_PAGE_SIZE,
        search: search || undefined,
        status: (statusFilter || undefined) as CrmLeadStatus | undefined,
        assignedToId: assigneeFilter || undefined,
        needsReassign: needsReassign || undefined,
        temperature: temperatureFilter || undefined,
      });
      // The last row on a later page was removed — step back to the last page.
      if (res.data.length === 0 && page > 1 && res.total > 0) {
        setPage(Math.ceil(res.total / LIST_PAGE_SIZE));
        return;
      }
      setLeads(res.data);
      setListTotal(res.total);
      setKpi({
        total: res.stats?.total ?? res.total,
        unassigned: res.stats?.unassigned ?? res.data.filter((l) => !l.assignedTo).length,
        new: res.stats?.new ?? res.data.filter((l) => l.status === "new").length,
        won: res.stats?.won ?? res.data.filter((l) => l.status === "won").length,
      });
      setNeedsReassignCount(res.stats?.needsReassign ?? 0);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to load leads.",
      );
    }
  }, [search, statusFilter, assigneeFilter, needsReassign, temperatureFilter, page, setPage]);

  useEffect(() => {
    load();
    const handleSuccess = () => load();
    window.addEventListener("prestate:lead-success", handleSuccess);
    const interval = setInterval(load, 30000);
    return () => {
      window.removeEventListener("prestate:lead-success", handleSuccess);
      clearInterval(interval);
    };
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    if (canListAssignees) {
      getCrmAssignableUsers()
        .then((res) => {
          if (!cancelled) setAssignable(res.data);
        })
        .catch(() => {
          if (!cancelled) setAssignable([]);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [canListAssignees]);

  const stats = kpi;

  const handleAssign = useCallback(
    async (lead: CrmLead, assignedToId: string | null, status?: CrmLeadStatus, note?: string) => {
      if (!(canAssign || canChangeStatus) || savingId) return;
      setSavingId(lead.id);
      setError(null);
      try {
        const result = await assignCrmLead(lead.id, {
          assignedToId,
          status,
          note,
        });
        setLeads((prev) =>
          prev
            ? prev.map((l) =>
              l.id === lead.id
                ? { ...l, assignedTo: result.assignedTo, ...(status ? { status } : {}) }
                : l,
            )
            : prev,
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to update lead.");
        throw e;
      } finally {
        setSavingId(null);
      }
    },
    [canAssign, canChangeStatus, savingId],
  );

  const [typeSavingId, setTypeSavingId] = useState<string | null>(null);
  const handleLeadType = useCallback(
    async (lead: CrmLead, temperature: string | null) => {
      if (!canChangeStatus) return;
      const previous = lead.temperature ?? null;
      setTypeSavingId(lead.id);
      setError(null);
      // Optimistic: show the pick at once, roll back if the save fails.
      setLeads((prev) => (prev ? prev.map((l) => (l.id === lead.id ? { ...l, temperature } : l)) : prev));
      try {
        await updateCrmLead(lead.id, { temperature });
      } catch (e) {
        setLeads((prev) =>
          prev ? prev.map((l) => (l.id === lead.id ? { ...l, temperature: previous } : l)) : prev,
        );
        toast({ title: e instanceof Error ? e.message : "Could not update lead type.", variant: "error" });
      } finally {
        setTypeSavingId(null);
      }
    },
    [canChangeStatus, toast],
  );

  const assigneeOptions = useMemo(
    () =>
      assignable?.map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role ?? null,
      })) ?? [],
    [assignable],
  );

  // Project leads can only go to that project's sales agents, standalone-unit
  // leads to the unit's team, external-form leads to the form's Agents (an
  // empty team = only the current assignee, as for a project with no agents);
  // a lead with no project, unit or form gets the org-wide list. The current assignee stays listed even if they're no
  // longer on the team, so the select shows the real value.
  function rowAssigneeOptions(lead: CrmLead) {
    const base = lead.assignableAgents ?? assigneeOptions;
    const current = lead.assignedTo;
    // Its project / form was deleted: the current owner (the org admin) first,
    // then every active user it can go to.
    if (current && (lead.deletedProjectName || lead.deletedFormName)) {
      return [current, ...base.filter((a) => a.id !== current.id)];
    }
    return current && !base.some((a) => a.id === current.id) ? [...base, current] : base;
  }

  const allSelected = useMemo(() => {
    if (!leads || leads.length === 0) return false;
    return leads.every((l) => selectedLeads.has(l.id));
  }, [leads, selectedLeads]);

  function toggleSelectAll() {
    if (!leads) return;
    if (allSelected) {
      setSelectedLeads(new Set());
    } else {
      setSelectedLeads(new Set(leads.map((l) => l.id)));
    }
  }

  function toggleSelect(id: string) {
    setSelectedLeads((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div style={{ maxWidth: 1400, margin: "0 auto", paddingBottom: 40 }}>
      {/* Top Header matching Screenshot 1 */}
      <div className="lc-head">
        <div>
          <h1 className="lc-title">Lead Center</h1>
        </div>

        {admin || canAdd ? (
          <div className="lc-head-actions">
            {sheetUrl ? (
              <a
                href={sheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="lc-btn-outline lc-btn-accent"
                style={{ textDecoration: "none" }}
                title="Open connected Google Sheet"
              >
                <Icon name="external" size={13} /> Open Sheet ↗
              </a>
            ) : null}

            <button
              className="lc-btn-outline lc-btn-accent"
              type="button"
              disabled={syncingSheets}
              onClick={() => void handleSyncGoogleSheets()}
              title="Sync all leads to Google Sheets"
            >
              {syncingSheets ? (
                <Icon name="refresh" size={14} className="lc-spin" />
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
                  <path fill="#6c5ce7" d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                  <path fill="#c4bdf5" d="M14 2v6h6" />
                  <path fill="#fff" d="M8 12h8v1.8H8zm0 3.2h8V17H8zm0-6.4h5v1.8H8z" />
                </svg>
              )}
              {syncingSheets ? "Syncing…" : "Sync with Google Sheet"}
            </button>

            <button className="lc-btn-outline lc-btn-accent" type="button" onClick={() => setImportOpen(true)}>
              <Icon name="document" size={14} /> Import CSV
            </button>
            <button className="lc-btn-primary" type="button" onClick={() => router.push("/org/leads/new")}>
              <Icon name="plus" size={14} /> Add lead
            </button>
          </div>
        ) : null}
      </div>


      {/* Tabs Row matching Screenshot 1 */}
      <div className="lc-tabs-bar">
        <div className="lc-main-tab">Lead Center</div>
        <div className="lc-filter-pills">
          <button
            type="button"
            className={`lc-filter-pill ${statusFilter === "" && !needsReassign ? "active" : ""}`}
            onClick={() => {
              setStatusFilter("");
              setNeedsReassign(false);
            }}
          >
            All Leads
          </button>
          <button
            type="button"
            className={`lc-filter-pill ${statusFilter === "follow_up" ? "active" : ""}`}
            onClick={() => setStatusFilter("follow_up")}
          >
            Follow Ups
          </button>
          <button
            type="button"
            className={`lc-filter-pill ${statusFilter === "site_visit" ? "active" : ""}`}
            onClick={() => setStatusFilter("site_visit")}
          >
            Site Visits
          </button>
          <button
            type="button"
            className={`lc-filter-pill ${statusFilter === "won" ? "active" : ""}`}
            onClick={() => setStatusFilter("won")}
          >
            Closures
          </button>
          {locks.active && admin && (needsReassign || needsReassignCount > 0) ? (
            <button
              type="button"
              className={`lc-filter-pill ${needsReassign ? "active" : ""}`}
              title="Leads assigned to users who are paused on your current plan"
              onClick={() => setNeedsReassign((v) => !v)}
            >
              Needs reassigning ({needsReassignCount})
            </button>
          ) : null}
        </div>
      </div>

      {/* 4 Stat Cards with Pastel Icons & Sparklines */}
      <div className="lc-kpi-grid">
        <Reveal delay={1}>
          <div className="lc-kpi-card">
            <div className="lc-kpi-card-top">
              <div className="lc-kpi-icon" style={{ background: "#eff6ff", color: "#3b82f6" }}>
                <Icon name="users" size={20} />
              </div>
              <div>
                <div className="lc-kpi-label">Total Leads</div>
                <div className="lc-kpi-val"><CountUp value={stats.total} /></div>
              </div>
            </div>
            <div className="lc-kpi-sub">{admin ? "All across projects" : "Assigned to you"}</div>
            <svg className="lc-sparkline" width="96" height="38" viewBox="0 0 96 38" fill="none">
              <defs>
                <linearGradient id="grad-blue" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d="M0 26 C 24 32, 42 12, 65 22 C 78 27, 86 14, 96 10 L 96 38 L 0 38 Z" fill="url(#grad-blue)" />
              <path d="M0 26 C 24 32, 42 12, 65 22 C 78 27, 86 14, 96 10" stroke="#93c5fd" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </div>
        </Reveal>

        <Reveal delay={2}>
          <div className="lc-kpi-card">
            <div className="lc-kpi-card-top">
              <div className="lc-kpi-icon" style={{ background: "#fff7ed", color: "#ea580c" }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="8.5" cy="7" r="4" />
                  <line x1="20" y1="8" x2="20" y2="14" />
                  <line x1="23" y1="11" x2="17" y2="11" />
                </svg>
              </div>
              <div>
                <div className="lc-kpi-label">Unassigned</div>
                <div className="lc-kpi-val"><CountUp value={stats.unassigned} /></div>
              </div>
            </div>
            <div className="lc-kpi-sub">Awaiting routing</div>
            <svg className="lc-sparkline" width="96" height="38" viewBox="0 0 96 38" fill="none">
              <defs>
                <linearGradient id="grad-orange" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f97316" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="#f97316" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d="M0 28 C 22 30, 45 18, 68 25 C 80 29, 88 16, 96 12 L 96 38 L 0 38 Z" fill="url(#grad-orange)" />
              <path d="M0 28 C 22 30, 45 18, 68 25 C 80 29, 88 16, 96 12" stroke="#fdba74" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </div>
        </Reveal>

        <Reveal delay={3}>
          <div className="lc-kpi-card">
            <div className="lc-kpi-card-top">
              <div className="lc-kpi-icon" style={{ background: "#f5f3ff", color: "#8b5cf6" }}>
                <Icon name="document" size={20} />
              </div>
              <div>
                <div className="lc-kpi-label">New</div>
                <div className="lc-kpi-val"><CountUp value={stats.new} /></div>
              </div>
            </div>
            <div className="lc-kpi-sub">Not yet contacted</div>
            <svg className="lc-sparkline" width="96" height="38" viewBox="0 0 96 38" fill="none">
              <defs>
                <linearGradient id="grad-purple" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d="M0 30 C 26 34, 46 16, 68 24 C 82 28, 90 15, 96 11 L 96 38 L 0 38 Z" fill="url(#grad-purple)" />
              <path d="M0 30 C 26 34, 46 16, 68 24 C 82 28, 90 15, 96 11" stroke="#c4b5fd" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </div>
        </Reveal>

        <Reveal delay={4}>
          <div className="lc-kpi-card">
            <div className="lc-kpi-card-top">
              <div className="lc-kpi-icon" style={{ background: "#f0fdf4", color: "#22c55e" }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 9H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2" />
                  <path d="M18 9h2a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-2" />
                  <path d="M4 3h16v6a8 8 0 0 1-16 0V3Z" />
                  <path d="M12 17v4" />
                  <path d="M8 21h8" />
                </svg>
              </div>
              <div>
                <div className="lc-kpi-label">Won</div>
                <div className="lc-kpi-val"><CountUp value={stats.won} /></div>
              </div>
            </div>
            <div className="lc-kpi-sub">Closed deals</div>
            <svg className="lc-sparkline" width="96" height="38" viewBox="0 0 96 38" fill="none">
              <defs>
                <linearGradient id="grad-green" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#22c55e" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="#22c55e" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d="M0 29 C 24 32, 46 20, 68 26 C 80 30, 88 18, 96 14 L 96 38 L 0 38 Z" fill="url(#grad-green)" />
              <path d="M0 29 C 24 32, 46 20, 68 26 C 80 30, 88 18, 96 14" stroke="#86efac" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </div>
        </Reveal>
      </div>

      {/* Main Table Card matching Screenshot 1 */}
      <Reveal delay={2}>
        <div className="lc-card">
          <div className="lc-toolbar">
            <div className="lc-search-wrap">
              <Icon
                name="search"
                size={14}
                style={{
                  position: "absolute",
                  left: 14,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "#94a3b8",
                  pointerEvents: "none",
                }}
              />
              <input
                className="lc-search-input"
                placeholder="Search by name or phone…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="lc-toolbar-controls" style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "nowrap", flexShrink: 0 }}>
              <LeadTemperatureFilter
                options={temperatureOptions}
                value={temperatureFilter}
                onChange={setTemperatureFilter}
              />

              <select
                className="lc-select-pill"
                style={{ width: "auto" }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                {LEAD_STAGE_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {stageLabel(s)}
                  </option>
                ))}
              </select>

              {canListAssignees && (
                <select
                  className="lc-select-pill"
                  style={{ width: "auto" }}
                  value={assigneeFilter}
                  onChange={(e) => setAssigneeFilter(e.target.value)}
                >
                  <option value="">All Assignees</option>
                  {assigneeOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}

              <button className="lc-icon-btn" type="button" onClick={load} title="Refresh leads">
                <Icon name="refresh" size={15} />
              </button>
            </div>
          </div>

          {error ? (
            <div className="empty" style={{ padding: 40, textAlign: "center" }}>
              <div className="muted">{error}</div>
              <button className="btn btn-ghost" onClick={load} style={{ marginTop: 12 }}>
                <Icon name="refresh" size={14} /> Retry
              </button>
            </div>
          ) : leads === null ? (
            <div className="empty" style={{ padding: 40, textAlign: "center" }}>
              <span className="muted">Loading leads…</span>
            </div>
          ) : leads.length === 0 ? (
            <div className="empty" style={{ padding: 40, textAlign: "center" }}>
              <span className="muted">
                {admin
                  ? "No leads yet. Publish a landing page form to start capturing them."
                  : "No leads assigned to you yet."}
              </span>
            </div>
          ) : (
            <div className="lc-tbl-wrap">
              <table className="lc-tbl">
                <thead>
                  <tr>
                    <th style={{ width: 44, paddingLeft: 20 }}>
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                        style={{ cursor: "pointer", width: 16, height: 16, accentColor: "#2563eb" }}
                      />
                    </th>
                    <th style={{ minWidth: 210 }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        LEAD <span style={{ opacity: 0.4, fontSize: 11 }}>⇅</span>
                      </div>
                    </th>
                    <th style={{ minWidth: 160 }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        PROJECT <span style={{ opacity: 0.4, fontSize: 11 }}>⇅</span>
                      </div>
                    </th>
                    <th style={{ minWidth: 150 }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>EXTERNAL URL</div>
                    </th>
                    <th>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        DATE <span style={{ opacity: 0.4, fontSize: 11 }}>⇅</span>
                      </div>
                    </th>
                    <th>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        SOURCE <span style={{ opacity: 0.4, fontSize: 11 }}>⇅</span>
                      </div>
                    </th>
                    <th style={{ minWidth: 150 }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>LEAD TYPE</div>
                    </th>
                    <th>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        ASSIGNED TO <span style={{ opacity: 0.4, fontSize: 11 }}>⇅</span>
                      </div>
                    </th>
                    <th>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        STATUS <span style={{ opacity: 0.4, fontSize: 11 }}>⇅</span>
                      </div>
                    </th>
                    <th style={{ width: 44 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((lead) => {
                    const name = leadName(lead);
                    const phone = leadPhone(lead);
                    const isSelected = selectedLeads.has(lead.id);
                    const project = leadProject(lead);
                    const deletedProject = lead.standaloneUnit ? null : deletedProjectLabel(lead);
                    const created = leadDate(lead.createdAt);

                    return (
                      <tr key={lead.id} style={{ background: isSelected ? "#f8fafc" : undefined }}>
                        <td style={{ paddingLeft: 20 }}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(lead.id)}
                            style={{ cursor: "pointer", width: 16, height: 16, accentColor: "#2563eb" }}
                          />
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                            <div className="lc-avatar-teal">
                              {initialsFor(name)}
                            </div>
                            <div>
                              <Link
                                href={`/org/leads/${lead.id}`}
                                style={{
                                  color: "#0f172a",
                                  fontWeight: 600,
                                  fontSize: 13.5,
                                  textDecoration: "none",
                                }}
                              >
                                {name}
                              </Link>
                              {phone ? (
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 4,
                                    color: "#64748b",
                                    fontSize: 12.5,
                                    marginTop: 2,
                                  }}
                                >
                                  <span style={{ whiteSpace: "nowrap" }}>{phone}</span>
                                  <a
                                    href={`tel:${phone}`}
                                    style={{ color: "#64748b", display: "inline-flex", alignItems: "center" }}
                                    title="Call lead"
                                  >
                                    <Icon name="phone" size={11} />
                                  </a>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td>
                          {deletedProject ? (
                            <>
                              <span style={{ fontWeight: 500, color: "#0f172a", fontSize: 13.5 }}>{deletedProject}</span>
                              {lead.deletedSourceIsUnit ? (
                                <div style={{ color: "#64748b", fontSize: 12.5, marginTop: 2 }}>Standalone unit</div>
                              ) : null}
                            </>
                          ) : lead.externalEmbed && !lead.standaloneUnit ? (
                            // Show the embed domain's project name (set in the Embed modal)
                            // instead of just the form name, so Lead Center displays
                            // e.g. "mohona" instead of "External (Get Price, ...)"
                            // "Project name (External)"; with no name set,
                            // "External (form name)".
                            <span style={{ fontWeight: 500, color: "#0f172a", fontSize: 13.5 }}>
                              {externalProjectLabel(lead)}
                            </span>
                          ) : project ? (
                            <span style={{ fontWeight: 500, color: "#0f172a", fontSize: 13.5 }}>{project}</span>
                          ) : lead.standaloneUnit ? (
                            <>
                              <div style={{ fontWeight: 500, color: "#0f172a", fontSize: 13.5 }}>
                                {lead.standaloneUnit.label}
                              </div>
                              <div style={{ color: "#64748b", fontSize: 12.5, marginTop: 2 }}>Standalone unit</div>
                            </>
                          ) : (
                            <span style={{ color: "#94a3b8" }}>—</span>
                          )}
                        </td>
                        <td style={{ maxWidth: 260 }}>
                          {lead.externalEmbed && lead.externalPage ? (
                            <div style={{ fontSize: 13, color: "#0f172a", overflowWrap: "anywhere" }}>
                              <a
                                href={lead.externalPage}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={lead.externalPage}
                                style={{ color: "#0f172a", fontWeight: 500, textDecoration: "none" }}
                              >
                                {externalPageLabel(lead.externalPage)}
                              </a>
                            </div>
                          ) : (
                            <span style={{ color: "#94a3b8" }}>—</span>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {created ? (
                            <>
                              <div style={{ fontWeight: 500, color: "#0f172a", fontSize: 13.5 }}>{created.date}</div>
                              <div style={{ color: "#64748b", fontSize: 12.5, marginTop: 2 }}>{created.time}</div>
                            </>
                          ) : (
                            <span style={{ color: "#94a3b8" }}>—</span>
                          )}
                        </td>
                        <td>
                          <span className="lc-badge-source">
                            {leadDisplaySource(lead)}
                          </span>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <LeadTypeSelect
                            size="sm"
                            width={127}
                            options={temperatureOptions}
                            value={lead.temperature}
                            disabled={typeSavingId === lead.id}
                            onChange={canChangeStatus ? (t) => void handleLeadType(lead, t) : undefined}
                          />
                        </td>
                        <td>
                          {canAssign ? (
                            // One column: the dropdown both shows and changes the assignee.
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <select
                                className="lc-actions-select"
                                value={lead.assignedTo?.id ?? ""}
                                disabled={savingId === lead.id}
                                title={
                                  !lead.assignedTo && lead.projectTeam?.count
                                    ? lead.projectTeam.names.join(", ")
                                    : undefined
                                }
                                onChange={(e) => handleAssign(lead, e.target.value || null)}
                              >
                                {lead.assignedTo ? null : (
                                  <option value="">
                                    {lead.projectTeam?.count ? "Project team" : "Unassigned"}
                                  </option>
                                )}
                                {rowAssigneeOptions(lead).map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {assigneeOptionLabel(a)}
                                  </option>
                                ))}
                              </select>
                              {lead.assignedTo?.paused ? <PlanLockBadge kind="user_paused" /> : null}
                            </div>
                          ) : lead.assignedTo ? (
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <div className="lc-avatar-orange">
                                {initialsFor(lead.assignedTo.name)}
                              </div>
                              <span style={{ fontWeight: 500, color: "#0f172a", fontSize: 13.5 }}>
                                {lead.assignedTo.name}
                                {lead.assignedTo.role?.key === "admin" && (
                                  <span
                                    style={{
                                      fontSize: 11,
                                      color: "#64748b",
                                      marginLeft: 6,
                                      fontWeight: 400,
                                    }}
                                  >
                                    (orgadmin)
                                  </span>
                                )}
                              </span>
                              {lead.assignedTo.paused ? <PlanLockBadge kind="user_paused" /> : null}
                            </div>
                          ) : lead.projectTeam?.count ? (
                            <span style={{ fontWeight: 500, color: "#64748b" }} title={lead.projectTeam.names.join(", ")}>
                              Project team
                            </span>
                          ) : (
                            <span style={{ color: "#94a3b8" }}>Unassigned</span>
                          )}
                        </td>
                        <td>
                          {canChangeStatus ? (
                            <LeadStatusSelect
                              value={lead.status}
                              disabled={savingId === lead.id}
                              onConfirm={(status, note) =>
                                handleAssign(lead, lead.assignedTo?.id ?? null, status, note)
                              }
                            />
                          ) : (
                            <StageBadge status={lead.status} />
                          )}
                        </td>
                        <td>
                          <Link
                            href={`/org/leads/${lead.id}`}
                            style={{
                              background: "transparent",
                              border: "none",
                              color: "#64748b",
                              cursor: "pointer",
                              padding: 6,
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: 6,
                            }}
                            title="View lead details"
                          >
                            <Icon name="dots" size={16} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <ListPager page={page} total={listTotal} onPageChange={setPage} noun="leads" />
            </div>
          )}
        </div>
      </Reveal>

      {/* Connect Google Sheets Setup Modal */}
      <Modal
        open={showConnectModal}
        onClose={() => setShowConnectModal(false)}
        title="Google Sheets Not Connected"
        description="Connect your Google account and link a spreadsheet to sync leads."
        size="md"
        footer={
          <ModalActions>
            <button
              type="button"
              className="lc-btn-outline"
              onClick={() => setShowConnectModal(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="lc-btn-primary"
              onClick={() => {
                setShowConnectModal(false);
                router.push("/org/marketing/apps/google_sheets");
              }}
            >
              <Icon name="link" size={14} /> Setup Google Sheets ↗
            </button>
          </ModalActions>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "14px 16px",
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              borderRadius: 10,
            }}
          >
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
              <path fill="#0F9D58" d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
              <path fill="#87CEAC" d="M14 2v6h6" />
              <path fill="#fff" d="M8 12h8v1.8H8zm0 3.2h8V17H8zm0-6.4h5v1.8H8z" />
            </svg>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14, color: "#166534" }}>
                Seamless Google Sheets Integration
              </div>
              <div style={{ fontSize: 13, color: "#15803d", marginTop: 2 }}>
                Export your captured leads, customer contact details, and marketing attribution directly to Google Sheets.
              </div>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: 13.5, color: "#475569", lineHeight: 1.5 }}>
            To enable one-click lead sync and real-time streaming, connect your Google account and select a target sheet in <strong>Connected Apps</strong>.
          </p>
        </div>
      </Modal>

      {importOpen && canAdd ? (
        <ImportLeadsModal onClose={() => setImportOpen(false)} onImported={() => void load()} />
      ) : null}
    </div>
  );
}
