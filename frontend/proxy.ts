import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hostname, platformHosts } from "@/lib/platform-hosts";
import { embedFramePolicy, embedRefFromPath } from "@/lib/openpage/embed-policy";

const PLATFORM_HOSTS = platformHosts();

function isCustomDomain(host: string): boolean {
  const h = hostname(host);
  if (!h || PLATFORM_HOSTS.has(h)) return false;
  return h.includes(".");
}

export async function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  if (!isCustomDomain(host)) {
    if (!request.nextUrl.pathname.startsWith("/embed/")) return NextResponse.next();
    // Each form has its own list of websites that may frame it, so this can't
    // be a fixed header in next.config.ts, and must never be cached.
    const response = NextResponse.next();
    response.headers.set(
      "Content-Security-Policy",
      await embedFramePolicy(embedRefFromPath(request.nextUrl.pathname)),
    );
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  const path = request.nextUrl.pathname;
  if (
    path.startsWith("/login") ||
    path.startsWith("/register") ||
    path.startsWith("/org") ||
    path.startsWith("/admin") ||
    path.startsWith("/change-password") ||
    path.startsWith("/forgot-password") ||
    path.startsWith("/org-site") ||
    path.startsWith("/preview") ||
    path.startsWith("/p/") ||
    path.startsWith("/live/") ||
    path.startsWith("/api")
  ) {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  // On custom domains, rewrite root or landing page subpaths to /org-site
  url.pathname = "/org-site";
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)"],
};
