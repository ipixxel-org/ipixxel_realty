import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const { getCrmLeadSubmissionHistory } = vi.hoisted(() => ({
  getCrmLeadSubmissionHistory: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ getCrmLeadSubmissionHistory }));

import { LeadSubmissionAudit, dedupeLeadChanges, leadFieldLabel } from "@/components/org/lead-submission-audit";

describe("LeadSubmissionAudit", () => {
  it("shows each repeat's changes, then the first submission", async () => {
    getCrmLeadSubmissionHistory.mockResolvedValue({
      updates: 2,
      entries: [
        {
          id: "s2",
          kind: "updated",
          at: "2026-12-04T07:34:00Z",
          formName: "Enquiry",
          source: "website",
          changes: [
            { field: "email", from: "rakesh@gmail.com", to: "rakesh1@gmail.com" },
            { field: "preferredFloor", from: null, to: "High" },
          ],
        },
        { id: "s1", kind: "updated", at: "2026-12-03T07:34:00Z", formName: "Enquiry", source: null, changes: [] },
        { id: "c", kind: "created", at: "2026-12-02T07:34:00Z", formName: "Enquiry", source: null, changes: [] },
      ],
    });

    render(<LeadSubmissionAudit leadId="lead-1" />);

    expect(await screen.findByText("rakesh1@gmail.com")).toBeInTheDocument();
    expect(screen.getByText("rakesh@gmail.com")).toBeInTheDocument();
    expect(screen.getByText("Preferred floor:")).toBeInTheDocument();
    expect(screen.getByText("Not set")).toBeInTheDocument();
    expect(screen.getByText(/Submitted again with no changes/)).toBeInTheDocument();
    expect(screen.getByText(/First submission — lead created \(Enquiry\)/)).toBeInTheDocument();
    expect(screen.getByText(/Updated 2 times\./)).toBeInTheDocument();
    expect(getCrmLeadSubmissionHistory).toHaveBeenCalledWith("lead-1");
  });
});

describe("LeadSubmissionAudit onLoaded", () => {
  it("fires once the log has loaded (used to clear the badge)", async () => {
    getCrmLeadSubmissionHistory.mockResolvedValue({
      updates: 0,
      entries: [{ id: "c", kind: "created", at: "2026-12-02T07:34:00Z", formName: null, source: null, changes: [] }],
    });
    const onLoaded = vi.fn();

    render(<LeadSubmissionAudit leadId="lead-2" onLoaded={onLoaded} />);

    expect(await screen.findByText(/First submission — lead created/)).toBeInTheDocument();
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it("does not fire when the log fails to load", async () => {
    getCrmLeadSubmissionHistory.mockRejectedValue(new Error("Network down"));
    const onLoaded = vi.fn();

    render(<LeadSubmissionAudit leadId="lead-3" onLoaded={onLoaded} />);

    expect(await screen.findByText("Network down")).toBeInTheDocument();
    expect(onLoaded).not.toHaveBeenCalled();
  });
});

describe("dedupeLeadChanges", () => {
  it("shows a form field and its standard copy only once", () => {
    expect(
      dedupeLeadChanges([
        { field: "phone", from: "+91 1", to: "+91 2" },
        { field: "Choose", from: "30×40", to: "30×50" },
        { field: "interestedIn", from: "30×40", to: "30×50" },
      ]),
    ).toEqual([
      { field: "phone", from: "+91 1", to: "+91 2" },
      { field: "interestedIn", from: "30×40", to: "30×50" },
    ]);
  });

  it("keeps both when the values differ", () => {
    const changes = [
      { field: "Choose", from: null, to: "Plot" },
      { field: "interestedIn", from: null, to: "30×40" },
    ];
    expect(dedupeLeadChanges(changes)).toEqual(changes);
  });

  it("leaves entries without standard fields alone", () => {
    const changes = [
      { field: "Arrange a free site visit for me", from: null, to: "yes" },
      { field: "Budget", from: null, to: "yes" },
    ];
    expect(dedupeLeadChanges(changes)).toEqual(changes);
  });
});

describe("leadFieldLabel", () => {
  it("names known fields and humanises the rest", () => {
    expect(leadFieldLabel("fullName")).toBe("Name");
    expect(leadFieldLabel("interestedIn")).toBe("Interested in");
    expect(leadFieldLabel("preferred_floor")).toBe("Preferred floor");
    expect(leadFieldLabel("siteVisitDate")).toBe("Site visit date");
  });
});
