import { NextResponse, type NextRequest } from "next/server";

import { VISITOR_COOKIE } from "./lib/visitor-cookie";

/**
 * Ensures every request carries the anonymous Visitor id (CONTEXT.md) that
 * scopes Conversations. Set on the mutated request too, so the very first
 * server render already sees it via cookies().
 */
export default function proxy(request: NextRequest) {
  if (request.cookies.has(VISITOR_COOKIE)) return NextResponse.next();

  const visitorId = crypto.randomUUID();
  request.cookies.set(VISITOR_COOKIE, visitorId);
  const response = NextResponse.next({ request });
  response.cookies.set(VISITOR_COOKIE, visitorId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  return response;
}

export const config = {
  // Pages only — assets and API routes don't need a Visitor.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|fonts).*)"],
};
