import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hostname, platformHosts } from "@/lib/platform-hosts";

const PLATFORM_HOSTS = platformHosts();

function isCustomDomain(host: string): boolean {
  const h = hostname(host);
  if (!h || PLATFORM_HOSTS.has(h)) return false;
  return h.includes(".");
}

export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  if (!isCustomDomain(host)) {
    if (!request.nextUrl.pathname.startsWith("/embed/")) return NextResponse.next();
    // Any website may frame the embed page, so a blocked form shows as blank
    // space rather than the browser's error page. Whether the form opens (and
    // can be submitted) is decided by the server's embed session, and the page
    // stays blank when it refuses.
    const response = NextResponse.next();
    response.headers.set("Content-Security-Policy", "frame-ancestors *");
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
