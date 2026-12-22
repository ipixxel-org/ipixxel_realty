import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgApprovedGuard } from '../../common/guards/org-approved.guard';
import {
  PermissionGuard,
  assertOrgPermission,
} from '../../common/guards/permission.guard';
import { PrismaService } from '../../database/prisma.service';
import {
  LEAD_CENTER_ACTIONS,
  PROJECT_LEAD_ACTION,
  SYSTEM_ORG_ID,
  type PermissionAction,
} from '../../common/utils/permissions.util';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { JwtPayload } from '../../common/types/jwt-payload.interface';
import { LeadsService } from './leads.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { CreateManualLeadDto } from './dto/create-manual-lead.dto';
import { ImportLeadsDto } from './dto/import-leads.dto';
import { AssignLeadDto } from './dto/assign-lead.dto';
import { ListLeadsQueryDto } from './dto/list-leads-query.dto';
import { CreateLeadNoteDto } from './dto/create-lead-note.dto';
import { UpdateLeadNextActionDto } from './dto/update-lead-next-action.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';

@Controller('org/leads')
export class LeadsController {
  constructor(
    private readonly service: LeadsService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Public lead capture. Intentionally unguarded: the published form is filled
   * by anonymous visitors. orgId is derived from landingPageId server-side.
   */
  @Post()
  createPublic(@Body() dto: CreateLeadDto, @Req() req: Request) {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    return this.service.createFromPublic(dto, clientIp);
  }

  // Leads / CRM > Add allows any lead. Projects > Add lead (the project
  // pages' "Add lead") allows a lead tied to a project — checked here because
  // the needed permission depends on the body.
  @UseGuards(JwtAuthGuard, OrgApprovedGuard)
  @Post('manual')
  async createManual(@CurrentUser() user: JwtPayload, @Body() dto: CreateManualLeadDto) {
    try {
      await assertOrgPermission(this.prisma, user, 'crm', 'add', false);
    } catch (crmError) {
      if (!dto.projectId) throw crmError;
      await assertOrgPermission(this.prisma, user, 'projects', PROJECT_LEAD_ACTION, true);
    }
    return this.service.createFromCrm(user.orgId as string, user, dto);
  }

  /**
   * Bulk lead import from a CSV parsed client-side. Same permission as a
   * manual lead; rows are validated individually and invalid ones skipped.
   */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'add')
  @Post('import')
  importCsv(@CurrentUser() user: JwtPayload, @Body() dto: ImportLeadsDto) {
    return this.service.importFromCsv(user.orgId as string, user, dto);
  }

  /**
   * Lead inbox. Open to any approved org member; the service scopes the rows
   * by role (admin = all, manager/sales = assigned/project-scoped only).
   */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListLeadsQueryDto,
  ) {
    return this.service.list(user.orgId as string, user, query);
  }

  /**
   * The org's temperature options (Settings > Project Catalogs) for the Lead
   * Center filter. Read-only, under the CRM pill — sales users need not have
   * the Projects pill to filter by temperature.
   */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Get('temperature-options')
  listTemperatureOptions(@CurrentUser() user: JwtPayload) {
    return this.service.listTemperatureOptions(user.orgId as string);
  }

  /**
   * Org members eligible as assignees, for the Assigned To dropdown (Lead
   * Center > Assign) and the lead edit form (Edit). Must be before :id to
   * avoid route collision.
   */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Get('assignable')
  async listAssignableUsers(@CurrentUser() user: JwtPayload) {
    await this.requireAnyLeadAction(user, [LEAD_CENTER_ACTIONS.assign, 'edit']);
    return this.service.listAssignableUsers(user.orgId as string);
  }

  /** Resubmission audit trail: what each repeat form submission changed. */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Get(':id/submission-history')
  getSubmissionHistory(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.service.getSubmissionHistory(user.orgId as string, id, user);
  }

  /** The caller opened the Audit panel: clear their own Audit badge. */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Post(':id/submission-history/seen')
  markAuditSeen(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.service.markAuditSeen(user.orgId as string, id, user);
  }

  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Get(':id')
  getById(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.service.getById(user.orgId as string, id, user);
  }

  /**
   * Full lead edit form. Persists the structured contact / requirement /
   * source / consent fields. Pipeline status is not accepted here — it keeps
   * its own note-required path (`PATCH :id/assign`).
   *
   * Lead Center pills, by what actually changes: the lead type needs Status,
   * a new assignee needs Assign, anything else needs Edit. A form that sends
   * the unchanged lead type / assignee back needs nothing extra for them.
   */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Patch(':id')
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateLeadDto,
  ) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId as string },
      select: { assignedToId: true, temperature: true, projectId: true },
    });
    // Missing lead: the service answers 404.
    if (lead) {
      const sent = (key: keyof UpdateLeadDto) => dto[key] !== undefined;
      const changes = (key: 'assignedToId' | 'temperature' | 'projectId') =>
        sent(key) && (dto[key] ?? null) !== (lead[key] ?? null);
      const otherFields = (Object.keys(dto) as Array<keyof UpdateLeadDto>).filter(
        (key) => sent(key) && key !== 'temperature' && key !== 'assignedToId',
      );
      if (otherFields.length > 0) await this.requireLeadAction(user, 'edit');
      if (changes('temperature')) {
        await this.requireLeadAction(user, LEAD_CENTER_ACTIONS.status);
      }
      if (changes('assignedToId')) {
        if (!(await this.canLeadAction(user, LEAD_CENTER_ACTIONS.assign))) {
          // A project change moves the lead to the new project's default
          // owner (its manager): part of Edit. Let the server pick that
          // owner rather than accept a chosen one.
          if (!changes('projectId')) {
            throw new ForbiddenException(LEAD_ACTION_DENIED.assign);
          }
          dto.assignedToId = undefined;
        }
      }
      if (otherFields.length === 0 && !changes('temperature') && !changes('assignedToId')) {
        await this.requireAnyLeadAction(user, ['edit', LEAD_CENTER_ACTIONS.status]);
      }
    }
    return this.service.update(user.orgId as string, id, user, dto);
  }

  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'add')
  @Post(':id/notes')
  addNote(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreateLeadNoteDto,
  ) {
    return this.service.addNote(user.orgId as string, id, user, dto);
  }

  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'edit')
  @Patch(':id/next-action')
  updateNextAction(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateLeadNextActionDto,
  ) {
    return this.service.updateNextAction(user.orgId as string, id, user, dto);
  }

  /**
   * (Re)assign a lead to an org member and/or move its stage. A new assignee
   * needs Lead Center > Assign, a new status Lead Center > Status. (Changing
   * only the status sends the current assignee back, which needs nothing.)
   */
  @UseGuards(JwtAuthGuard, OrgApprovedGuard, PermissionGuard)
  @RequirePermission('crm', 'view')
  @Patch(':id/assign')
  async assign(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AssignLeadDto,
  ) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId as string },
      select: { assignedToId: true, status: true },
    });
    // Missing lead: the service answers 404.
    if (lead) {
      // The service sets the assignee to what's sent: leaving it out unassigns.
      const newAssignee = (dto.assignedToId ?? null) !== lead.assignedToId;
      const newStatus = !!dto.status && dto.status !== lead.status;
      if (newAssignee) await this.requireLeadAction(user, LEAD_CENTER_ACTIONS.assign);
      if (newStatus) await this.requireLeadAction(user, LEAD_CENTER_ACTIONS.status);
      if (!newAssignee && !newStatus) {
        await this.requireAnyLeadAction(user, [
          LEAD_CENTER_ACTIONS.assign,
          LEAD_CENTER_ACTIONS.status,
          'edit',
        ]);
      }
    }
    return this.service.assign(user.orgId as string, id, dto, user);
  }

  /**
   * Whether the member holds this Lead Center pill. Org admins always hold
   * View / Add / Edit; Assign and Status follow Super Admin's Organisation
   * roles setting for the Admin role (as Lead Forms / Projects > Add lead do),
   * so turning them off there stops the org admin assigning leads or changing
   * their status.
   */
  private async canLeadAction(user: JwtPayload, action: PermissionAction) {
    const enforceForOrgAdmin = ORG_ADMIN_ENFORCED_LEAD_ACTIONS.has(action);
    try {
      await assertOrgPermission(this.prisma, user, 'crm', action, enforceForOrgAdmin);
      return true;
    } catch (err) {
      if (!(err instanceof ForbiddenException)) throw err;
      // Super Admin never saved a Lead Center row for the Admin role (e.g. a
      // fresh install): the org admin keeps full access, as before (the
      // client does the same when the module isn't loaded).
      if (enforceForOrgAdmin && (await this.isAdminWithoutCrmSetting(user))) {
        return true;
      }
      return false;
    }
  }

  private async isAdminWithoutCrmSetting(user: JwtPayload): Promise<boolean> {
    const member = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: { orgId: true, userRoles: { select: { role: { select: { key: true } } } } },
    });
    const isAdmin =
      member?.orgId === user.orgId &&
      member.userRoles.some((ur) => ur.role.key === 'admin');
    if (!isAdmin) return false;
    const rows = await this.prisma.roleModulePermission.findMany({
      where: {
        orgId: { in: [user.orgId as string, SYSTEM_ORG_ID] },
        moduleKey: 'crm',
        role: { key: 'admin' },
      },
      select: { moduleKey: true },
    });
    return (rows ?? []).length === 0;
  }

  private async requireLeadAction(user: JwtPayload, action: PermissionAction) {
    if (!(await this.canLeadAction(user, action))) {
      throw new ForbiddenException(
        LEAD_ACTION_DENIED[action as keyof typeof LEAD_ACTION_DENIED] ??
          "You don't have permission to edit leads.",
      );
    }
  }

  private async requireAnyLeadAction(user: JwtPayload, actions: PermissionAction[]) {
    for (const action of actions) {
      if (await this.canLeadAction(user, action)) return;
    }
    throw new ForbiddenException("You don't have permission to change this lead.");
  }
}

/** Lead Center pills Super Admin governs for the org admin too. */
const ORG_ADMIN_ENFORCED_LEAD_ACTIONS: ReadonlySet<PermissionAction> = new Set([
  LEAD_CENTER_ACTIONS.assign,
  LEAD_CENTER_ACTIONS.status,
]);

const LEAD_ACTION_DENIED = {
  assign: "You don't have permission to assign leads (Lead Center > Assign).",
  status: "You don't have permission to change a lead's status or lead type (Lead Center > Status).",
  edit: "You don't have permission to edit leads (Lead Center > Edit).",
} as const;
