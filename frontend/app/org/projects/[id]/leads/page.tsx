"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Reveal } from "@/components/superadmin/reveal";
import { CountUp } from "@/components/superadmin/count-up";
import { Icon } from "@/components/icons";
import { ProjectPageHead } from "@/components/org/project-tabs";
import { assignCrmLead, getCrmAssignableUsers, getCrmLeads } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { LEAD_CENTER_ACTIONS, PROJECT_LEAD_ACTION } from "@/lib/permissions";
import type { CrmLead, CrmLeadStatus } from "@/lib/types";
import { leadDisplayName, leadDisplayPhone, leadDisplaySource } from "@/lib/lead-display";
import { LEADS_FLASH_KEY } from "@/components/org/add-lead-form";
import { useFlash } from "@/lib/flash";
import { useToast } from "@/components/ui/toast";
import { LIST_PAGE_SIZE, ListPager } from "@/components/ui/list-pager";
import { LeadStatusSelect } from "@/components/org/lead-status-select";
import { LEAD_STAGE_ORDER, StageBadge, useLeadStages } from "@/lib/lead-stages";
import "@/app/org/org.css";

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const leadName = leadDisplayName;
const leadPhone = leadDisplayPhone;

function sourceBadgeClass(source: string | null): string {
  switch (source) {
    case "Meta": return "b-indigo";
    case "Google": return "b-sky";
    case "WhatsApp": return "b-green";
    default: return "b-amber";
  }
}

export default function OrgProjectLeadsPage() {
  const params = useParams<{ id: string }>();
  const projectId = params?.id ?? "";
  const { hasPermission } = useAuth();
  // Lead Center > Assign: the Assigned To dropdown. Status: the status dropdown.
  // Enforced for the org admin too (Super Admin > Organisation roles > Admin).
  const canAssign = hasPermission("crm", LEAD_CENTER_ACTIONS.assign);
  const canChangeStatus = hasPermission("crm", LEAD_CENTER_ACTIONS.status);
  // Projects > Add lead (enforced for the org admin too).
  const canAdd = hasPermission("projects", PROJECT_LEAD_ACTION);
  const { label: stageLabel } = useLeadStages();
  const [leads, setLeads] = useState<CrmLead[] | null>(null);
  const [kpi, setKpi] = useState({ total: 0, new: 0, siteVisits: 0, won: 0 });
  const [assignable, setAssignable] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const router = useRouter();
  const { toast } = useToast();
  // Success message from the Add lead page (the list reloads itself on mount).
  useFlash(LEADS_FLASH_KEY, (flash) => toast({ title: flash.message, variant: "success" }));
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [listTotal, setListTotal] = useState(0);
  // Page keyed to the filters: a new search / status lands back on page 1.
  const filterKey = `${search}|${statusFilter}`;
  const [pageFor, setPageFor] = useState({ key: filterKey, page: 1 });
  const page = pageFor.key === filterKey ? pageFor.page : 1;
  const setPage = useCallback((p: number) => setPageFor({ key: filterKey, page: p }), [filterKey]);

  const load = useCallback(async () => {
    if (!projectId) return;
    setError(null);
    try {
      const res = await getCrmLeads({
        projectId,
        page,
        limit: LIST_PAGE_SIZE,
        search: search || undefined,
        status: (statusFilter || undefined) as CrmLeadStatus | undefined,
      });
      if (res.data.length === 0 && page > 1 && res.total > 0) {
        setPage(Math.ceil(res.total / LIST_PAGE_SIZE));
        return;
      }
      setLeads(res.data);
      setListTotal(res.total);
      setKpi({
        total: res.stats?.total ?? res.total,
        new: res.stats?.new ?? res.data.filter((l) => l.status === "new").length,
        siteVisits: res.stats?.siteVisit ?? res.data.filter((l) => l.status === "site_visit").length,
        won: res.stats?.won ?? res.data.filter((l) => l.status === "won").length,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load leads.");
    }
  }, [projectId, search, statusFilter, page, setPage]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let cancelled = false;
    if (canAssign) {
      getCrmAssignableUsers()
        .then((res) => { if (!cancelled) setAssignable(res.data); })
        .catch(() => { if (!cancelled) setAssignable([]); });
    }
    return () => { cancelled = true; };
  }, [canAssign]);

  const stats = kpi;

  const handleAssign = useCallback(async (lead: CrmLead, assignedToId: string | null, status?: CrmLeadStatus, note?: string) => {
    if (!(canAssign || canChangeStatus) || savingId) return;
    setSavingId(lead.id);
    setError(null);
    try {
      const result = await assignCrmLead(lead.id, { assignedToId, status, note });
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
  }, [canAssign, canChangeStatus, savingId]);

  const assigneeOptions = useMemo(
    () => assignable?.map((a) => ({ id: a.id, name: a.name })) ?? [],
    [assignable],
  );

  return (
    <>
      <ProjectPageHead active="leads" actions={canAdd ? <button className="btn btn-primary" onClick={() => router.push(`/org/projects/${encodeURIComponent(projectId)}/leads/new`)}>＋ Add lead</button> : undefined} />
      <Reveal delay={1}>
        <div className="mb-20">
          <div className="seg-wrap"><div className="seg">
            <button className={statusFilter === "" ? "on" : ""} onClick={() => setStatusFilter("")}>All Leads</button>
            <button className={statusFilter === "follow_up" ? "on" : ""} onClick={() => setStatusFilter("follow_up")}>Follow Ups</button>
            <button className={statusFilter === "site_visit" ? "on" : ""} onClick={() => setStatusFilter("site_visit")}>Site Visits</button>
            <button className={statusFilter === "won" ? "on" : ""} onClick={() => setStatusFilter("won")}>Closures</button>
          </div></div>
        </div>
      </Reveal>
      <div className="grid g4 mb-20">
        <Reveal delay={1}><div className="stat"><div className="top"><span className="label">Total leads</span><span className="ic ic-indigo"><Icon name="download" size={16} /></span></div><div className="value"><CountUp value={stats.total} /></div><div className="delta">In this project</div></div></Reveal>
        <Reveal delay={2}><div className="stat"><div className="top"><span className="label">New</span><span className="ic ic-sky"><Icon name="bell" size={16} /></span></div><div className="value"><CountUp value={stats.new} /></div><div className="delta">Awaiting first touch</div></div></Reveal>
        <Reveal delay={3}><div className="stat"><div className="top"><span className="label">Site visits</span><span className="ic ic-amber"><Icon name="calendar" size={16} /></span></div><div className="value"><CountUp value={stats.siteVisits} /></div><div className="delta">Scheduled</div></div></Reveal>
        <Reveal delay={4}><div className="stat"><div className="top"><span className="label">Won</span><span className="ic ic-green"><Icon name="star" size={16} /></span></div><div className="value"><CountUp value={stats.won} /></div><div className="delta">Closed deals</div></div></Reveal>
      </div>
      <Reveal delay={2}>
        <div className="card">
          <div className="card-h">
            <div className="tb-search" style={{ maxWidth: 320, position: "static", margin: 0 }}><span className="si"><Icon name="search" size={14} /></span><input placeholder="Search by name or phone…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <div className="row gap-8 wrap">
              <select className="inp w-auto" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="">All Statuses</option>{LEAD_STAGE_ORDER.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}</select>
            </div>
          </div>
          {error ? (
            <div className="empty" style={{ padding: 40, textAlign: "center" }}><div className="muted">{error}</div><button className="btn btn-ghost" onClick={load} style={{ marginTop: 12 }}><Icon name="refresh" size={14} /> Retry</button></div>
          ) : leads === null ? (
            <div className="empty" style={{ padding: 40, textAlign: "center" }}><span className="muted">Loading leads…</span></div>
          ) : leads.length === 0 ? (
            <div className="empty" style={{ padding: 40, textAlign: "center" }}><span className="muted">No leads yet for this project. Publish a landing page form to start capturing them.</span></div>
          ) : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Lead</th><th>Source</th><th>Assigned To</th><th>Status</th>{canAssign ? <th>Actions</th> : null}</tr></thead>
                <tbody>{leads.map((lead) => {
                  const name = leadName(lead);
                  const phone = leadPhone(lead);
                  return (
                    <tr key={lead.id}>
                      <td><span className="u"><span className={`av ${phone ? "a2" : ""}`}>{initialsFor(name)}</span><span><Link className="nm" href={`/org/leads/${lead.id}`}>{name}</Link>{phone ? <br /> : null}{phone ? <span className="sm">{phone}</span> : null}</span></span></td>
                      <td><span className={`badge ${sourceBadgeClass(lead.source)}`}>{leadDisplaySource(lead)}</span></td>
                      <td>{lead.assignedTo ? <span className="u"><span className="av a3">{initialsFor(lead.assignedTo.name)}</span><span className="nm">{lead.assignedTo.name}</span></span> : <span className="muted">Unassigned</span>}</td>
                      <td>{canChangeStatus ? <LeadStatusSelect value={lead.status} disabled={savingId === lead.id} onConfirm={(status, note) => handleAssign(lead, lead.assignedTo?.id ?? null, status, note)} /> : <StageBadge status={lead.status} />}</td>
                      {canAssign ? <td><select className="inp" style={{ width: "auto" }} value={lead.assignedTo?.id ?? ""} disabled={savingId === lead.id} onChange={(e) => handleAssign(lead, e.target.value || null)}><option value="">Unassigned</option>{assigneeOptions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></td> : null}
                    </tr>
                  );
                })}</tbody>
              </table>
              <ListPager page={page} total={listTotal} onPageChange={setPage} noun="leads" />
            </div>
          )}
        </div>
      </Reveal>
    </>
  );
}
