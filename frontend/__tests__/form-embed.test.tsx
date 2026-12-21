import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextRequest } from "next/server";
import { EmbedCodePanel } from "@/components/forms/EmbedCodePanel";
import { FormWebsiteLabel, useFormWebsites } from "@/components/forms/FormWebsite";
import { DynamicLeadForm } from "@/components/openpage/dynamic-lead-form";
import EmbedFormPage from "@/app/embed/form/[embedId]/page";
import { EmbedTokenProvider, embedParent } from "@/lib/openpage/embed-session";
import { embedSnippet, iframeSnippet, newFormDefinition, saveFormLibrary } from "@/lib/openpage/forms-store";
import type { BackedForm } from "@/lib/openpage/forms-backend";
import type { FormEmbedDomain } from "@/lib/types";
import { proxy } from "@/proxy";

const ROW_ID = "0b6f3c52-7a0e-4b53-9a55-6f7f0c1d2e3f";

type Handler = (url: string, init: RequestInit) => { status?: number; body: unknown };

/** Every API call made, answered by `handler`. */
function mockApi(handler: Handler) {
  const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      calls.push({
        method: init.method ?? "GET",
        url,
        body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      });
      const { status = 200, body } = handler(url, init);
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

function sampleForm(): BackedForm {
  const def = newFormDefinition(undefined, "Site visit");
  return {
    ...def,
    id: "form-site-visit",
    embed: { id: "emb-site-visit", allowExternal: true },
    fields: [{ id: "name", type: "text", label: "Full name", placeholder: "Your name", required: true }],
    backendId: ROW_ID,
  } as BackedForm;
}

function record(form: BackedForm) {
  const { backendId, ...content } = form;
  return { id: backendId, orgId: "org-1", name: form.name, content, createdAt: "", updatedAt: "" };
}

beforeEach(() => {
  // jsdom has no ResizeObserver; the embed page uses it to report its height.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // Nor font loading, which the page renderer uses.
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: () => Promise.resolve([]) },
  });
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterAll(() => {
  Reflect.deleteProperty(document, "fonts");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("proxy", () => {
  const request = (url: string) => new NextRequest(url, { headers: { host: new URL(url).host } });

  it("lets any website frame the embed page, so a blocked form is blank space", async () => {
    const calls = mockApi(() => ({ body: {} }));
    const res = await proxy(request(`http://localhost:3001/embed/form/${ROW_ID}`));
    expect(res.headers.get("content-security-policy")).toBe("frame-ancestors *");
    expect(res.headers.get("cache-control")).toBe("no-store");
    // The server decides when the page opens the form, not this header.
    expect(calls).toHaveLength(0);
  });

  it("leaves other pages and custom domains as they were", async () => {
    const calls = mockApi(() => ({ body: {} }));
    const page = await proxy(request("http://localhost:3001/org/forms"));
    expect(page.headers.get("content-security-policy")).toBeNull();
    const site = await proxy(request("https://skyline.in/offers"));
    expect(site.headers.get("x-middleware-rewrite")).toContain("/org-site");
    const login = await proxy(request("https://skyline.in/login"));
    expect(login.headers.get("x-middleware-next")).toBe("1");
    expect(calls).toHaveLength(0);
  });
});

describe("embed code", () => {
  it("uses the saved form's id and sends the page's address", () => {
    const iframe = iframeSnippet(ROW_ID, "https://app.test");
    expect(iframe).toContain(`src="https://app.test/embed/form/${ROW_ID}"`);
    expect(iframe).toContain('referrerpolicy="no-referrer-when-downgrade"');
    expect(embedSnippet(ROW_ID, "https://app.test")).toContain(`data-prestate-form="${ROW_ID}"`);
  });

  it("embed.js sends the page's address too", () => {
    document.body.innerHTML = `<div data-prestate-form="${ROW_ID}"></div>`;
    const script = readFileSync(join(process.cwd(), "public", "embed.js"), "utf8");
    new Function(script)();
    const iframe = document.querySelector("iframe");
    expect(iframe?.getAttribute("src")).toContain(`/embed/form/${ROW_ID}`);
    expect(iframe?.referrerPolicy).toBe("no-referrer-when-downgrade");
    document.body.innerHTML = "";
  });
});

describe("embedParent", () => {
  const win = (over: Record<string, unknown>) => {
    const w: Record<string, unknown> = { location: {}, document: { referrer: "" }, ...over };
    w.parent ??= w;
    return w as unknown as Window;
  };
  const otherSite = {
    get location(): never {
      throw new DOMException("cross-origin", "SecurityError");
    },
  };

  it("knows when the form is opened on its own", () => {
    expect(embedParent(win({}))).toEqual({ framed: false });
  });

  it("uses the browser's own answer first", () => {
    expect(
      embedParent(
        win({
          parent: otherSite,
          location: { ancestorOrigins: ["https://abc.com", "https://top.com"] },
          document: { referrer: "https://other.com/" },
        }),
      ),
    ).toEqual({ framed: true, parentOrigin: "https://abc.com" });
  });

  it("falls back to a same-host parent, then the referrer, then unknown", () => {
    expect(embedParent(win({ parent: { location: { origin: "https://app.test" } } }))).toEqual({
      framed: true,
      parentOrigin: "https://app.test",
    });
    expect(embedParent(win({ parent: otherSite, document: { referrer: "https://abc.com/contact" } }))).toEqual({
      framed: true,
      parentOrigin: "https://abc.com",
    });
    expect(embedParent(win({ parent: otherSite }))).toEqual({ framed: true });
  });
});

describe("submitting", () => {
  const fillAndSubmit = () => {
    fireEvent.change(screen.getByPlaceholderText("Your name"), { target: { value: "Asha" } });
    const button = screen.getAllByRole("button").find((b) => (b as HTMLButtonElement).type === "submit") ?? screen.getAllByRole("button")[0];
    fireEvent.click(button);
  };
  const leadCalls = (calls: ReturnType<typeof mockApi>) => calls.filter((c) => c.url === "/api/org/leads");

  it("an internal page submits exactly as before, with no token", async () => {
    const calls = mockApi(() => ({ body: { ok: true } }));
    render(<DynamicLeadForm form={sampleForm()} live pageId="page-1" place="test" />);
    fillAndSubmit();
    await waitFor(() => expect(leadCalls(calls)).toHaveLength(1));
    expect(leadCalls(calls)[0].body).not.toHaveProperty("embedToken");
    expect(calls.some((c) => c.url.includes("embed-session"))).toBe(false);
  });

  it("an embed gets a new token for the submission", async () => {
    const calls = mockApi(() => ({ body: { ok: true } }));
    const getToken = vi.fn().mockResolvedValue("fresh-token");
    render(
      <EmbedTokenProvider value={getToken}>
        <DynamicLeadForm form={sampleForm()} live pageId={`embed_${ROW_ID}`} place="test" />
      </EmbedTokenProvider>,
    );
    expect(getToken).not.toHaveBeenCalled();
    fillAndSubmit();
    await waitFor(() => expect(leadCalls(calls)).toHaveLength(1));
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(leadCalls(calls)[0].body).toMatchObject({
      landingPageId: `embed_${ROW_ID}`,
      embedToken: "fresh-token",
    });
  });

  it("calls the webhook only after the lead is saved", async () => {
    const form = { ...sampleForm(), webhookUrl: "https://hooks.test/lead" } as BackedForm;
    const denied = mockApi((url) => (url === "/api/org/leads" ? { status: 403, body: { message: "Not allowed here" } } : { body: {} }));
    render(
      <EmbedTokenProvider value={() => Promise.resolve("t")}>
        <DynamicLeadForm form={form} live pageId={`embed_${ROW_ID}`} place="test" />
      </EmbedTokenProvider>,
    );
    fillAndSubmit();
    expect(await screen.findByText("Not allowed here")).toBeInTheDocument();
    expect(denied.some((c) => c.url.startsWith("https://hooks.test"))).toBe(false);
    cleanup();

    const saved = mockApi(() => ({ body: { ok: true } }));
    render(
      <EmbedTokenProvider value={() => Promise.resolve("t")}>
        <DynamicLeadForm form={form} live pageId={`embed_${ROW_ID}`} place="test" />
      </EmbedTokenProvider>,
    );
    fillAndSubmit();
    await waitFor(() => expect(saved.some((c) => c.url.startsWith("https://hooks.test"))).toBe(true));
    const order = saved.map((c) => c.url);
    expect(order.indexOf("/api/org/leads")).toBeLessThan(order.findIndex((u) => u.startsWith("https://hooks.test")));
  });

  it("sends nothing if no token can be issued", async () => {
    const calls = mockApi(() => ({ body: {} }));
    render(
      <EmbedTokenProvider value={() => Promise.reject(new Error("Removed website"))}>
        <DynamicLeadForm form={sampleForm()} live pageId={`embed_${ROW_ID}`} place="test" />
      </EmbedTokenProvider>,
    );
    fillAndSubmit();
    expect(await screen.findByText("Removed website")).toBeInTheDocument();
    expect(leadCalls(calls)).toHaveLength(0);
  });
});

describe("embed page", () => {
  const open = async (ref: string) => {
    const params = Promise.resolve({ embedId: ref });
    await act(async () => {
      render(<EmbedFormPage params={params} />);
      await params;
    });
  };
  const frameIt = () =>
    vi.spyOn(window, "parent", "get").mockReturnValue({
      postMessage: vi.fn(),
      location: { origin: "https://abc.com" },
    } as unknown as Window);

  it("shows the form the server returns", async () => {
    const calls = mockApi(() => ({ body: { form: record(sampleForm()), token: "t" } }));
    frameIt();
    await open(ROW_ID);
    expect(await screen.findByPlaceholderText("Your name")).toBeInTheDocument();
    expect(calls[0]).toMatchObject({
      method: "POST",
      url: `/api/public/forms/embed-session/${ROW_ID}`,
      body: { framed: true, parentOrigin: "https://abc.com" },
    });
  });

  it.each([
    [403, /not available on this page/],
    [500, /couldn't be loaded/],
  ])("opened directly, on %i shows a message, not a copy saved in this browser", async (status, message) => {
    saveFormLibrary([sampleForm()]);
    mockApi(() => ({ status, body: { message: "x" } }));
    await open("emb-site-visit");
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Your name")).toBeNull();
  });

  it("previews a browser copy only when opened directly and not saved", async () => {
    saveFormLibrary([sampleForm()]);
    mockApi(() => ({ status: 404, body: { message: "Form not found" } }));
    await open("emb-site-visit");
    expect(await screen.findByPlaceholderText("Your name")).toBeInTheDocument();
    cleanup();

    frameIt();
    const calls = mockApi(() => ({ status: 404, body: { message: "Form not found" } }));
    await open("emb-site-visit");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByPlaceholderText("Your name")).toBeNull();
    expect(document.body.textContent).toBe("");
  });

  it.each([403, 404, 500])("in an iframe, stays blank on %i (e.g. a website that isn't verified)", async (status) => {
    saveFormLibrary([sampleForm()]);
    const calls = mockApi(() => ({ status, body: { message: "x" } }));
    frameIt();
    await open(ROW_ID);
    // Blank while loading too.
    expect(document.body.textContent).toBe("");
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => {});
    expect(document.body.textContent).toBe("");
    expect(screen.queryByPlaceholderText("Your name")).toBeNull();
  });
});

describe("EmbedCodePanel", () => {
  const domain = (over: Partial<FormEmbedDomain> = {}): FormEmbedDomain => ({
    id: "d1",
    domain: "abc.com",
    projectName: null,
    fileName: "bigestate-verify-0123456789abcdef.txt",
    verified: false,
    verifiedHosts: [],
    verifiedAt: null,
    lastCheckedAt: null,
    ...over,
  });
  const base = `/api/org/forms/${ROW_ID}/embed-domains`;
  const codeShown = () => document.body.textContent?.includes(`/embed/form/${ROW_ID}`) ?? false;

  it("shows code only after the website is verified", async () => {
    const calls = mockApi((url, init) => {
      if (url === base && init.method === "POST") return { body: domain() };
      if (url === `${base}/d1/verify`) return { body: domain({ verified: true, verifiedHosts: ["abc.com"] }) };
      return { body: [] };
    });
    const onChange = vi.fn();
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit onChange={onChange} />);
    const input = await screen.findByLabelText("Website domain");
    expect(screen.queryByText(/Check the spelling/)).toBeNull();
    expect(codeShown()).toBe(false);

    // The project name comes first, above the website, and is required.
    const nameBox = screen.getByRole("textbox", { name: "Project name" });
    expect(nameBox.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(input, { target: { value: " abc.com " } });
    expect(screen.getByRole("button", { name: "Add website" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Project name" }), { target: { value: " Saritha Serena " } });
    fireEvent.click(screen.getByRole("button", { name: "Add website" }));
    const card = await screen.findByTestId("embed-domain-abc.com");
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ domain: "abc.com", projectName: "Saritha Serena" });
    expect(within(card).getByText("Not verified")).toBeInTheDocument();
    expect(codeShown()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.click(within(card).getByRole("button", { name: "Verify" }));
    expect(await within(card).findByText("Verified")).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(2);
    // Nothing left to do once it's verified: no Download, Verify or Delete.
    expect(within(card).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByLabelText("Website domain")).toBeNull();
    expect(codeShown()).toBe(true);
    expect(document.body.textContent).toContain('referrerpolicy="no-referrer-when-downgrade"');
    // IDs for internal pages are always there.
    expect(screen.getByText("emb-site-visit")).toBeInTheDocument();
  });

  it("reuses a website verified for another form: code at once, no file", async () => {
    const calls = mockApi((url, init) =>
      url === base && init.method === "POST"
        ? { body: domain({ verified: true, verifiedHosts: ["abc.com", "www.abc.com"] }) }
        : { body: [] },
    );
    const onChange = vi.fn();
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit onChange={onChange} />);
    fireEvent.change(await screen.findByLabelText("Website domain"), { target: { value: "abc.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Project name" }), { target: { value: " Saritha Serena " } });
    fireEvent.click(screen.getByRole("checkbox", { name: /already verified for another of my forms/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use verified website" }));

    const card = await screen.findByTestId("embed-domain-abc.com");
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      domain: "abc.com",
      useVerified: true,
      projectName: "Saritha Serena",
    });
    expect(within(card).getByText("Verified")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /Download file|Verify/ })).toBeNull();
    expect(codeShown()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("shows why a website can't be reused under the checkbox, and the normal way still works", async () => {
    const calls = mockApi((url, init) => {
      if (url !== base || init.method !== "POST") return { body: [] };
      const body = JSON.parse(String(init.body)) as { useVerified?: boolean };
      return body.useVerified
        ? { status: 400, body: { message: "abc.com isn't verified for any of your other forms yet." } }
        : { body: domain() };
    });
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    fireEvent.change(await screen.findByLabelText("Website domain"), { target: { value: "abc.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Project name" }), { target: { value: " Saritha Serena " } });
    const box = screen.getByRole("checkbox", { name: /already verified for another of my forms/ });
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Use verified website" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("isn't verified for any of your other forms");
    // Right under the checkbox.
    expect(box.closest("label")?.nextElementSibling).toBe(alert);
    expect(codeShown()).toBe(false);

    fireEvent.click(box);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add website" }));
    const card = await screen.findByTestId("embed-domain-abc.com");
    expect(within(card).getByText("Not verified")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([
      { domain: "abc.com", useVerified: true, projectName: "Saritha Serena" },
      { domain: "abc.com", projectName: "Saritha Serena" },
    ]);
  });

  it("explains why verification failed, and keeps the code hidden", async () => {
    mockApi((url) =>
      url.endsWith("/verify") ? { status: 400, body: { message: "The file wasn't found at https://abc.com/x.txt." } } : { body: [domain()] },
    );
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The file wasn't found");
    // Still there to try again, after a reminder about the www address.
    expect(screen.getByRole("button", { name: "Verify" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "the www address" })).toHaveAttribute(
      "href",
      "https://www.abc.com/bigestate-verify-0123456789abcdef.txt",
    );
    expect(codeShown()).toBe(false);
  });

  it.each([
    ["an unverified", domain()],
    ["a verified", domain({ verified: true, verifiedHosts: ["abc.com"] })],
  ])("with %s website, can't add another", async (_name, website) => {
    mockApi(() => ({ body: [website] }));
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    await screen.findByTestId("embed-domain-abc.com");
    expect(screen.queryByLabelText("Website domain")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add website" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /Download file|Verify|Delete/ })).toHaveLength(website.verified ? 0 : 3);
  });

  it("deletes an unverified website, then another can be added", async () => {
    const calls = mockApi((url, init) => {
      if (init.method === "DELETE") return { body: { deleted: true } };
      if (init.method === "POST") return { body: domain({ id: "d2", domain: "xyz.com" }) };
      return { body: [domain()] };
    });
    const onChange = vi.fn();
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit onChange={onChange} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const input = await screen.findByLabelText("Website domain");
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`${base}/d1`);
    expect(screen.queryByTestId("embed-domain-abc.com")).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "xyz.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Project name" }), { target: { value: " Saritha Serena " } });
    fireEvent.click(screen.getByRole("button", { name: "Add website" }));
    expect(await screen.findByTestId("embed-domain-xyz.com")).toBeInTheDocument();
    expect(screen.queryByLabelText("Website domain")).toBeNull();
  });

  it("keeps the website if it can't be deleted", async () => {
    mockApi((_url, init) => (init.method === "DELETE" ? { status: 500, body: { message: "Server error" } } : { body: [domain()] }));
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByTestId("embed-domain-abc.com")).toBeInTheDocument();
    expect(screen.queryByLabelText("Website domain")).toBeNull();
  });

  it("shows the latest state if the website was verified or deleted elsewhere", async () => {
    let listed = [domain()];
    mockApi((_url, init) => {
      if (init.method !== "DELETE") return { body: listed };
      listed = [domain({ verified: true, verifiedHosts: ["abc.com"] })];
      return { status: 409, body: { message: "Already verified" } };
    });
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Verified")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Already verified");
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(codeShown()).toBe(true);
    cleanup();

    listed = [domain()];
    mockApi((_url, init) => {
      if (init.method !== "POST") return { body: listed };
      listed = [];
      return { status: 404, body: { message: "Website not found" } };
    });
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Verify" }));
    expect(await screen.findByLabelText("Website domain")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Website not found");
  });

  it("keeps the project name editable after adding, but never blank", async () => {
    const calls = mockApi((_url, init) =>
      init.method === "PATCH"
        ? { body: domain({ projectName: "New name" }) }
        : { body: [domain({ projectName: "Saritha Serena" })] },
    );
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    const nameBox = await screen.findByDisplayValue("Saritha Serena");
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    fireEvent.change(nameBox, { target: { value: "   " } });
    expect(save).toBeDisabled();
    fireEvent.change(nameBox, { target: { value: "New name" } });
    fireEvent.click(save);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ projectName: "New name" });
  });

  it("doesn't offer to add a website while loading, or if loading fails", async () => {
    mockApi(() => ({ status: 500, body: { message: "Server error" } }));
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit />);
    expect(screen.queryByLabelText("Website domain")).toBeNull();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Website domain")).toBeNull();
  });

  it("lets someone with view access download and copy, but not change anything", async () => {
    mockApi(() => ({ body: [domain()] }));
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit={false} />);
    expect(await screen.findByRole("button", { name: "Download file" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Website domain")).toBeNull();
    expect(screen.queryByRole("button", { name: /Verify|Delete/ })).toBeNull();
    cleanup();

    mockApi(() => ({ body: [domain({ verified: true, verifiedHosts: ["abc.com"] })] }));
    render(<EmbedCodePanel scope="org" form={sampleForm()} canEdit={false} />);
    await screen.findByText("Verified");
    expect(screen.queryByRole("button", { name: /Download file|Verify|Delete/ })).toBeNull();
    expect(codeShown()).toBe(true);
  });

  it("uses the Super Admin routes for platform forms", async () => {
    const calls = mockApi(() => ({ body: [] }));
    render(<EmbedCodePanel scope="admin" form={sampleForm()} canEdit />);
    await screen.findByLabelText("Website domain");
    expect(calls[0].url).toBe(`/api/admin/forms/${ROW_ID}/embed-domains`);
  });
});

describe("website shown on each form", () => {
  function List({ scope }: { scope: "org" | "admin" }) {
    const { websites, reload } = useFormWebsites(scope);
    return (
      <>
        <button onClick={reload}>reload</button>
        {["f1", "f2", "f3"].map((id) => (
          <div key={id} data-testid={id}>
            <FormWebsiteLabel websites={websites} formId={id} />
          </div>
        ))}
      </>
    );
  }

  it("shows each form's own website and status, and updates on reload", async () => {
    let verified = false;
    const calls = mockApi(() => ({
      body: [
        { formId: "f1", domain: "abc.com", verified: true },
        { formId: "f2", domain: "xyz.com", verified },
      ],
    }));
    render(<List scope="org" />);
    expect(await screen.findByText("abc.com")).toBeInTheDocument();
    expect(calls[0].url).toBe("/api/org/forms/embed-domains/all");
    expect(screen.getByTestId("f1")).toHaveTextContent("abc.comVerified");
    expect(screen.getByTestId("f2")).toHaveTextContent("xyz.comNot verified");
    expect(screen.getByTestId("f3")).toHaveTextContent("No external page");

    verified = true;
    fireEvent.click(screen.getByText("reload"));
    await waitFor(() => expect(screen.getByTestId("f2")).not.toHaveTextContent("Not verified"));
  });

  it("uses the Super Admin route, and says nothing if loading fails", async () => {
    const calls = mockApi(() => ({ status: 500, body: { message: "x" } }));
    render(<List scope="admin" />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toBe("/api/admin/forms/embed-domains/all");
    await act(async () => {});
    expect(screen.getByTestId("f3")).toBeEmptyDOMElement();
  });
});
