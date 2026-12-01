import { backendBaseUrl } from "@/lib/backend-url";

// The frame-ancestors header of the standalone form page (/embed/form/<ref>).
// The browser enforces it, so it is what keeps a form off other websites.
// Used by proxy.ts, on the server only.

const POLICY_TIMEOUT_MS = 3000;

/** The form ref in an embed page path, or null for any other /embed path. */
export function embedRefFromPath(pathname: string): string | null {
  const m = /^\/embed\/form\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

/**
 * 'self' plus the given origins. Each must be exactly an origin, so nothing
 * here can add a wildcard or another directive. http is for local dev only.
 */
export function frameAncestors(origins: unknown, production = process.env.NODE_ENV === "production"): string {
  const allowed = new Set<string>();
  for (const value of Array.isArray(origins) ? origins : []) {
    if (typeof value !== "string" || !/^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(value)) continue;
    if (value.startsWith("http://")) {
      const host = value.slice("http://".length).replace(/:\d+$/, "");
      if (production || (host !== "localhost" && !host.endsWith(".localhost"))) continue;
    }
    allowed.add(value);
  }
  return ["frame-ancestors", "'self'", ...allowed].join(" ");
}

/** Fails closed: without a clear answer, only our own pages can frame it. */
export async function embedFramePolicy(ref: string | null): Promise<string> {
  if (!ref) return frameAncestors([]);
  try {
    const res = await fetch(`${backendBaseUrl()}/public/forms/embed/${encodeURIComponent(ref)}/policy`, {
      cache: "no-store",
      signal: AbortSignal.timeout(POLICY_TIMEOUT_MS),
    });
    if (!res.ok) return frameAncestors([]);
    const body = (await res.json()) as { frameAncestors?: unknown } | null;
    return frameAncestors(body?.frameAncestors);
  } catch {
    return frameAncestors([]);
  }
}
