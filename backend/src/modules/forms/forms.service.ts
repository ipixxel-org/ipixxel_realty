import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreateFormDto } from './dto/create-form.dto';
import { UpdateFormDto } from './dto/update-form.dto';
import {
  AGENT_ROLE_KEYS,
  MANAGER_ROLE_KEYS,
  isFormAgent,
  formAssignmentOf,
  publicFormContent,
} from '../../common/utils/form-assignment.util';
import {
  DELETE_TX_OPTIONS,
  moveLeadsToOrgAdminTx,
} from '../../common/utils/deleted-source-leads.util';

// A form row is either:
//   * owner == null  -> platform-wide (Super Admin console) form, or
//   * owner == orgId -> a specific organisation's form.
// Every query is scoped by owner so one org can never touch another's forms
// and the console can never touch org forms (and vice versa).

const FORM_SELECT = {
  id: true,
  orgId: true,
  name: true,
  content: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.LeadFormSelect;

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function contentName(content: Record<string, unknown>): string | null {
  return typeof content.name === 'string' && content.name.trim()
    ? content.name.trim().slice(0, 160)
    : null;
}

function stringifyName(content: Record<string, unknown>): string {
  return contentName(content) ?? 'Untitled Form';
}

/** Deep-copy a definition for duplication with fresh, collision-free ids. */
function cloneForCopy(content: Record<string, unknown>, name: string): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(content)) as Record<string, unknown>;
  copy.id = uid('form');
  copy.name = name;
  copy.createdAt = new Date().toISOString();
  copy.updatedAt = new Date().toISOString();
  if (copy.embed && typeof copy.embed === 'object') {
    copy.embed = { ...(copy.embed as Record<string, unknown>), id: uid('emb') };
  }
  if (Array.isArray(copy.fields)) {
    copy.fields = (copy.fields as Record<string, unknown>[]).map((field) => ({
      ...field,
      id: uid('fld'),
    }));
  }
  return copy;
}

@Injectable()
export class FormsService {
  constructor(private readonly prisma: PrismaService) {}

  list(owner: string | null) {
    return this.prisma.leadForm.findMany({
      where: { orgId: owner },
      select: FORM_SELECT,
      orderBy: { updatedAt: 'desc' },
    });
  }

  async get(owner: string | null, id: string) {
    const row = await this.prisma.leadForm.findFirst({
      where: { id, orgId: owner },
      select: FORM_SELECT,
    });
    if (!row) throw new NotFoundException('Form not found');
    return row;
  }

  /**
   * Resolve a saved form by its public embed id (no auth). Also takes the
   * row id: it's what the Embed panel's IFRAME / script code carries, so a
   * landing page button pointing at that URL can open the form in a popup.
   */
  async getPublicByEmbed(embedId: string) {
    const id = embedId.trim();
    if (!id) throw new NotFoundException('Form not found');

    const row = await this.prisma.leadForm.findFirst({
      where: {
        OR: [
          { id },
          { content: { path: ['embed', 'id'], equals: id } },
          { content: { path: ['id'], equals: id } },
        ],
      },
      select: FORM_SELECT,
      orderBy: { updatedAt: 'desc' },
    });
    if (!row) throw new NotFoundException('Form not found');
    return { ...row, content: publicFormContent(row.content) };
  }

  /**
   * People an org form's external leads can go to: active, unpaused users
   * with the Manager role (Manager dropdown), and everyone else who isn't an
   * Admin or Manager (Agents) — Sales, Telecaller and custom roles alike, the
   * same rule as a project's sales agents (isFormAgent).
   */
  async assignmentOptions(orgId: string) {
    const users = await this.prisma.user.findMany({
      where: {
        orgId,
        status: 'active',
        billingPausedAt: null,
        userRoles: { some: { role: { status: 'active' } } },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        userRoles: {
          where: { role: { status: 'active' } },
          select: { role: { select: { key: true, name: true } } },
        },
      },
      orderBy: [{ firstName: 'asc' }, { createdAt: 'asc' }],
    });
    type Row = (typeof users)[number];
    const roleIn = (u: Row, keys: readonly string[]) =>
      u.userRoles.find((ur) => keys.includes(ur.role.key))?.role ?? null;
    const keysOf = (u: Row) => u.userRoles.map((ur) => ur.role.key);
    const toOption = (u: Row, keys: readonly string[]) => {
      // Sales / Telecaller first; a custom role shows its own name.
      const role = roleIn(u, keys) ?? u.userRoles[0]?.role ?? null;
      return {
        id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
        email: u.email,
        role: role ? { key: role.key, name: role.name } : null,
      };
    };
    return {
      managers: users
        .filter((u) => roleIn(u, MANAGER_ROLE_KEYS))
        .map((u) => toOption(u, MANAGER_ROLE_KEYS)),
      agents: users
        .filter((u) => isFormAgent(keysOf(u)))
        .map((u) => toOption(u, AGENT_ROLE_KEYS)),
    };
  }

  /**
   * Keeps only a Manager / Agents of this org with the right role, so a
   * crafted request can't route leads to another org's users. Anyone not
   * eligible is dropped silently (see form-assignment.util).
   */
  private async cleanAssignment(
    owner: string | null,
    content: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!('assignment' in content)) return content;
    const { managerId, agentIds } = formAssignmentOf(content);
    if (!owner || (!managerId && agentIds.length === 0)) {
      const rest = { ...content };
      delete rest.assignment;
      return rest;
    }
    const ids = [...new Set([...(managerId ? [managerId] : []), ...agentIds])];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids }, orgId: owner },
      select: {
        id: true,
        userRoles: { select: { role: { select: { key: true, status: true } } } },
      },
    });
    // Agents are judged on their active roles (as the picker lists them).
    const activeRoleKeys = new Map(
      users.map((u) => [
        u.id,
        u.userRoles.filter((ur) => ur.role.status === 'active').map((ur) => ur.role.key),
      ]),
    );
    const roleKeys = new Map(
      users.map((u) => [u.id, u.userRoles.map((ur) => ur.role.key)]),
    );
    const hasRole = (id: string, keys: readonly string[]) =>
      (roleKeys.get(id) ?? []).some((k) => keys.includes(k));
    return {
      ...content,
      assignment: {
        managerId:
          managerId && hasRole(managerId, MANAGER_ROLE_KEYS) ? managerId : null,
        agentIds: agentIds.filter((id) => isFormAgent(activeRoleKeys.get(id) ?? [])),
      },
    };
  }

  create(owner: string | null, dto: CreateFormDto) {
    if (!dto.content || typeof dto.content !== 'object' || Array.isArray(dto.content)) {
      throw new BadRequestException('content must be a form definition object');
    }
    return this.prisma.leadForm.create({
      data: {
        orgId: owner,
        name: dto.name.trim(), // name is required on create; derived on update only
        content: dto.content as Prisma.InputJsonObject,
      },
      select: FORM_SELECT,
    });
  }

  async update(owner: string | null, id: string, dto: UpdateFormDto) {
    const row = await this.get(owner, id);
    const content = dto.content
      ? await this.cleanAssignment(owner, dto.content as Record<string, unknown>)
      : (row.content as Record<string, unknown>);
    const data: Prisma.LeadFormUpdateInput = { content: content as Prisma.InputJsonObject };
    if (dto.name) {
      data.name = dto.name.trim();
    } else if (dto.content) {
      // Name is denormalised for listing — keep it in sync with the editor's
      // renamed definition when only content changed.
      data.name = stringifyName(content);
    }
    const saved = await this.prisma.leadForm.update({
      where: { id },
      data,
      select: FORM_SELECT,
    });
    if (owner && dto.content) {
      const before = formAssignmentOf(row.content);
      const after = formAssignmentOf(content);
      await this.moveLeadsToNewManager(
        owner,
        id,
        before.managerId,
        after.managerId,
        before.agentIds,
        after.agentIds,
      );
    }
    return saved;
  }

  /**
   * When a form with a Manager is saved, its external leads that are still with the
   * default owner (the org admin, the previous Manager, or nobody) move to the
   * new Manager, or back to the org admin when the Manager is removed. Leads
   * held by an Agent taken off the form go the same way, so Lead Center's
   * Assigned To never shows someone no longer on the form; leads of Agents
   * still on the form keep their Agent. Only embed-form leads with no
   * project: project leads follow the project's team.
   */
  private async moveLeadsToNewManager(
    orgId: string,
    formId: string,
    oldManagerId: string | null,
    newManagerId: string | null,
    oldAgentIds: string[] = [],
    newAgentIds: string[] = [],
  ) {
    // Also runs on a re-save with the same Manager / Agents, so leads that
    // came in before they were set (or are still with someone removed
    // earlier) catch up. A form that never had a team is left alone.
    const removedAgentIds = oldAgentIds.filter((a) => !newAgentIds.includes(a));
    if (
      !oldManagerId &&
      !newManagerId &&
      removedAgentIds.length === 0 &&
      newAgentIds.length === 0
    ) {
      return;
    }
    const [admins, newManager] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          orgId,
          status: 'active',
          userRoles: { some: { role: { key: 'admin' } } },
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      }),
      newManagerId
        ? this.prisma.user.findFirst({
            where: {
              id: newManagerId,
              orgId,
              status: 'active',
              billingPausedAt: null,
            },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    // Same default as a new lead: the Manager, else the first org admin.
    const target = newManager?.id ?? admins[0]?.id ?? null;
    if (!target) return;
    // With Agents on the form, Lead Center offers only the form's team, so a
    // lead held by anyone outside it (a removed Agent, a former Manager) goes
    // to the target. With no Agents the org-wide list is offered, so only the
    // default owners and the people just taken off the form are moved.
    const held: Prisma.LeadWhereInput =
      newAgentIds.length > 0
        ? {
            OR: [
              { assignedToId: null },
              {
                assignedToId: {
                  notIn: [...new Set([target, ...newAgentIds])],
                },
              },
            ],
          }
        : {
            OR: [
              { assignedToId: null },
              {
                assignedToId: {
                  in: [
                    ...new Set([
                      ...admins.map((a) => a.id),
                      ...(oldManagerId ? [oldManagerId] : []),
                      ...removedAgentIds,
                    ]),
                  ].filter((uid) => uid !== target),
                },
              },
            ],
          };
    await this.prisma.lead.updateMany({
      where: {
        orgId,
        projectId: null,
        data: { path: ['embedFormId'], equals: formId },
        // A deleted project's leads stay where the org admin put them.
        deletedProjectName: null,
        ...held,
      },
      data: { assignedToId: target },
    });
  }

  /**
   * Deletes a form. An org form's existing leads stay and go to the org admin
   * with their status, lead type and history as they were. Leads with a
   * project keep following the project's team.
   */
  async remove(owner: string | null, id: string, actorId?: string) {
    const form = await this.get(owner, id);
    if (!owner) {
      await this.prisma.leadForm.delete({ where: { id } });
      return { deleted: true };
    }
    await this.prisma.$transaction(async (tx) => {
      const ofForm: Prisma.LeadWhereInput = {
        orgId: owner,
        data: { path: ['embedFormId'], equals: id },
      };
      // The website's project name goes with the form: keep the current one
      // on its leads, which is what Lead Center shows from now on.
      const site = await tx.formEmbedDomain.findFirst({
        where: { formId: id },
        select: { projectName: true },
      });
      if (site) {
        await tx.lead.updateMany({
          where: ofForm,
          data: { embedProjectName: site.projectName?.trim() || null },
        });
      }
      const leads = await tx.lead.findMany({
        where: { ...ofForm, projectId: null, deletedProjectName: null },
        select: { id: true, assignedToId: true },
      });
      await moveLeadsToOrgAdminTx(tx, {
        orgId: owner,
        leads,
        mark: { deletedFormName: form.name },
        reason: `Form "${form.name}" deleted`,
        actorId,
      });
      await tx.leadForm.delete({ where: { id } });
    }, DELETE_TX_OPTIONS);
    return { deleted: true };
  }

  async duplicate(owner: string | null, id: string) {
    const row = await this.get(owner, id);
    const src = row.content as Record<string, unknown>;
    const copyName = `${(contentName(src) ?? row.name).slice(0, 140)} (copy)`;
    return this.prisma.leadForm.create({
      data: {
        orgId: owner,
        name: copyName,
        content: cloneForCopy(src, copyName) as Prisma.InputJsonObject,
      },
      select: FORM_SELECT,
    });
  }
}