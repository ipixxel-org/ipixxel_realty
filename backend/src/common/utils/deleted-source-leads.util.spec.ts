import { moveLeadsToOrgAdminTx } from './deleted-source-leads.util';

function txWith(admin: unknown) {
  return {
    user: { findFirst: jest.fn().mockResolvedValue(admin) },
    lead: { updateMany: jest.fn() },
    activityEvent: { createMany: jest.fn() },
  };
}
const args = {
  orgId: 'org-1',
  leads: [
    { id: 'l1', assignedToId: 'ravi' },
    { id: 'l2', assignedToId: 'admin-1' },
  ],
  mark: { deletedProjectName: 'Saritha' },
  reason: 'Project "Saritha" deleted',
  actorId: 'actor-1',
};

describe('moveLeadsToOrgAdminTx', () => {
  it('changes only the owner and the marker, and logs it', async () => {
    const tx = txWith({
      id: 'admin-1',
      firstName: 'Boss',
      lastName: null,
      email: 'b@x.test',
    });
    await moveLeadsToOrgAdminTx(tx as never, args);
    // Exact: no status, temperature or next action in the write.
    expect(tx.lead.updateMany).toHaveBeenCalledWith({
      where: { orgId: 'org-1', id: { in: ['l1', 'l2'] } },
      data: { deletedProjectName: 'Saritha', assignedToId: 'admin-1' },
    });
    expect(
      tx.activityEvent.createMany.mock.calls[0][0].data.map(
        (d: { text: string }) => d.text,
      ),
    ).toEqual([
      'Assigned to Boss · Project "Saritha" deleted',
      'Project "Saritha" deleted',
    ]);
  });

  it('keeps the current assignee when the org has no active admin', async () => {
    const tx = txWith(null);
    await moveLeadsToOrgAdminTx(tx as never, args);
    expect(tx.lead.updateMany.mock.calls[0][0].data).toEqual({
      deletedProjectName: 'Saritha',
    });
  });
});
