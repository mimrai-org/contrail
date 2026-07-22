/**
 * Shared between proxy.ts (edge — mints the cookie) and server code (reads
 * it). Constant-only module: proxy cannot import anything that pulls in
 * next/headers.
 */
export const VISITOR_COOKIE = "contrail_visitor";
