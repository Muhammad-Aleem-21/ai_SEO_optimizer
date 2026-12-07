import { NextResponse, type NextRequest } from "next/server";

// Runs before page requests. It only checks that a session cookie EXISTS to decide
// where to send the visitor. The real security check (verifying the JWT) happens in
// every API route through getUserId(), so a forged cookie never gets any data.
export function proxy(req: NextRequest) {
  const loggedIn = req.cookies.has("token");
  const { pathname } = req.nextUrl;
  const isAuthPage = pathname === "/login" || pathname === "/register";
  const isGuestAudit = pathname === "/audit/new";

  if (!loggedIn && !isAuthPage && !isGuestAudit) return NextResponse.redirect(new URL("/login", req.url));
  if (loggedIn && isAuthPage) return NextResponse.redirect(new URL("/dashboard", req.url));
  return NextResponse.next();
}

export const config = { matcher: ["/dashboard/:path*", "/audit/:path*", "/login", "/register"] };
