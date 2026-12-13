import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { baseUrl } from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OAuth 2.0 Protected Resource Metadata (RFC 9728) — tells an MCP client which authorization server covers /api/mcp. */
export async function GET(req: NextRequest) {
  const base = baseUrl(req);
  return NextResponse.json(
    { resource: `${base}/api/mcp`, authorization_servers: [base] },
    { headers: { "Access-Control-Allow-Origin": "*" } }
  );
}
