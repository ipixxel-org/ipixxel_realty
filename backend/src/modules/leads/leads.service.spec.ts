import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { LeadsService } from './leads.service';
import { PrismaService } from '../../database/prisma.service';
import type { JwtPayload } from '../../common/types/jwt-payload.interface';
import { signEmbedToken } from '../../common/utils/form-embed.util';
import { plainToInstance } from 'class-transformer';
import { UpdateLeadDto } from './dto/update-lead.dto';

function actor(overrides: Partial<JwtPayload> = {}): JwtPayload {
  return { sub: 'user-1', orgId: 'org-1', roles: ['admin'], ...overrides };
}

describe('LeadsService', () => {
  let service: LeadsService;
  let prisma: {
    lead: {
      findMany: jest.Mock;
      count: jest.Mock;
      groupBy: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    landingPage: { findUnique: jest.Mock; findFirst: jest.Mock };
    template: { findUnique: jest.Mock; findFirst: jest.Mock };
    project: { findMany: jest.Mock; findFirst: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    projectSalesAgent: { findMany: jest.Mock; findFirst: jest.Mock };
    unit: { findFirst: jest.Mock };
    user: { findFirst: jest.Mock; findMany: jest.Mock };
    roleModulePermission: { findMany: jest.Mock };
    userModulePermission: { findMany: jest.Mock };
    activityEvent: { create: jest.Mock };
    leadSubmission: { create: jest.Mock; findMany: jest.Mock };
    leadAuditView: { findUnique: jest.Mock; upsert: jest.Mock };
    orgLeadTemperatureRule: { findUnique: jest.Mock };
    leadForm?: { findMany: jest.Mock; findUnique?: jest.Mock };
    formEmbedDomain?: { findMany?: jest.Mock; findFirst: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      lead: {
        findMany: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      landingPage: { findUnique: jest.fn(), findFirst: jest.fn() },
      template: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null) },
      project: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      projectSalesAgent: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
      },
      unit: { findFirst: jest.fn().mockResolvedValue(null) },
      user: { findFirst: jest.fn(), findMany: jest.fn() },
      roleModulePermission: { findMany: jest.fn().mockResolvedValue([]) },
      userModulePermission: { findMany: jest.fn().mockResolvedValue([]) },
      activityEvent: { create: jest.fn().mockResolvedValue({}) },
      leadSubmission: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
      },
      leadAuditView: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
      },
      orgLeadTemperatureRule: { findUnique: jest.fn().mockResolvedValue(null) },
      leadForm: { findMany: jest.fn().mockResolvedValue([]) },
      formEmbedDomain: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      // Interactive transactions run the callback against the same mock.
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [LeadsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<LeadsService>(LeadsService);
  });

  describe('list', () => {
    it('admin sees every lead in the org', async () => {
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.count.mockResolvedValue(0);

      await service.list('org-1', actor());

      expect(prisma.lead.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { orgId: 'org-1' },
        }),
      );
    });

    it('filters by the lead type the telecaller picked', async () => {
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.count.mockResolvedValue(0);

      await service.list('org-1', actor(), { temperature: 'hot' });
      expect(prisma.lead.findMany.mock.calls[0][0].where).toEqual({
        AND: [{ orgId: 'org-1' }, { temperature: 'hot' }],
      });

      await service.list('org-1', actor(), { temperature: 'vip' });
      expect(prisma.lead.findMany.mock.calls[1][0].where).toEqual({
        AND: [{ orgId: 'org-1' }, { temperature: 'vip' }],
      });
    });

    it('filters "New" to leads with no lead type picked', async () => {
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.count.mockResolvedValue(0);

      await service.list('org-1', actor(), { temperature: '__new' });
      expect(prisma.lead.findMany.mock.calls[0][0].where).toEqual({
        AND: [
          { orgId: 'org-1' },
          { OR: [{ temperature: null }, { temperature: '' }] },
        ],
      });
    });

    it('lists every configured lead type, in order', async () => {
      prisma.orgLeadTemperatureRule.findUnique.mockResolvedValue({
        hotFrom: null,
        warmFrom: null,
        coldFrom: null,
        tiers: [
          { id: 'hot', label: 'Hot Lead', icon: '🔥', iconUrl: null, from: null, to: null },
          { id: 'vip', label: 'VIP', icon: null, iconUrl: 'https://x/vip.png', from: null, to: null },
        ],
      });

      const options = await service.listTemperatureOptions('org-1');

      expect(options.map((o) => [o.id, o.label])).toEqual([
        ['hot', 'Hot Lead'],
        ['vip', 'VIP'],
      ]);
    });

    it('falls back to Hot / Warm / Cold when nothing is configured', async () => {
      prisma.orgLeadTemperatureRule.findUnique.mockResolvedValue(null);

      const options = await service.listTemperatureOptions('org-1');

      expect(options.map((o) => o.id)).toEqual(['hot', 'warm', 'cold']);
    });

    it('sales user only sees leads assigned to them', async () => {
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.count.mockResolvedValue(0);

      await service.list('org-1', actor({ roles: ['sales'], sub: 'sales-9' }));

      // Sales users get an AND with OR: (assignedToId == actor OR projectId in [...])
      const call = prisma.lead.findMany.mock.calls[0][0];
      expect(call.where).toEqual(
        expect.objectContaining({
          AND: expect.arrayContaining([
            { orgId: 'org-1' },
            { OR: [{ assignedToId: 'sales-9' }] },
          ]),
        }),
      );
    });

    it('manager user sees leads assigned to them, and the manual ones they handed off', async () => {
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.count.mockResolvedValue(0);
      // A manual lead and an external-form lead, both handed to an agent:
      // only the manual one stays visible through the hand-off rule (a form
      // lead is visible only while they manage that form).
      (prisma.activityEvent as unknown as { findMany: jest.Mock }).findMany = jest
        .fn()
        .mockResolvedValue([
          { lead: { id: 'manual-1', projectId: null, landingPageId: null, data: {} } },
          {
            lead: {
              id: 'form-lead-1',
              projectId: null,
              landingPageId: null,
              data: { embedFormId: 'form-9' },
            },
          },
        ]);

      await service.list('org-1', actor({ roles: ['manager'], sub: 'mgr-2' }));

      const call = prisma.lead.findMany.mock.calls[0][0];
      expect(call.where).toEqual(
        expect.objectContaining({
          AND: expect.arrayContaining([
            { orgId: 'org-1' },
            { OR: [{ assignedToId: 'mgr-2' }, { id: { in: ['manual-1'] } }] },
          ]),
        }),
      );
    });

    it('sales user sees leads on projects they are assigned to', async () => {
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.count.mockResolvedValue(0);
      prisma.project.findMany.mockResolvedValue([]);
      prisma.projectSalesAgent.findMany.mockResolvedValue([{ projectId: 'proj-5' }]);

      await service.list('org-1', actor({ roles: ['sales'], sub: 'sales-9' }));

      expect(prisma.projectSalesAgent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'sales-9', project: { orgId: 'org-1' } },
        }),
      );

      const call = prisma.lead.findMany.mock.calls[0][0];
      const andClauses = call.where.AND;
      const orClause = andClauses.find((c: any) => Array.isArray(c.OR));
      // Project-agent visibility is scoped to leads with no individual
      // assignee — an explicit lead assignment overrides it.
      expect(orClause.OR).toEqual([
        { assignedToId: 'sales-9' },
        { assignedToId: null, projectId: { in: ['proj-5'] } },
      ]);
    });

    it('gives external embed leads their outside page, and nobody else one', async () => {
      const row = (over: Record<string, unknown>) => ({
        id: 'l',
        orgId: 'org-1',
        formName: 'Site visit',
        source: 'website',
        status: 'new',
        createdAt: new Date(),
        assignedTo: null,
        project: null,
        ...over,
      });
      prisma.lead.findMany.mockResolvedValue([
        row({
          id: 'new',
          referrer: 'https://abc.com/index.html',
          data: { embedFormId: 'f', captureChannel: 'external_embed', embedHost: 'abc.com' },
        }),
        // Before pages were recorded: only the website.
        row({
          id: 'old',
          landingPageUrl: 'https://app.test/embed/form/f',
          referrer: null,
          data: { embedFormId: 'f', captureChannel: 'external_embed', embedHost: 'abc.com' },
        }),
        row({ id: 'hosted', referrer: 'https://google.com/', data: { captureChannel: 'hosted_form' } }),
      ]);
      prisma.lead.count.mockResolvedValue(3);

      const result = await service.list('org-1', actor());
      const byId = Object.fromEntries(result.data.map((l) => [l.id, l.externalPage]));
      expect(byId).toEqual({
        new: 'https://abc.com/index.html',
        old: 'https://abc.com/',
        hosted: null,
      });
    });

    it("shows the website's current project name, so a rename updates earlier leads", async () => {
      const row = (id: string, data: unknown, embedProjectName: string | null) => ({
        id,
        orgId: 'org-1',
        status: 'new',
        createdAt: new Date(),
        assignedTo: null,
        project: null,
        projectId: null,
        embedProjectName,
        data,
      });
      prisma.lead.findMany.mockResolvedValue([
        row('renamed', { embedFormId: 'form-a' }, 'Old name'),
        row('cleared', { embedFormId: 'form-b' }, 'Old name'),
        row('site-gone', { embedFormId: 'form-c' }, 'Kept name'),
      ]);
      prisma.lead.count.mockResolvedValue(3);
      (prisma as unknown as { formEmbedDomain: { findMany: jest.Mock } }).formEmbedDomain.findMany =
        jest.fn().mockResolvedValue([
          { formId: 'form-a', projectName: 'Saritha Serena' },
          { formId: 'form-b', projectName: null },
        ]);

      const result = await service.list('org-1', actor());
      const byId = Object.fromEntries(result.data.map((l) => [l.id, l.embedProjectName]));
      expect(byId).toEqual({
        renamed: 'Saritha Serena',
        cleared: null,
        'site-gone': 'Kept name',
      });
    });

    it("offers an external lead's form Agents, and only the current assignee without them", async () => {
      const row = (id: string, data: unknown, projectId: string | null = null) => ({
        id,
        orgId: 'org-1',
        status: 'new',
        createdAt: new Date(),
        assignedTo: null,
        project: null,
        projectId,
        data,
      });
      prisma.lead.findMany.mockResolvedValue([
        row('team', { embedFormId: 'form-team' }),
        row('no-team', { embedFormId: 'form-empty' }),
        row('plain', {}),
      ]);
      prisma.lead.count.mockResolvedValue(3);
      prisma.leadForm!.findMany.mockResolvedValue([
        { id: 'form-team', content: { assignment: { managerId: 'mgr-1', agentIds: ['ag-1', 'ag-gone'] } } },
        { id: 'form-empty', content: {} },
      ]);
      // 'ag-gone' is no longer active, so the query doesn't return it.
      const roles = (key: string) => [{ role: { key, name: key === 'sales' ? 'Sales' : 'Manager' } }];
      prisma.user.findMany.mockResolvedValue([
        { id: 'mgr-1', firstName: 'Rohit', lastName: 'Kumar', email: 'r@x.com', userRoles: roles('manager') },
        { id: 'ag-1', firstName: 'Aman', lastName: 'Verma', email: 'a@x.com', userRoles: roles('sales') },
      ]);

      const result = await service.list('org-1', actor());
      const byId = Object.fromEntries(result.data.map((l) => [l.id, l.assignableAgents]));
      expect(byId).toEqual({
        // The form's Agents only, as for project leads: the Manager is listed
        // by the client only while they are the lead's assignee.
        team: [
          { id: 'ag-1', name: 'Aman Verma', role: { key: 'sales', name: 'Sales' } },
        ],
        // No Agents: an empty list, as for a project with no sales agents.
        'no-team': [],
        // No project, unit or form: the org-wide list.
        plain: null,
      });
    });

    it("gives a deleted project's lead moved to a standalone unit that unit's team", async () => {
      prisma.lead.findMany.mockResolvedValue([
        { id: 'l1', orgId: 'org-1', status: 'new', createdAt: new Date(), assignedTo: null, project: null, projectId: null, deletedProjectName: 'Saritha', data: { unitId: 'unit-1' } },
      ]);
      prisma.lead.count.mockResolvedValue(1);
      Object.assign(prisma, {
        unit: { ...prisma.unit, findMany: jest.fn().mockResolvedValue([{ id: 'unit-1', unitNo: 'C-209', configuration: 'Villas' }]) },
        user: { ...prisma.user, findMany: jest.fn().mockResolvedValue([]) },
        unitSalesAgent: { findMany: jest.fn().mockResolvedValue([]) },
      });
      const result = await service.list('org-1', actor());
      expect(result.data[0].standaloneUnit).toEqual({ id: 'unit-1', label: 'Villas · C-209' });
      expect(result.data[0].assignableAgents).toEqual([]);
    });

    it('offers every active non-manager user once the project / form was deleted, lead view permission or not', async () => {
      const row = (id: string, extra: object) => ({
        id, orgId: 'org-1', status: 'won', temperature: 'hot', createdAt: new Date(), assignedTo: null, project: null, projectId: null, data: {}, ...extra,
      });
      prisma.lead.findMany.mockResolvedValue([
        row('project-gone', { deletedProjectName: 'Saritha' }),
        row('form-gone', { deletedFormName: 'Get Price', data: { embedFormId: 'form-gone' } }),
        row('moved-on', { deletedProjectName: 'Saritha', projectId: 'proj-1' }),
        row('manual', {}),
      ]);
      prisma.lead.count.mockResolvedValue(4);
      const u = (id: string, key: string, status = 'active') => ({
        id, firstName: id, lastName: null, email: `${id}@x.com`, userRoles: [{ role: { key, name: key, status } }],
      });
      prisma.user.findMany.mockResolvedValue([
        u('boss', 'admin'), u('mgr', 'manager'), u('ravi', 'sales'), u('noview', 'custom'), u('off', 'custom2', 'inactive'),
      ]);

      const result = await service.list('org-1', actor());
      const byId = Object.fromEntries(result.data.map((l) => [l.id, l]));
      const everyone = [
        { id: 'ravi', name: 'ravi', role: { key: 'sales', name: 'sales' } },
        { id: 'noview', name: 'noview', role: { key: 'custom', name: 'custom' } },
      ];
      expect(byId['project-gone'].assignableAgents).toEqual(everyone);
      expect(byId['project-gone']).toMatchObject({ deletedProjectName: 'Saritha', status: 'won', temperature: 'hot' });
      expect(byId['form-gone'].assignableAgents).toEqual(everyone);
      expect(byId['moved-on'].assignableAgents).toEqual([]);
      expect(byId['moved-on'].deletedProjectName).toBeNull();
      expect(byId['manual'].assignableAgents).toBeNull();
    });

    it("offers a form Agent with a custom role (made under Roles & permissions), never an Admin", async () => {
      prisma.lead.findMany.mockResolvedValue([
        { id: 'team', orgId: 'org-1', status: 'new', createdAt: new Date(), assignedTo: null, project: null, projectId: null, data: { embedFormId: 'form-team' } },
      ]);
      prisma.lead.count.mockResolvedValue(1);
      prisma.leadForm!.findMany.mockResolvedValue([
        { id: 'form-team', content: { assignment: { managerId: null, agentIds: ['xyz-1', 'admin-1'] } } },
      ]);
      prisma.user.findMany.mockResolvedValue([
        { id: 'xyz-1', firstName: 'Neha', lastName: null, email: 'n@x.com', userRoles: [{ role: { key: 'xyz', name: 'xyz' } }] },
        { id: 'admin-1', firstName: 'Boss', lastName: null, email: 'b@x.com', userRoles: [{ role: { key: 'admin', name: 'Admin' } }] },
      ]);

      const result = await service.list('org-1', actor());
      expect(result.data[0].assignableAgents).toEqual([
        { id: 'xyz-1', name: 'Neha', role: { key: 'xyz', name: 'xyz' } },
      ]);
    });

    it("shows the Agent's Manager under the assignee, for project and external leads only when an Agent has it", async () => {
      const assignee = (id: string, key: string) => ({
        id,
        firstName: id,
        lastName: null,
        email: `${id}@x.com`,
        userRoles: [{ role: { key, name: key } }],
      });
      const row = (id: string, projectId: string | null, data: unknown, who: ReturnType<typeof assignee> | null) => ({
        id,
        orgId: 'org-1',
        status: 'new',
        createdAt: new Date(),
        assignedToId: who?.id ?? null,
        assignedTo: who,
        project: null,
        projectId,
        data,
      });
      prisma.lead.findMany.mockResolvedValue([
        row('internal-agent', 'proj-1', {}, assignee('ag-1', 'sales')),
        row('internal-manager', 'proj-1', {}, assignee('pm-1', 'manager')),
        row('internal-admin', 'proj-1', {}, assignee('admin-1', 'admin')),
        row('internal-none', 'proj-1', {}, null),
        row('no-manager', 'proj-2', {}, assignee('ag-1', 'sales')),
        row('external-agent', null, { embedFormId: 'form-team' }, assignee('ag-2', 'telecaller')),
        row('external-manager', null, { embedFormId: 'form-team' }, assignee('fm-1', 'manager')),
        // Form whose Manager was removed: only the Agent's name shows.
        row('external-no-manager', null, { embedFormId: 'form-solo' }, assignee('ag-2', 'telecaller')),
      ]);
      prisma.lead.count.mockResolvedValue(8);
      prisma.project.findMany.mockResolvedValue([
        { id: 'proj-1', managerId: 'pm-1' },
        { id: 'proj-2', managerId: null },
      ]);
      prisma.leadForm!.findMany.mockResolvedValue([
        { id: 'form-team', content: { assignment: { managerId: 'fm-1', agentIds: ['ag-2'] } } },
        { id: 'form-solo', content: { assignment: { managerId: null, agentIds: ['ag-2'] } } },
      ]);
      prisma.user.findMany.mockResolvedValue([
        { id: 'pm-1', firstName: 'Priya', lastName: 'Shah', email: 'p@x.com' },
        { id: 'fm-1', firstName: 'Rohit', lastName: 'Kumar', email: 'r@x.com' },
      ]);

      const result = await service.list('org-1', actor());
      const byId = Object.fromEntries(
        result.data.map((l) => [l.id, l.assigneeManager?.name ?? null]),
      );
      expect(byId).toEqual({
        'internal-agent': 'Priya Shah',
        'internal-manager': null,
        'internal-admin': null,
        'internal-none': null,
        'no-manager': null,
        'external-agent': 'Rohit Kumar',
        'external-manager': null,
        'external-no-manager': null,
      });
    });

    it("shows a standalone unit's manager under its Agent", async () => {
      const agent = {
        id: 'ag-9',
        firstName: 'Subham',
        lastName: null,
        email: 's@x.com',
        userRoles: [{ role: { key: 'sales', name: 'Sales' } }],
      };
      prisma.lead.findMany.mockResolvedValue([
        { id: 'unit-lead', orgId: 'org-1', status: 'new', createdAt: new Date(), assignedToId: 'ag-9', assignedTo: agent, project: null, projectId: null, data: { unitId: 'unit-1' } },
      ]);
      prisma.lead.count.mockResolvedValue(1);
      // unit.findMany serves both the unit label and the manager lookup.
      (prisma.unit as unknown as { findMany: jest.Mock }).findMany = jest
        .fn()
        .mockResolvedValue([{ id: 'unit-1', managerId: 'um-1', unitNo: 'C-209', configuration: 'Villas' }]);
      (prisma as unknown as { unitSalesAgent: { findMany: jest.Mock } }).unitSalesAgent = {
        findMany: jest.fn().mockResolvedValue([]),
      };
      prisma.user.findMany.mockResolvedValue([
        { id: 'um-1', firstName: 'Ripan', lastName: 'Nayak', email: 'r@x.com' },
      ]);

      const result = await service.list('org-1', actor());
      expect(result.data[0].assigneeManager).toEqual({ id: 'um-1', name: 'Ripan Nayak' });
    });

    it('offers no one but the current assignee for a standalone unit with all agents removed', async () => {
      const row = (id: string, data: unknown) => ({
        id, orgId: 'org-1', status: 'new', createdAt: new Date(),
        assignedToId: null, assignedTo: null, project: null, projectId: null, data,
      });
      prisma.lead.findMany.mockResolvedValue([
        row('unit-no-team', { unitId: 'unit-1' }),
        row('unit-team', { unitId: 'unit-2' }),
      ]);
      prisma.lead.count.mockResolvedValue(2);
      (prisma.unit as unknown as { findMany: jest.Mock }).findMany = jest
        .fn()
        .mockResolvedValue([
          { id: 'unit-1', managerId: null, unitNo: 'A-1', configuration: 'Villas' },
          { id: 'unit-2', managerId: null, unitNo: 'A-2', configuration: 'Villas' },
        ]);
      (prisma as unknown as { unitSalesAgent: { findMany: jest.Mock } }).unitSalesAgent = {
        findMany: jest.fn().mockResolvedValue([
          {
            unitId: 'unit-2',
            user: { id: 'ag-1', firstName: 'Aman', lastName: null, email: 'a@x.com', userRoles: [{ role: { key: 'sales', name: 'Sales' } }] },
          },
        ]),
      };

      const result = await service.list('org-1', actor());
      const byId = Object.fromEntries(result.data.map((l) => [l.id, l.assignableAgents]));
      expect(byId['unit-no-team']).toEqual([]);
      expect(byId['unit-team']).toEqual([
        { id: 'ag-1', name: 'Aman', role: { key: 'sales', name: 'Sales' } },
      ]);
    });
  });

  /**
   * The assignment flow, the same for every kind of lead:
   *   no manager, no agents   → the org admin
   *   manager, no agents      → the manager
   *   manager and agents      → the manager first; the dropdown then offers
   *                             the agents to hand it to.
   */
  describe('default owner flow: project, standalone unit, external form', () => {
    const PROJECT = 'proj-1';
    const UNIT = 'unit-1';
    beforeEach(() => {
      prisma.lead.findFirst.mockResolvedValue(null);
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.create.mockResolvedValue({ id: 'lead-new' });
      prisma.project.findUnique.mockResolvedValue({ orgId: 'org-1', status: 'active', name: 'Saritha Serena' });
      (prisma.unit as unknown as { findUnique: jest.Mock }).findUnique = jest
        .fn()
        .mockResolvedValue({ id: UNIT, projectId: null, orgId: 'org-1', unitNo: 'C-209', configuration: 'Villas' });
      // Only the org admin lookup has no id.
      prisma.user.findFirst.mockImplementation(({ where }: { where: { id?: string } }) =>
        Promise.resolve(where.id ? null : { id: 'admin-1' }),
      );
    });
    const ownerOf = () => prisma.lead.create.mock.calls[0][0].data.assignedToId;

    describe.each([
      ['internal project lead', () => service.createFromPublic({ projectId: PROJECT, data: { name: 'A', phone: '9990001111' } })],
      [
        'standalone unit lead (landing page bound to the unit)',
        () => {
          prisma.landingPage.findUnique.mockResolvedValue({
            id: 'lp-unit',
            orgId: 'org-1',
            status: 'published',
            content: null,
            publishedContent: { config: { propertyBinding: { kind: 'unit', unitId: UNIT } } },
          });
          return service.createFromPublic({ landingPageId: 'lp-unit', data: { name: 'A', phone: '9990001111' } });
        },
      ],
    ])('%s', (_kind, submit) => {
      const setManager = (managerId: string | null) => {
        prisma.project.findFirst.mockResolvedValue({ managerId });
        prisma.unit.findFirst.mockResolvedValue({ managerId });
      };

      it('no manager, no agents → the org admin', async () => {
        setManager(null);
        await submit();
        expect(ownerOf()).toBe('admin-1');
      });

      it('a manager (with or without agents) → the manager', async () => {
        setManager('mgr-1');
        await submit();
        expect(ownerOf()).toBe('mgr-1');
      });
    });

    it('lists only the agents in the dropdown, so the manager can hand the lead on', async () => {
      const agent = (id: string) => ({
        id,
        firstName: id,
        lastName: null,
        email: `${id}@x.com`,
        userRoles: [{ role: { key: 'sales', name: 'Sales' } }],
      });
      const mgr = { id: 'mgr-1', firstName: 'Ripan', lastName: null, email: 'r@x.com', userRoles: [{ role: { key: 'manager', name: 'Manager' } }] };
      prisma.lead.findMany.mockResolvedValue([
        { id: 'project-lead', orgId: 'org-1', status: 'new', createdAt: new Date(), assignedToId: 'mgr-1', assignedTo: mgr, project: null, projectId: PROJECT, data: {} },
        { id: 'unit-lead', orgId: 'org-1', status: 'new', createdAt: new Date(), assignedToId: 'mgr-1', assignedTo: mgr, project: null, projectId: null, data: { unitId: UNIT } },
      ]);
      prisma.lead.count.mockResolvedValue(2);
      prisma.projectSalesAgent.findMany.mockResolvedValue([{ projectId: PROJECT, user: agent('ag-1') }]);
      (prisma as unknown as { unitSalesAgent: { findMany: jest.Mock } }).unitSalesAgent = {
        findMany: jest.fn().mockResolvedValue([{ unitId: UNIT, user: agent('ag-2') }]),
      };
      (prisma.unit as unknown as { findMany: jest.Mock }).findMany = jest.fn().mockResolvedValue([]);

      const result = await service.list('org-1', actor());
      const byId = Object.fromEntries(
        result.data.map((l) => [l.id, { owner: l.assignedTo?.id, options: l.assignableAgents?.map((a) => a.id) }]),
      );
      // The manager holds both; the client keeps the current owner listed.
      expect(byId).toEqual({
        'project-lead': { owner: 'mgr-1', options: ['ag-1'] },
        'unit-lead': { owner: 'mgr-1', options: ['ag-2'] },
      });
    });
  });

  describe('createFromPublic', () => {
    it('throws when landingPageId is missing', async () => {
      await expect(service.createFromPublic({ data: {} })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws when the landing page does not exist', async () => {
      prisma.landingPage.findUnique.mockResolvedValue(null);
      prisma.landingPage.findFirst.mockResolvedValue(null);
      prisma.template.findUnique.mockResolvedValue(null);
      await expect(
        service.createFromPublic({ landingPageId: 'lp-x', data: {} }),
      ).rejects.toThrow(NotFoundException);
    });

    it('creates a platform lead from a Super Admin published template', async () => {
      prisma.landingPage.findUnique.mockResolvedValue(null);
      prisma.landingPage.findFirst.mockResolvedValue(null);
      prisma.template.findUnique.mockResolvedValue({
        id: 'tpl-lead',
        status: 'published',
      });
      prisma.lead.findFirst.mockResolvedValue(null);
      prisma.lead.create.mockResolvedValue({ id: 'lead-platform' });
      prisma.activityEvent.create.mockResolvedValue({});

      await service.createFromPublic({
        landingPageId: 'tpl-lead',
        formName: 'Lead gen',
        data: { name: 'Riya' },
      });

      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: 'platform',
            landingPageId: 'tpl-lead',
            projectId: null,
          }),
        }),
      );
    });

    it('resolves a template preview id to a published page that used that template', async () => {
      prisma.landingPage.findUnique.mockResolvedValue(null);
      prisma.template.findUnique.mockResolvedValue(null);
      prisma.landingPage.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'lp-skyline',
          orgId: 'org-42',
          status: 'published',
        });
      prisma.lead.findFirst.mockResolvedValue(null);
      prisma.lead.create.mockResolvedValue({ id: 'lead-tpl' });
      prisma.activityEvent.create.mockResolvedValue({});

      await service.createFromPublic({
        landingPageId: 'tpl-builder',
        formName: 'Site visit enquiry',
        data: { name: 'Aarav' },
      });

      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: 'org-42',
            landingPageId: 'lp-skyline',
          }),
        }),
      );
    });

    it('resolves org from the landing page and creates the lead', async () => {
      prisma.landingPage.findUnique.mockResolvedValue({
        id: 'lp-x',
        orgId: 'org-42',
        status: 'published',
      });
      prisma.lead.findFirst.mockResolvedValue(null);
      prisma.lead.create.mockResolvedValue({ id: 'lead-1' });

      const result = await service.createFromPublic({
        landingPageId: 'lp-x',
        formName: 'enquiry',
        source: 'website',
        data: { name: 'Aarav' },
      });

      expect(prisma.lead.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orgId: 'org-42',
          landingPageId: 'lp-x',
          projectId: null,
          formName: 'enquiry',
          source: 'website',
          data: { fullName: 'Aarav' },
          configurations: [],
          tags: [],
        }),
      });
      expect(result.id).toBe('lead-1');
    });

    it('resolves org from a projectId when no landingPageId', async () => {
      (prisma.project.findUnique as jest.Mock).mockResolvedValue({
        orgId: 'org-42',
        status: 'active',
      });
      prisma.lead.findFirst.mockResolvedValue(null);
      prisma.lead.create.mockResolvedValue({ id: 'lead-2' });

      const result = await service.createFromPublic({
        projectId: 'proj-1',
        formName: 'enquiry',
        source: 'website',
        data: { name: 'Test' },
      });

      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: 'org-42',
            projectId: 'proj-1',
          }),
        }),
      );
      expect(result.id).toBe('lead-2');
    });

    it('stores one canonical value per submitted contact field', async () => {
      prisma.landingPage.findUnique.mockResolvedValue({
        id: 'lp-x',
        orgId: 'org-42',
        status: 'published',
      });
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.create.mockResolvedValue({ id: 'lead-3' });

      await service.createFromPublic({
        landingPageId: 'lp-x',
        data: {
          name: 'Shubham',
          'Full name': 'Shubham',
          email: 'shubham@example.com',
          'Email address': 'shubham@example.com',
          phone: '918854545645',
          phoneNumber: '918854545645',
          'Phone number': '918854545645',
          interestedIn: '3 BHK',
          'Interested in': '3 BHK',
          Notes: 'Needs evening callback',
        },
      });

      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            data: {
              fullName: 'Shubham',
              email: 'shubham@example.com',
              phone: '918854545645',
              interestedIn: '3 BHK',
              Notes: 'Needs evening callback',
            },
          }),
        }),
      );
      const persisted = (prisma.lead.create as jest.Mock).mock.calls.at(-1)[0].data;
      expect(persisted.name).toBeUndefined();
      expect(persisted['Full name']).toBeUndefined();
      expect(persisted.phoneNumber).toBeUndefined();
      expect(persisted['Phone number']).toBeUndefined();
      expect(persisted['Interested in']).toBeUndefined();
    });

    describe('repeat submissions on the same form', () => {
      const existing = {
        id: 'lead-old',
        landingPageId: 'lp-x',
        projectId: null,
        formName: 'Enquiry',
        source: 'website',
        data: { fullName: 'Rakesh', phone: '9990001111', email: 'rk@example.com' },
      };

      beforeEach(() => {
        prisma.landingPage.findUnique.mockResolvedValue({
          id: 'lp-x',
          orgId: 'org-42',
          status: 'published',
        });
        prisma.lead.create.mockResolvedValue({ id: 'lead-new' });
        prisma.lead.update.mockResolvedValue({ id: 'lead-old' });
        (prisma as unknown as { trackingEvent: { create: jest.Mock } }).trackingEvent = {
          create: jest.fn().mockResolvedValue({}),
        };
      });

      it('updates the existing lead even when the name changed, and logs it', async () => {
        prisma.lead.findMany.mockResolvedValue([existing]);

        const result = await service.createFromPublic({
          landingPageId: 'lp-x',
          data: { name: 'Subham', phone: '9990001111', email: 'rk@example.com' },
        });

        expect(prisma.lead.create).not.toHaveBeenCalled();
        expect(result.id).toBe('lead-old');
        const logged = prisma.leadSubmission.create.mock.calls[0][0].data;
        expect(logged.leadId).toBe('lead-old');
        expect(logged.orgId).toBe('org-42');
        expect(logged.changes).toEqual([
          { field: 'fullName', from: 'Rakesh', to: 'Subham' },
        ]);
      });

      it('updates the existing lead when the same person submits again', async () => {
        prisma.lead.findMany.mockResolvedValue([existing]);

        const result = await service.createFromPublic({
          landingPageId: 'lp-x',
          data: { name: '  rakesh ', phone: '9990001111', email: 'new@example.com' },
        });

        expect(prisma.lead.create).not.toHaveBeenCalled();
        expect(prisma.lead.update).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: 'lead-old' } }),
        );
        expect(result.id).toBe('lead-old');
      });

      it('counts the repeat and bumps it to the top of Lead Center', async () => {
        prisma.lead.findMany.mockResolvedValue([existing]);

        await service.createFromPublic({
          landingPageId: 'lp-x',
          data: { name: 'Rakesh', phone: '9990001111', email: 'new@example.com' },
        });

        const update = prisma.lead.update.mock.calls[0][0].data;
        expect(update.submissionCount).toEqual({ increment: 1 });
        expect(update.lastSubmittedAt).toBeInstanceOf(Date);
        expect(prisma.leadSubmission.create.mock.calls[0][0].data.changes).toEqual([
          { field: 'email', from: 'rk@example.com', to: 'new@example.com' },
        ]);
      });

      it('still counts an identical repeat, with no field changes', async () => {
        prisma.lead.findMany.mockResolvedValue([existing]);

        await service.createFromPublic({
          landingPageId: 'lp-x',
          data: { name: 'Rakesh', phone: '9990001111', email: 'rk@example.com' },
        });

        expect(prisma.lead.update.mock.calls[0][0].data.submissionCount).toEqual({
          increment: 1,
        });
        expect(prisma.leadSubmission.create.mock.calls[0][0].data.changes).toEqual([]);
      });

      it('matches an existing lead however old it is (no 48-hour window)', async () => {
        prisma.lead.findMany.mockResolvedValue([]);

        await service.createFromPublic({
          landingPageId: 'lp-x',
          data: { name: 'Rakesh', phone: '9990001111' },
        });

        const where = prisma.lead.findMany.mock.calls.at(-1)[0].where;
        expect(where.createdAt).toBeUndefined();
        expect(prisma.lead.create).toHaveBeenCalled();
        expect(prisma.leadSubmission.create).not.toHaveBeenCalled();
      });
    });

    it('tags embed captures and dedupes them only within the same embedded form', async () => {
      mockEmbedForm();
      prisma.lead.findMany.mockResolvedValue([]);
      prisma.lead.create.mockResolvedValue({ id: 'lead-embed' });

      await service.createFromPublic({
        landingPageId: 'embed_form-1',
        embedToken: embedToken('https://abc.com'),
        data: { name: 'Subham', phone: '9990002222' },
      });

      const where = prisma.lead.findMany.mock.calls.at(-1)[0].where;
      expect(where.AND).toEqual(
        expect.arrayContaining([{ data: { path: ['embedFormId'], equals: 'form-1' } }]),
      );
      const created = (prisma.lead.create as jest.Mock).mock.calls.at(-1)[0].data;
      expect(created.orgId).toBe('org-42');
      expect(created.formName).toBe('Terra Alegria Phase 2');
      expect(created.data).toEqual(
        expect.objectContaining({ embedFormId: 'form-1', captureChannel: 'external_embed' }),
      );
      expect(created.data.embedHost).toBe('abc.com');
    });

    /** Form 'form-1', verified on abc.com. */
    function mockEmbedForm(orgId: string | null = 'org-42') {
      process.env.JWT_SECRET = 'test-secret';
      Object.assign(prisma, {
        leadForm: {
          findUnique: jest.fn(({ where }: { where: { id: string } }) =>
            Promise.resolve(
              where.id === 'form-1'
                ? { id: 'form-1', orgId, name: 'Terra Alegria Phase 2', content: {} }
                : null,
            ),
          ),
          findMany: jest.fn().mockResolvedValue([]),
        },
        formEmbedDomain: {
          findMany: jest.fn().mockResolvedValue([{ verifiedHosts: ['abc.com'] }]),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        organisation: { findUnique: jest.fn().mockResolvedValue(null) },
      });
    }

    const embedToken = (parent: string) =>
      signEmbedToken({ formId: 'form-1', kind: 'form', parent });

    describe('embedded form security', () => {
      const PROJECT = '11111111-1111-4111-8111-111111111111';
      const UNIT = '22222222-2222-4222-8222-222222222222';
      const data = { name: 'Subham', phone: '9990002222' };

      beforeEach(() => {
        mockEmbedForm();
        prisma.lead.findMany.mockResolvedValue([]);
        prisma.lead.create.mockResolvedValue({ id: 'lead-embed' });
        // A live project of another organisation, to try to slip a lead into.
        prisma.project.findUnique.mockResolvedValue({
          orgId: 'org-other',
          status: 'active',
          name: 'Other',
        });
      });

      afterEach(() => {
        delete process.env.TURNSTILE_SECRET_KEY;
      });

      it('refuses a submission without a token', async () => {
        await expect(
          service.createFromPublic({ landingPageId: 'embed_form-1', data }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.lead.create).not.toHaveBeenCalled();
      });

      it.each([
        ['landingPageId', { landingPageId: 'embed_unknown' }],
        ['padded landingPageId', { landingPageId: '  embed_unknown' }],
        ['slug', { slug: 'embed_unknown' }],
      ])(
        'never falls back to the project for an unknown embed %s',
        async (_name, ref) => {
          await expect(
            service.createFromPublic({
              ...ref,
              projectId: PROJECT,
              unitId: UNIT,
              embedToken: embedToken('direct'),
              data,
            }),
          ).rejects.toBeInstanceOf(ForbiddenException);
          expect(prisma.project.findUnique).not.toHaveBeenCalled();
          expect(prisma.lead.create).not.toHaveBeenCalled();
        },
      );

      it('refuses a token for a website that is no longer verified', async () => {
        await expect(
          service.createFromPublic({
            landingPageId: 'embed_form-1',
            embedToken: embedToken('https://xyz.com'),
            data,
          }),
        ).rejects.toBeInstanceOf(ForbiddenException);
      });

      it.each([
        ['organisation', 'org-42'],
        ['Super Admin', null],
      ])(
        "refuses another organisation's project or unit on a form owned by the %s",
        async (_name, owner) => {
          mockEmbedForm(owner);
          const base = {
            landingPageId: 'embed_form-1',
            embedToken: embedToken('https://abc.com'),
            data,
          };
          await expect(
            service.createFromPublic({ ...base, projectId: PROJECT }),
          ).rejects.toBeInstanceOf(BadRequestException);

          Object.assign(prisma.unit, {
            findUnique: jest.fn().mockResolvedValue({
              id: UNIT,
              projectId: null,
              orgId: 'org-other',
            }),
          });
          await expect(
            service.createFromPublic({ ...base, unitId: UNIT }),
          ).rejects.toBeInstanceOf(BadRequestException);
          expect(prisma.lead.create).not.toHaveBeenCalled();
        },
      );

      it('does not label our own pages and direct links as external', async () => {
        await service.createFromPublic({
          landingPageId: 'embed_form-1',
          embedToken: embedToken('direct'),
          data: { ...data, embedHost: 'fake.com', captureChannel: 'external_embed' },
        });
        const saved = prisma.lead.create.mock.calls[0][0].data;
        expect(saved.orgId).toBe('org-42');
        expect(saved.data).toMatchObject({
          embedFormId: 'form-1',
          captureChannel: 'hosted_form',
        });
        expect(saved.data).not.toHaveProperty('embedHost');
      });

      describe("the form's lead assignment", () => {
        function withAssignment(assignment: unknown) {
          prisma.leadForm!.findUnique!.mockResolvedValue({
            id: 'form-1',
            orgId: 'org-42',
            name: 'Terra Alegria Phase 2',
            content: { assignment },
          });
        }
        // The form's Manager is found only while active; the org admin always.
        function users({ managerActive }: { managerActive: boolean }) {
          prisma.user.findFirst.mockImplementation(
            ({ where }: { where: { id?: string } }) =>
              Promise.resolve(
                where.id === 'mgr-1'
                  ? managerActive
                    ? { id: 'mgr-1' }
                    : null
                  : where.id
                    ? null
                    : { id: 'admin-1' },
              ),
          );
        }
        const submit = (extra: Record<string, unknown> = {}) =>
          service.createFromPublic({
            landingPageId: 'embed_form-1',
            embedToken: embedToken('https://abc.com'),
            data,
            ...extra,
          });

        it("gives a new external lead to the form's Manager", async () => {
          withAssignment({ managerId: 'mgr-1', agentIds: ['ag-1'] });
          users({ managerActive: true });
          await submit();
          expect(prisma.lead.create.mock.calls[0][0].data.assignedToId).toBe('mgr-1');
        });

        it('falls back to the org admin when the form has no Manager', async () => {
          withAssignment({ managerId: null, agentIds: ['ag-1'] });
          users({ managerActive: true });
          await submit();
          expect(prisma.lead.create.mock.calls[0][0].data.assignedToId).toBe('admin-1');
        });

        it('no Manager and no Agents → the org admin', async () => {
          withAssignment({ managerId: null, agentIds: [] });
          users({ managerActive: true });
          await submit();
          expect(prisma.lead.create.mock.calls[0][0].data.assignedToId).toBe('admin-1');
        });

        it('a Manager and no Agents → the Manager', async () => {
          withAssignment({ managerId: 'mgr-1', agentIds: [] });
          users({ managerActive: true });
          await submit();
          expect(prisma.lead.create.mock.calls[0][0].data.assignedToId).toBe('mgr-1');
        });

        it('still saves the lead, with the org admin, when the Manager left', async () => {
          withAssignment({ managerId: 'mgr-1', agentIds: [] });
          users({ managerActive: false });
          await submit();
          expect(prisma.lead.create.mock.calls[0][0].data.assignedToId).toBe('admin-1');
        });
      });

      it('saves the outside website as the landing URL and its page as the referrer', async () => {
        const iframe = 'https://app.ipixxelos.com/embed/form/form-1';
        await service.createFromPublic({
          landingPageId: 'embed_form-1',
          embedToken: embedToken('https://abc.com'),
          data: {
            ...data,
            landing_page_url: iframe,
            landingPageUrl: iframe,
            referrer: 'https://abc.com/offers/index.html?utm_source=x#form',
          },
        });
        const saved = prisma.lead.create.mock.calls[0][0].data;
        expect(saved.landingPageUrl).toBe('https://abc.com');
        expect(saved.referrer).toBe('https://abc.com/offers/index.html?utm_source=x');
        expect(saved.data.landing_page_url).toBe('https://abc.com');
        expect(saved.data).not.toHaveProperty('landingPageUrl');
      });

      it.each([
        ['another website', 'https://evil.com/page.html'],
        ['the embed itself', 'https://app.ipixxelos.com/embed/form/form-1'],
        ['nothing', undefined],
        ['junk', 'not a url'],
      ])('falls back to the website home page when the referrer is %s', async (_n, referrer) => {
        await service.createFromPublic({
          landingPageId: 'embed_form-1',
          embedToken: embedToken('https://abc.com'),
          data: { ...data, ...(referrer ? { referrer } : {}) },
        });
        const saved = prisma.lead.create.mock.calls[0][0].data;
        expect(saved.landingPageUrl).toBe('https://abc.com');
        expect(saved.referrer).toBe('https://abc.com/');
      });

      it('leaves landing URL and referrer alone on our own pages', async () => {
        await service.createFromPublic({
          landingPageId: 'embed_form-1',
          embedToken: embedToken('direct'),
          data: { ...data, landing_page_url: 'https://app.test/embed/form/form-1', referrer: 'https://google.com/' },
        });
        const saved = prisma.lead.create.mock.calls[0][0].data;
        expect(saved.landingPageUrl).toBe('https://app.test/embed/form/form-1');
        expect(saved.referrer).toBe('https://google.com/');
      });

      it('drops embed labels faked on a normal landing page lead', async () => {
        prisma.landingPage.findUnique.mockResolvedValue({
          id: 'lp-1',
          orgId: 'org-1',
          status: 'published',
        });
        await service.createFromPublic({
          landingPageId: 'lp-1',
          data: {
            ...data,
            embedFormId: 'form-1',
            captureChannel: 'external_embed',
            embedHost: 'abc.com',
          },
        });
        const saved = prisma.lead.create.mock.calls[0][0].data;
        expect(saved.orgId).toBe('org-1');
        for (const key of ['embedFormId', 'captureChannel', 'embedHost']) {
          expect(saved.data).not.toHaveProperty(key);
        }
      });

      it('still filters bots through the hidden spam field', async () => {
        await expect(
          service.createFromPublic({
            landingPageId: 'embed_form-1',
            hp: 'bot',
            data,
          }),
        ).resolves.toEqual({ id: 'filtered', ok: true });
        expect(prisma.lead.create).not.toHaveBeenCalled();
      });
    });
  });

  describe('importFromCsv', () => {
    const row = (overrides: Record<string, unknown> = {}) => ({
      name: 'Asha Rao',
      phone: '+91 98250 41200',
      email: 'asha@example.com',
      ...overrides,
    });

    beforeEach(() => {
      prisma.project.findFirst.mockResolvedValue({ id: 'proj-1' });
      prisma.unit.findFirst.mockResolvedValue({ id: 'unit-1' });
      prisma.lead.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: `lead-${prisma.lead.create.mock.calls.length}`,
            ...data,
          }),
      );
    });

    it('adds only complete rows and reports the partial ones', async () => {
      const res = await service.importFromCsv('org-1', actor(), {
        projectId: 'proj-1',
        rows: [
          row({ rowNumber: 2 }),
          row({ rowNumber: 3, email: '' }),
          row({ rowNumber: 4, name: 'Vikram' }),
          row({ rowNumber: 5, name: '  ', phone: '' }),
          row({ rowNumber: 6, name: 'Meera' }),
        ],
      });

      expect(res).toEqual({
        total: 5,
        created: 3,
        failed: 2,
        errors: [
          { row: 3, reason: 'Missing Email' },
          { row: 5, reason: 'Missing Name, Phone' },
        ],
      });
      expect(prisma.lead.create).toHaveBeenCalledTimes(3);
      expect(prisma.activityEvent.create).toHaveBeenCalledTimes(3);
    });

    it('binds every row to the project picked for the file', async () => {
      await service.importFromCsv('org-1', actor(), {
        projectId: 'proj-1',
        rows: [row()],
      });

      expect(prisma.project.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'proj-1', orgId: 'org-1' } }),
      );
      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: 'org-1',
            projectId: 'proj-1',
            formName: 'CSV import',
            source: 'crm',
            data: expect.objectContaining({
              fullName: 'Asha Rao',
              phone: '+91 98250 41200',
              email: 'asha@example.com',
            }),
          }),
        }),
      );
    });

    it('binds rows to a standalone unit, unassigned and with no project', async () => {
      await service.importFromCsv('org-1', actor(), {
        unitId: 'unit-1',
        rows: [row()],
      });

      expect(prisma.unit.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'unit-1', orgId: 'org-1', projectId: null },
        }),
      );
      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            projectId: null,
            assignedToId: null,
            data: expect.objectContaining({ unitId: 'unit-1' }),
          }),
        }),
      );
    });

    it("gives standalone-unit rows to the unit's manager, like a project's", async () => {
      prisma.unit.findFirst.mockResolvedValue({ id: 'unit-1', managerId: 'um-1' });
      await service.importFromCsv('org-1', actor(), {
        unitId: 'unit-1',
        rows: [row()],
      });
      expect(prisma.lead.create.mock.calls[0][0].data.assignedToId).toBe('um-1');
    });

    it('requires exactly one of project or standalone unit', async () => {
      await expect(
        service.importFromCsv('org-1', actor(), { rows: [row()] }),
      ).rejects.toThrow('Select a project or a standalone unit');
      await expect(
        service.importFromCsv('org-1', actor(), {
          projectId: 'proj-1',
          unitId: 'unit-1',
          rows: [row()],
        }),
      ).rejects.toThrow('Select a project or a standalone unit');
      expect(prisma.lead.create).not.toHaveBeenCalled();
    });

    it('rejects a project or unit outside the org (or a project-bound unit)', async () => {
      prisma.project.findFirst.mockResolvedValue(null);
      prisma.unit.findFirst.mockResolvedValue(null);

      await expect(
        service.importFromCsv('org-1', actor(), {
          projectId: 'proj-x',
          rows: [row()],
        }),
      ).rejects.toThrow('Project not found');
      await expect(
        service.importFromCsv('org-1', actor(), {
          unitId: 'unit-x',
          rows: [row()],
        }),
      ).rejects.toThrow('Standalone unit not found');
      expect(prisma.lead.create).not.toHaveBeenCalled();
    });

    it('skips rows with a bad email or bad phone', async () => {
      const res = await service.importFromCsv('org-1', actor(), {
        projectId: 'proj-1',
        rows: [row({ email: 'not-an-email' }), row({ phone: '12ab' })],
      });

      expect(res.created).toBe(0);
      expect(res.errors).toEqual([
        { row: 2, reason: 'Invalid email address' },
        { row: 3, reason: 'Invalid phone number (7–15 digits)' },
      ]);
      expect(prisma.lead.create).not.toHaveBeenCalled();
    });

    it('reports a row as failed when saving it throws, and keeps going', async () => {
      prisma.lead.create
        .mockRejectedValueOnce(new Error('db down'))
        .mockResolvedValueOnce({ id: 'lead-2' });

      const res = await service.importFromCsv('org-1', actor(), {
        projectId: 'proj-1',
        rows: [row({ rowNumber: 2 }), row({ rowNumber: 3 })],
      });

      expect(res.created).toBe(1);
      expect(res.errors).toEqual([
        { row: 2, reason: 'Could not be saved — please try again' },
      ]);
    });
  });

  describe('getById — by-id visibility gate', () => {
    const leadRow = {
      id: 'lead-9',
      orgId: 'org-1',
      status: 'new',
      assignedToId: 'other-agent',
      projectId: 'proj-5',
      landingPageId: null,
      data: {},
      activities: [],
      callLogs: [],
      nextActionType: null,
    };

    it('404s a lead the caller cannot see, even when fetched directly by id', async () => {
      prisma.lead.findFirst.mockResolvedValue(leadRow);
      prisma.project.findMany.mockResolvedValue([]);
      prisma.projectSalesAgent.findMany.mockResolvedValue([
        { projectId: 'proj-5', user: { firstName: 'Sam', lastName: 'Lee', email: 's@x.com' }, project: { name: 'P5', marketing: null } },
      ]);
      // The scope query finds nothing — the lead is assigned to someone else,
      // so the project-agent clause ({ assignedToId: null, projectId }) misses.
      prisma.lead.count.mockResolvedValue(0);

      await expect(
        service.getById('org-1', 'lead-9', actor({ roles: ['sales'], sub: 'sales-9' })),
      ).rejects.toThrow(NotFoundException);

      // The gate ran the same scope clauses as list(), as a real query.
      expect(prisma.lead.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'lead-9', orgId: 'org-1' }),
        }),
      );
    });

    it('returns the lead when the scope query matches', async () => {
      prisma.lead.findFirst.mockResolvedValue({ ...leadRow, assignedToId: null });
      prisma.project.findMany.mockResolvedValue([]);
      prisma.projectSalesAgent.findMany.mockResolvedValue([
        { projectId: 'proj-5', user: { firstName: 'Sam', lastName: 'Lee', email: 's@x.com' }, project: { name: 'P5', marketing: null } },
      ]);
      prisma.lead.count.mockResolvedValue(1);

      const result = await service.getById(
        'org-1',
        'lead-9',
        actor({ roles: ['sales'], sub: 'sales-9' }),
      );
      expect(result.id).toBe('lead-9');
    });
  });

  describe('getSubmissionHistory', () => {
    const created = new Date('2026-12-01T09:00:00Z');

    it('lists repeats newest first, then the first submission', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-1',
        createdAt: created,
        formName: 'Enquiry',
        source: 'website',
      });
      prisma.leadSubmission.findMany.mockResolvedValue([
        {
          id: 's2',
          createdAt: new Date('2026-12-03T09:00:00Z'),
          formName: 'Enquiry',
          source: 'website',
          changes: [{ field: 'email', from: 'a@x.com', to: 'b@x.com' }],
        },
        {
          id: 's1',
          createdAt: new Date('2026-12-02T09:00:00Z'),
          formName: 'Enquiry',
          source: 'website',
          changes: [],
        },
      ]);

      const result = await service.getSubmissionHistory('org-1', 'lead-1', actor());

      expect(result.updates).toBe(2);
      expect(result.entries.map((e) => e.kind)).toEqual(['updated', 'updated', 'created']);
      expect(result.entries[0].changes).toEqual([
        { field: 'email', from: 'a@x.com', to: 'b@x.com' },
      ]);
      expect(result.entries[2].at).toBe(created);
      expect(prisma.leadSubmission.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { leadId: 'lead-1', orgId: 'org-1' } }),
      );
    });

    it('404s a lead outside the org', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(
        service.getSubmissionHistory('org-1', 'nope', actor()),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.leadSubmission.findMany).not.toHaveBeenCalled();
    });

    it('404s a lead the caller cannot see', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        id: 'lead-9',
        createdAt: created,
        formName: null,
        source: null,
      });
      prisma.project.findMany.mockResolvedValue([]);
      prisma.projectSalesAgent.findMany.mockResolvedValue([]);
      prisma.lead.count.mockResolvedValue(0);

      await expect(
        service.getSubmissionHistory('org-1', 'lead-9', actor({ roles: ['sales'], sub: 'sales-9' })),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.leadSubmission.findMany).not.toHaveBeenCalled();
    });
  });

  describe('Audit badge (per-user seen marker)', () => {
    const detailRow = (submissionCount: number) => ({
      id: 'lead-1',
      orgId: 'org-1',
      formName: null,
      source: 'website',
      status: 'new',
      assignedToId: 'user-1',
      projectId: null,
      landingPageId: null,
      data: {},
      activities: [],
      callLogs: [],
      nextActionType: null,
      createdAt: new Date(),
      submissionCount,
    });

    it('counts every update as unseen for a user who never opened Audit', async () => {
      prisma.lead.findFirst.mockResolvedValue(detailRow(4));
      prisma.leadAuditView.findUnique.mockResolvedValue(null);

      const result = await service.getById('org-1', 'lead-1', actor());

      expect(result.auditUnseen).toBe(3);
      expect(prisma.leadAuditView.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_leadId: { userId: 'user-1', leadId: 'lead-1' } },
        }),
      );
    });

    it('counts only updates since this user last opened Audit', async () => {
      prisma.lead.findFirst.mockResolvedValue(detailRow(4));
      prisma.leadAuditView.findUnique.mockResolvedValue({ seenCount: 2 });

      const result = await service.getById('org-1', 'lead-1', actor());

      expect(result.auditUnseen).toBe(1);
    });

    it('is 0 for a lead never resubmitted, without a lookup', async () => {
      prisma.lead.findFirst.mockResolvedValue(detailRow(1));

      const result = await service.getById('org-1', 'lead-1', actor());

      expect(result.auditUnseen).toBe(0);
      expect(prisma.leadAuditView.findUnique).not.toHaveBeenCalled();
    });

    it('does not break the lead page when the marker cannot be read', async () => {
      prisma.lead.findFirst.mockResolvedValue(detailRow(3));
      prisma.leadAuditView.findUnique.mockRejectedValue(new Error('relation does not exist'));

      const result = await service.getById('org-1', 'lead-1', actor());

      expect(result.auditUnseen).toBe(2);
    });

    it('marks the current updates as seen for the caller only', async () => {
      prisma.lead.findFirst.mockResolvedValue({ id: 'lead-1', submissionCount: 4 });

      const result = await service.markAuditSeen('org-1', 'lead-1', actor({ sub: 'priya' }));

      expect(result).toEqual({ auditUnseen: 0 });
      const call = prisma.leadAuditView.upsert.mock.calls[0][0];
      expect(call.where).toEqual({ userId_leadId: { userId: 'priya', leadId: 'lead-1' } });
      expect(call.create).toEqual(
        expect.objectContaining({ userId: 'priya', leadId: 'lead-1', seenCount: 3 }),
      );
      expect(call.update).toEqual(expect.objectContaining({ seenCount: 3 }));
    });

    it("gives the lead a temperature from the org's update-count rule", async () => {
      prisma.lead.findFirst.mockResolvedValue(detailRow(4)); // 3 updates
      prisma.orgLeadTemperatureRule.findUnique.mockResolvedValue({
        hotFrom: 2,
        warmFrom: 4,
        coldFrom: 6,
      });

      const result = await service.getById('org-1', 'lead-1', actor());

      expect(result.autoTemperature).toBe('hot');
      expect(prisma.orgLeadTemperatureRule.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { orgId: 'org-1' } }),
      );
    });

    it("uses the org's custom options (label, logo, from–to range)", async () => {
      prisma.lead.findFirst.mockResolvedValue(detailRow(4)); // 3 updates
      prisma.orgLeadTemperatureRule.findUnique.mockResolvedValue({
        hotFrom: null,
        warmFrom: null,
        coldFrom: null,
        tiers: [
          { id: 'hot', label: 'Hot Lead', icon: '🔥', iconUrl: null, from: 1, to: 2 },
          { id: 'vip', label: 'VIP', icon: null, iconUrl: 'https://cdn.x/vip.png', from: 3, to: 6 },
        ],
      });

      const result = await service.getById('org-1', 'lead-1', actor());

      expect(result.autoTemperature).toBeNull();
      expect(result.autoTemperatureTier).toEqual({
        id: 'vip',
        label: 'VIP',
        icon: null,
        iconUrl: 'https://cdn.x/vip.png',
      });
    });

    it('has no auto temperature without a rule, and never breaks the page', async () => {
      prisma.lead.findFirst.mockResolvedValue(detailRow(4));
      prisma.orgLeadTemperatureRule.findUnique.mockRejectedValue(new Error('no table'));

      const result = await service.getById('org-1', 'lead-1', actor());

      expect(result.autoTemperature).toBeNull();
    });

    it('404s marking a lead outside the org', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(service.markAuditSeen('org-1', 'nope', actor())).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.leadAuditView.upsert).not.toHaveBeenCalled();
    });
  });

  describe('assign', () => {
    const foundLead = {
      id: 'lead-1',
      orgId: 'org-1',
      status: 'new',
      assignedToId: null,
    };

    it('throws when the lead is not in the org', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(
        service.assign('org-1', 'lead-1', { assignedToId: null }, actor()),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws when the assignee is not in the same org (isolation)', async () => {
      prisma.lead.findFirst.mockResolvedValue(foundLead);
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.assign('org-1', 'lead-1', { assignedToId: 'other-org-user' }, actor()),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'other-org-user', orgId: 'org-1' },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          billingPausedAt: true,
        },
      });
    });

    it('assigns a lead to an in-org user and sets status', async () => {
      prisma.lead.findFirst.mockResolvedValue(foundLead);
      prisma.user.findFirst.mockResolvedValue({ id: 'sales-9' });
      prisma.lead.update.mockResolvedValue({
        id: 'lead-1',
        status: 'follow_up',
        assignedTo: {
          id: 'sales-9',
          firstName: 'Rohit',
          lastName: 'Menon',
          email: 'r@x.com',
        },
      });
      prisma.activityEvent.create.mockResolvedValue({
        id: 'act-1',
        type: 'status_updated',
        text: 'Assigned to Rohit Menon · Status changed from new to follow up — Called, interested',
        createdAt: new Date(),
      });

      const result = await service.assign('org-1', 'lead-1', {
        assignedToId: 'sales-9',
        status: 'follow_up',
        note: 'Called, interested',
      }, actor());

      expect(prisma.lead.update).toHaveBeenCalledWith({
        where: { id: 'lead-1' },
        data: { assignedToId: 'sales-9', status: 'follow_up' },
        include: expect.anything() as never,
      });
      expect(prisma.activityEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            type: 'status_updated',
            text: expect.stringContaining('Called, interested'),
          }),
        }),
      );
      expect(result.assignedTo?.name).toBe('Rohit Menon');
    });

    it('rejects a pipeline status change without a note', async () => {
      prisma.lead.findFirst.mockResolvedValue(foundLead);
      prisma.user.findFirst.mockResolvedValue({ id: 'sales-9' });

      await expect(
        service.assign('org-1', 'lead-1', {
          assignedToId: 'sales-9',
          status: 'follow_up',
        }, actor()),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.lead.update).not.toHaveBeenCalled();
    });

    it('unassigns a lead when assignedToId is null', async () => {
      prisma.lead.findFirst.mockResolvedValue({
        ...foundLead,
        assignedToId: 'sales-9',
      });
      prisma.lead.update.mockResolvedValue({
        id: 'lead-1',
        status: 'new',
        assignedTo: null,
      });

      const result = await service.assign('org-1', 'lead-1', {
        assignedToId: null,
      }, actor());

      expect(prisma.lead.update).toHaveBeenCalledWith({
        where: { id: 'lead-1' },
        data: { assignedToId: null },
        include: expect.anything() as never,
      });
      expect(result.assignedTo).toBeNull();
    });
  });

  describe('update — partial PATCH', () => {
    const existing = {
      id: 'lead-1',
      orgId: 'org-1',
      data: { fullName: 'A' },
      temperature: null,
      assignedToId: null,
    };

    // Built the way ValidationPipe({ transform: true }) builds it: a class
    // instance, which (ES2022+ class fields) owns every declared field as
    // undefined even though the client sent only `temperature`.
    function dtoOf(body: Record<string, unknown>): UpdateLeadDto {
      return plainToInstance(UpdateLeadDto, body);
    }

    beforeEach(() => {
      prisma.lead.findFirst.mockResolvedValue(existing);
      prisma.lead.update.mockResolvedValue({ ...existing, id: 'lead-1' });
      jest.spyOn(service, 'getById').mockResolvedValue({} as never);
    });

    it('writes only the lead type when only the lead type is sent', async () => {
      await service.update('org-1', 'lead-1', actor(), dtoOf({ temperature: 'hot' }));

      expect(prisma.lead.update).toHaveBeenCalledWith({
        where: { id: 'lead-1' },
        data: { temperature: 'hot' },
      });
      expect(prisma.activityEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ text: 'Lead type set to Hot Lead' }),
        }),
      );
    });

    it('still clears a field sent as null', async () => {
      await service.update('org-1', 'lead-1', actor(), dtoOf({ city: null }));

      expect(prisma.lead.update).toHaveBeenCalledWith({
        where: { id: 'lead-1' },
        data: { city: null },
      });
    });

    describe('standalone unit', () => {
      const sent = () => prisma.lead.update.mock.calls.at(-1)![0].data as Record<string, unknown>;

      it('links the unit, drops the project and defaults to the unit manager', async () => {
        prisma.lead.findFirst.mockResolvedValue({ ...existing, projectId: 'p1' });
        prisma.unit.findFirst.mockResolvedValue({ id: 'unit-1', managerId: 'mgr-1' });
        prisma.user.findFirst.mockResolvedValue({ id: 'mgr-1', firstName: 'Meera', lastName: null, email: 'm@x.com' });

        await service.update('org-1', 'lead-1', actor(), dtoOf({ projectId: null, unitId: 'unit-1', assignedToId: null }));
        // A deleted project's name is kept, for when the unit / project is cleared again.
        expect(prisma.lead.update.mock.calls[0][0].data).not.toHaveProperty('deletedProjectName');

        expect(prisma.unit.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: 'unit-1', orgId: 'org-1', projectId: null } }),
        );
        expect(sent()).toEqual({
          data: { fullName: 'A', unitId: 'unit-1' },
          projectId: null,
          assignedToId: 'mgr-1',
        });
        expect(prisma.activityEvent.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ text: expect.stringContaining('Meera') }),
          }),
        );
      });

      it('removes the unit, under any captured key, when moved to a project', async () => {
        prisma.lead.findFirst.mockResolvedValue({
          ...existing,
          data: { fullName: 'A', unitId: 'unit-1', 'Unit ID': 'unit-1' },
        });
        prisma.project.findFirst.mockResolvedValue({ id: 'p1', managerId: 'mgr-1' });
        await service.update('org-1', 'lead-1', actor(), dtoOf({ projectId: 'p1', unitId: null }));
        expect(sent()).toMatchObject({ projectId: 'p1' });
        expect(sent().data).toEqual({ fullName: 'A' });
      });

      it('leaves the captured data alone when no unit is sent', async () => {
        prisma.project.findFirst.mockResolvedValue({ id: 'p1', managerId: 'mgr-1' });
        await service.update('org-1', 'lead-1', actor(), dtoOf({ projectId: 'p1' }));
        expect(sent()).not.toHaveProperty('data');
      });

      it('rejects a unit outside the org, and a unit sent with a project', async () => {
        prisma.unit.findFirst.mockResolvedValue(null);
        await expect(
          service.update('org-1', 'lead-1', actor(), dtoOf({ unitId: 'other' })),
        ).rejects.toThrow('Standalone unit not found');
        prisma.project.findFirst.mockResolvedValue({ id: 'p1' });
        await expect(
          service.update('org-1', 'lead-1', actor(), dtoOf({ unitId: 'u', projectId: 'p1' })),
        ).rejects.toThrow('not both');
      });
    });
  });

  describe('listAssignableUsers', () => {
    it('returns members whose role grants CRM view, excluding admins/managers', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: 'sales-9',
          firstName: 'Rohit',
          lastName: 'Menon',
          email: 'r@x.com',
          userRoles: [{ role: { key: 'sales', name: 'Sales', status: 'active' } }],
        },
        {
          id: 'mgr-2',
          firstName: 'Meera',
          lastName: 'Rao',
          email: 'm@x.com',
          // Multi-role: also a manager — must be excluded even though `sales`
          // would otherwise qualify (the picker/API mismatch bug).
          userRoles: [
            { role: { key: 'manager', name: 'Manager', status: 'active' } },
            { role: { key: 'sales', name: 'Sales', status: 'active' } },
          ],
        },
      ]);

      const { data } = await service.listAssignableUsers('org-1');

      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          // Paused users (billing v2) aren't offered.
          where: { orgId: 'org-1', status: 'active', billingPausedAt: null },
        }),
      );
      expect(data.map((u) => u.id)).toEqual(['sales-9']);
      expect(data[0].name).toBe('Rohit Menon');
    });
  });
});
