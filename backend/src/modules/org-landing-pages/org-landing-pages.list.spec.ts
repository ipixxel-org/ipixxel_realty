import { OrgTrackingService } from '../org-tracking/org-tracking.service';
import { OrgLandingPagesService } from './org-landing-pages.service';

function makePrisma() {
  return {
    landingPage: {
      findMany: jest.fn().mockResolvedValue([{ id: 'lp1', children: [], orgDomainRequests: [] }]),
      findFirst: jest.fn().mockResolvedValue({ id: 'lp1' }),
      count: jest.fn().mockResolvedValue(1),
    },
    trackingEvent: {
      groupBy: jest.fn().mockResolvedValue([
        { landingPageId: 'lp1', eventType: 'page_view', _count: { _all: 74 } },
      ]),
      count: jest.fn().mockResolvedValue(96),
    },
    lead: {
      groupBy: jest.fn().mockResolvedValue([{ landingPageId: 'lp1', _count: { _all: 6 } }]),
      count: jest.fn().mockResolvedValue(6),
    },
  } as any;
}

describe('landing page counts', () => {
  it('filters rows and total by pageType, and reports saved leads', async () => {
    const prisma = makePrisma();
    const service = new OrgLandingPagesService(prisma, {} as never, {} as never);
    const res = await service.list('org-1', { pageType: 'landing' });
    const where = { orgId: 'org-1', pageType: 'landing' };
    expect(prisma.landingPage.findMany.mock.calls[0][0].where).toEqual(where);
    expect(prisma.landingPage.count).toHaveBeenCalledWith({ where });
    expect(res.data[0]).toMatchObject({ views: 74, leads: 6 });
  });

  it('still returns every page type when pageType is omitted', async () => {
    const prisma = makePrisma();
    const service = new OrgLandingPagesService(prisma, {} as never, {} as never);
    await service.list('org-1', {});
    expect(prisma.landingPage.count).toHaveBeenCalledWith({ where: { orgId: 'org-1' } });
  });

  it('stats ignores duplicate lead_submit events', async () => {
    const prisma = makePrisma();
    prisma.trackingEvent.groupBy.mockResolvedValue([
      { eventType: 'page_view', _count: { _all: 74 } },
      { eventType: 'lead_submit', _count: { _all: 22 } },
    ]);
    const res = await new OrgTrackingService(prisma).stats('org-1', 'lp1');
    expect(res).toMatchObject({ views: 74, leads: 6, total: 96 });
  });
});
