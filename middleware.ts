import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";
export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (req.nextUrl.hostname === "clients.seniorbydesign.com" && path === "/")
    return NextResponse.redirect(new URL("/portal", req.url));
  if (path.startsWith("/api/admin/") && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    if (req.headers.get("origin") !== req.nextUrl.origin)
      return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  // These scheduled GET handlers independently verify dedicated bearer secrets.
  if (req.method === "GET" && ["/api/portal/files/sync", "/api/portal/notifications", "/api/portal/quickbooks/sync"].includes(path))
    return NextResponse.next();
  const token = await getToken({ req });
  if (
    path === "/portal" || path.startsWith("/portal/") ||
    path === "/api/portal" || path.startsWith("/api/portal/") ||
    path === "/admin/portal" || path.startsWith("/admin/portal/")
  ) {
    if (!token && !path.startsWith("/api/"))
      return NextResponse.redirect(new URL("/account/login", req.url));
    // Database-backed portal handlers check current grants and memberships.
    if (!token)
      return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  }
  if (path === "/admin/login" || path.startsWith("/account"))
    return NextResponse.next();
  if (path.startsWith("/admin") || path.startsWith("/api/admin")) {
    const staff = token && ["admin", "team"].includes(String(token.role));
    if (!staff)
      return path.startsWith("/api/")
        ? NextResponse.json(
            { error: "SBD staff access required" },
            { status: token ? 403 : 401 },
          )
        : NextResponse.redirect(new URL("/account/login?staff=1", req.url));
    if (
      (path.startsWith("/admin/users") ||
        path.startsWith("/api/admin/users")) &&
      token.role !== "admin"
    )
      return path.startsWith("/api/")
        ? NextResponse.json(
            { error: "Administrator required" },
            { status: 403 },
          )
        : NextResponse.redirect(new URL("/admin", req.url));
  }
  if (path.startsWith("/portal") && !token)
    return NextResponse.redirect(new URL("/account/login", req.url));
  if (req.nextUrl.hostname === "clients.seniorbydesign.com" && path === "/")
    return NextResponse.redirect(new URL("/portal", req.url));
  return NextResponse.next();
}
export const config = {
  matcher: [
    "/",
    "/admin/:path*",
    "/api/admin/:path*",
    "/portal/:path*",
    "/api/portal/:path*",
    "/account/:path*",
  ],
};
