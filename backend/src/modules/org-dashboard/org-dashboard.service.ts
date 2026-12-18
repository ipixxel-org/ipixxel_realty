import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { JwtPayload } from '../../common/types/jwt-payload.interface';
import { OrgDashboardQueryDto } from './dto/org-dashboard-query.dto';
import {
  actorLeadOrClauses,
  canSeeAllLeads,
} from '../../common/utils/lead-scope.util';
import { FieldDef, roleField } from '../../common/utils/field-template.util';

function readTemplate(v: Prisma.JsonValue): FieldDef[] {
  return (Array.isArray(v) ? v : []) as unknown as FieldDef[];
}

function parseBudgetValue(data: unknown): number {
  if (!data || typeof data !== 'object') return 0;
  const d = data as Record<string, unknown>;
  const raw = d.budget ?? d.budgetRange ?? d.dealValue ?? d.value ?? d.amount ?? d.price;
  if (!raw) return 0;
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return 0;

  const str = raw.trim();
  const crMatch = str.match(/([0-9.]+)\s*(?:Cr|Crore)/i);
  if (crMatch) {
    return Math.round(parseFloat(crMatch[1]) * 10000000);
  }
  const lMatch = str.match(/([0-9.]+)\s*(?:L|Lakh|Lac)/i);
  if (lMatch) {
    return Math.round(parseFloat(lMatch[1]) * 100000);
  }
  const numMatch = str.match(/([0-9,]+)/);
  if (numMatch) {
    const parsed = parseInt(numMatch[1].replace(/,/g, ''), 10);
    return isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

@Injectable()
export class OrgDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboard(orgId: string, actor: JwtPayload, query: OrgDashboardQueryDto) {
    const period = query.period ?? '30d';
    const now = new Date();

    let startDate: Date | null = null;
    let prevStartDate: Date | null = null;

    if (period === 'today') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      prevStartDate = new Date(startDate.getTime() - 24 * 60 * 60 * 1000);
    } else if (period === '7d') {
      startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      prevStartDate = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    } else if (period === '30d') {
      startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      prevStartDate = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    } else if (period === '90d') {
      startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      prevStartDate = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
    }

    const seeAllLeads = canSeeAllLeads(actor.roles);
    const leadWhere: Prisma.LeadWhereInput = { orgId };
    const callWhere: Prisma.CallLogWhereInput = { orgId };

    if (!seeAllLeads) {
      leadWhere.OR = await actorLeadOrClauses(this.prisma, orgId, actor.sub, actor.roles);
      callWhere.agentId = actor.sub;
    }

    if (query.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: query.projectId, orgId },
        select: { name: true, marketing: true },
      });
      const landingPageId =
        project?.marketing &&
        typeof (project.marketing as Record<string, unknown>).landingPageId ===
          'string'
          ? ((project.marketing as Record<string, unknown>).landingPageId as string)
          : null;
      const projectOr: Prisma.LeadWhereInput[] = [{ projectId: query.projectId }];
      if (landingPageId) projectOr.push({ landingPageId });
      if (project?.name) {
        projectOr.push({ data: { path: ['project'], equals: project.name } });
      }
      leadWhere.AND = [...(Array.isArray(leadWhere.AND) ? leadWhere.AND : []), { OR: projectOr }];
    }
    if (query.userId) {
      leadWhere.assignedToId = query.userId;
      callWhere.agentId = query.userId;
    }

    const currentLeadWhere: Prisma.LeadWhereInput = { ...leadWhere };
    if (startDate) {
      currentLeadWhere.createdAt = { gte: startDate };
    }

    const prevLeadWhere: Prisma.LeadWhereInput = { ...leadWhere };
    if (startDate && prevStartDate) {
      prevLeadWhere.createdAt = { gte: prevStartDate, lt: startDate };
    }

    const currentCallWhere: Prisma.CallLogWhereInput = { ...callWhere };
    if (startDate) {
      currentCallWhere.createdAt = { gte: startDate };
    }

    const [
      leads,
      prevLeadsCount,
      callStats,
      activityEvents,
      orgProjects,
      orgAgents,
    ] = await Promise.all([
      this.prisma.lead.findMany({
        where: currentLeadWhere,
        select: {
          id: true,
          status: true,
          data: true,
          projectId: true,
          landingPageId: true,
          assignedToId: true,
          createdAt: true,
        },
      }),
      this.prisma.lead.count({ where: prevLeadWhere }),
      this.prisma.callLog.groupBy({
        by: ['outcome'],
        where: currentCallWhere,
        _count: { _all: true },
        _sum: { durationSeconds: true },
      }),
      this.prisma.activityEvent.findMany({
        where: { orgId, ...(!seeAllLeads ? { agentId: actor.sub } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, type: true, text: true, createdAt: true },
      }),
      this.prisma.project.findMany({
        where: {
          orgId,
          ...(!seeAllLeads
            ? {
                OR: [
                  { managerId: actor.sub },
                  { salesAgents: { some: { userId: actor.sub } } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          name: true,
          status: true,
          location: true,
          priceMin: true,
          priceMax: true,
          currency: true,
          possession: true,
          reraId: true,
          coverImageUrl: true,
          marketing: true,
          unitFieldTemplate: true,
          unitTypes: {
            select: {
              id: true,
              name: true,
              totalUnits: true,
              fieldDefaults: true,
            },
          },
          units: {
            select: {
              id: true,
              configuration: true,
              status: true,
              price: true,
            },
          },
        },
      }),
      this.prisma.user.findMany({
        where: { orgId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          userRoles: { select: { role: { select: { key: true, name: true } } } },
        },
      }),
    ]);

    const totalLeads = leads.length;
    const periodChangePercent =
      prevLeadsCount > 0
        ? Math.round(((totalLeads - prevLeadsCount) / prevLeadsCount) * 100)
        : totalLeads > 0
        ? 100
        : 0;

    const statusCounts: Record<string, number> = {
      new: 0,
      contacted: 0,
      follow_up: 0,
      site_visit: 0,
      negotiation: 0,
      won: 0,
      lost: 0,
    };

    let wonRevenue = 0;
    let activePipelineRevenue = 0;

    for (const l of leads) {
      const st = l.status as string;
      statusCounts[st] = (statusCounts[st] ?? 0) + 1;

      const val = parseBudgetValue(l.data);
      if (st === 'won') {
        wonRevenue += val;
      } else if (st !== 'lost') {
        activePipelineRevenue += val;
      }
    }

    const wonLeads = statusCounts['won'] ?? 0;
    const conversionRate =
      totalLeads > 0 ? parseFloat(((wonLeads / totalLeads) * 100).toFixed(1)) : 0;

    const callsMade = callStats.reduce((sum, r) => sum + r._count._all, 0);
    const outcomeMap = new Map(
      callStats.map((r) => [r.outcome, { count: r._count._all, secs: r._sum.durationSeconds ?? 0 }]),
    );
    const connectedCalls =
      (outcomeMap.get('connected')?.count ?? 0) + (outcomeMap.get('booked_visit')?.count ?? 0);
    const callConnectRate =
      callsMade > 0 ? parseFloat(((connectedCalls / callsMade) * 100).toFixed(1)) : 0;
    const totalTalkTimeSeconds = callStats.reduce(
      (sum, r) => sum + (r._sum.durationSeconds ?? 0),
      0,
    );

    const siteVisitsBooked =
      (statusCounts['site_visit'] ?? 0) +
      (statusCounts['negotiation'] ?? 0) +
      (statusCounts['won'] ?? 0);

    const projectMap = new Map(orgProjects.map((p) => [p.id, p.name]));
    const projectStatsMap = new Map<
      string,
      { projectId: string; projectName: string; leadsCount: number; wonCount: number; revenue: number }
    >();

    for (const p of orgProjects) {
      projectStatsMap.set(p.id, {
        projectId: p.id,
        projectName: p.name,
        leadsCount: 0,
        wonCount: 0,
        revenue: 0,
      });
    }

    const landingPageToProject = new Map<string, string>();
    const nameToProject = new Map<string, string>();
    for (const p of orgProjects) {
      const lpId = (p.marketing as Record<string, unknown> | null)?.landingPageId;
      if (typeof lpId === 'string' && lpId) landingPageToProject.set(lpId, p.id);
      nameToProject.set(p.name.toLowerCase(), p.id);
    }

    for (const l of leads) {
      let resolvedProjectId = l.projectId;
      if (!resolvedProjectId && l.landingPageId) {
        resolvedProjectId = landingPageToProject.get(l.landingPageId) ?? null;
      }
      if (!resolvedProjectId) {
        const named =
          typeof (l.data as Record<string, unknown> | null)?.project === 'string'
            ? String((l.data as Record<string, unknown>).project).trim().toLowerCase()
            : '';
        if (named) resolvedProjectId = nameToProject.get(named) ?? null;
      }
      if (!resolvedProjectId && orgProjects.length === 1) {
        resolvedProjectId = orgProjects[0].id;
      }
      if (!resolvedProjectId) {
        const genKey = 'unassigned_general';
        const existing = projectStatsMap.get(genKey) ?? {
          projectId: genKey,
          projectName: 'Website / General Enquiries',
          leadsCount: 0,
          wonCount: 0,
          revenue: 0,
        };
        existing.leadsCount += 1;
        if (l.status === 'won') {
          existing.wonCount += 1;
          existing.revenue += parseBudgetValue(l.data);
        }
        projectStatsMap.set(genKey, existing);
        continue;
      }
      const projName = projectMap.get(resolvedProjectId) ?? 'Unknown Project';
      const existing = projectStatsMap.get(resolvedProjectId) ?? {
        projectId: resolvedProjectId,
        projectName: projName,
        leadsCount: 0,
        wonCount: 0,
        revenue: 0,
      };
      existing.leadsCount += 1;
      if (l.status === 'won') {
        existing.wonCount += 1;
        existing.revenue += parseBudgetValue(l.data);
      }
      projectStatsMap.set(resolvedProjectId, existing);
    }

    const agentMap = new Map(orgAgents.map((a) => [a.id, a]));
    const agentStatsMap = new Map<
      string,
      {
        userId: string;
        name: string;
        email: string;
        role: string;
        leadsCount: number;
        wonCount: number;
        revenue: number;
        callsCount: number;
        conversionRate: number;
      }
    >();

    for (const l of leads) {
      if (!l.assignedToId) continue;
      const userObj = agentMap.get(l.assignedToId);
      if (!userObj) continue;
      const name = [userObj.firstName, userObj.lastName].filter(Boolean).join(' ') || userObj.email;
      const roleStr = userObj.userRoles[0]?.role.name ?? 'Member';

      const existing = agentStatsMap.get(l.assignedToId) ?? {
        userId: l.assignedToId,
        name,
        email: userObj.email,
        role: roleStr,
        leadsCount: 0,
        wonCount: 0,
        revenue: 0,
        callsCount: 0,
        conversionRate: 0,
      };
      existing.leadsCount += 1;
      if (l.status === 'won') {
        existing.wonCount += 1;
        existing.revenue += parseBudgetValue(l.data);
      }
      agentStatsMap.set(l.assignedToId, existing);
    }

    for (const [userId, stat] of agentStatsMap) {
      stat.conversionRate =
        stat.leadsCount > 0 ? parseFloat(((stat.wonCount / stat.leadsCount) * 100).toFixed(1)) : 0;
    }

    let totalInventoryUnits = 0;
    let totalUnitsAvailable = 0;
    let totalUnitsBooked = 0;
    let totalUnitsHeld = 0;
    let inventoryValueAvailable = 0;
    let inventoryValueSold = 0;

    const projectSummaries = orgProjects.map((p) => {
      let pTotalPlanned = 0;
      let pUnitsCreated = 0;
      let pAvailable = 0;
      let pBooked = 0;
      let pHeld = 0;
      let pAvailValue = 0;
      let pSoldValue = 0;

      for (const ut of p.unitTypes) {
        pTotalPlanned += ut.totalUnits ?? 0;
      }

      const priceKey = roleField(readTemplate(p.unitFieldTemplate), 'price')?.key;
      for (const u of p.units) {
        pUnitsCreated += 1;
        const plannedType = p.unitTypes.find((ut) => ut.name === u.configuration);
        const plannedPrice =
          priceKey && plannedType
            ? (plannedType.fieldDefaults as Record<string, unknown>)?.[priceKey]
            : undefined;
        const uPrice = u.price ?? (typeof plannedPrice === 'number' ? plannedPrice : 0);
        if (u.status === 'available') {
          pAvailable += 1;
          pAvailValue += uPrice;
        } else if (u.status === 'booked') {
          pBooked += 1;
          pSoldValue += uPrice;
        } else if (u.status === 'held') {
          pHeld += 1;
        }
      }

      totalInventoryUnits += (pUnitsCreated > 0 ? pUnitsCreated : pTotalPlanned);
      totalUnitsAvailable += pAvailable;
      totalUnitsBooked += pBooked;
      totalUnitsHeld += pHeld;
      inventoryValueAvailable += pAvailValue;
      inventoryValueSold += pSoldValue;

      const effectiveTotal = pUnitsCreated > 0 ? pUnitsCreated : pTotalPlanned;
      const occupancyPct = effectiveTotal > 0 ? Math.round((pBooked / effectiveTotal) * 100) : 0;

      return {
        id: p.id,
        name: p.name,
        status: p.status,
        location: p.location ?? '',
        priceMin: p.priceMin,
        priceMax: p.priceMax,
        currency: p.currency ?? 'INR',
        possession: p.possession,
        reraId: p.reraId,
        coverImageUrl: p.coverImageUrl,
        totalUnitsPlanned: pTotalPlanned,
        unitsCreated: pUnitsCreated,
        unitsAvailable: pAvailable,
        unitsBooked: pBooked,
        unitsHeld: pHeld,
        occupancyPct,
        inventoryValueAvailable: pAvailValue,
        inventoryValueSold: pSoldValue,
        unitTypesCount: p.unitTypes.length,
        configurations: p.unitTypes.map((ut) => ut.name).join(', '),
      };
    });

    const primaryRole = actor.roles[0] ?? 'admin';

    return {
      role: primaryRole,
      period,
      kpis: {
        totalLeads,
        periodChangePercent,
        wonLeads,
        wonRevenue,
        activePipelineRevenue,
        conversionRate,
        totalCalls: callsMade,
        connectedCalls,
        callConnectRate,
        totalTalkTimeSeconds,
        siteVisitsBooked,
      },
      inventorySummary: {
        totalProjects: orgProjects.length,
        activeProjects: orgProjects.filter((p) => p.status === 'active').length,
        totalUnits: totalInventoryUnits,
        unitsAvailable: totalUnitsAvailable,
        unitsBooked: totalUnitsBooked,
        unitsHeld: totalUnitsHeld,
        portfolioOccupancyRate:
          totalInventoryUnits > 0
            ? Math.round((totalUnitsBooked / totalInventoryUnits) * 100)
            : 0,
        inventoryValueAvailable,
        inventoryValueSold,
        projects: projectSummaries,
      },
      pipelineBreakdown: [
        { status: 'new', label: 'New', count: statusCounts['new'] ?? 0 },
        { status: 'contacted', label: 'Contacted', count: statusCounts['contacted'] ?? 0 },
        { status: 'follow_up', label: 'Follow Up', count: statusCounts['follow_up'] ?? 0 },
        { status: 'site_visit', label: 'Site Visit', count: statusCounts['site_visit'] ?? 0 },
        { status: 'negotiation', label: 'Negotiation', count: statusCounts['negotiation'] ?? 0 },
        { status: 'won', label: 'Won / Closed', count: statusCounts['won'] ?? 0 },
        { status: 'lost', label: 'Lost', count: statusCounts['lost'] ?? 0 },
      ],
      callOutcomes: [
        { outcome: 'connected', label: 'Connected', count: outcomeMap.get('connected')?.count ?? 0 },
        { outcome: 'booked_visit', label: 'Booked Visit', count: outcomeMap.get('booked_visit')?.count ?? 0 },
        { outcome: 'callback', label: 'Callback Scheduled', count: outcomeMap.get('callback')?.count ?? 0 },
        { outcome: 'no_answer', label: 'No Answer', count: outcomeMap.get('no_answer')?.count ?? 0 },
        { outcome: 'busy', label: 'Line Busy', count: outcomeMap.get('busy')?.count ?? 0 },
        { outcome: 'missed', label: 'Missed Call', count: outcomeMap.get('missed')?.count ?? 0 },
      ],
      projectMetrics: Array.from(projectStatsMap.values()),
      agentLeaderboard: Array.from(agentStatsMap.values()),
      recentActivity: activityEvents,
    };
  }
}
