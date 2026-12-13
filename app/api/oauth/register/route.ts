import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { randomToken } from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const oauthError = (status: number, error: string, description: string) =>
  NextResponse.json({ error, error_description: description }, { status, headers: { "Access-Control-Allow-Origin": "*" } });

/**
 * Dynamic Client Registration (RFC 7591), minimal version. A new MCP client (Claude, say) calls this
 * once to get a client_id before it ever shows the person a sign-in screen. Public client only — no
 * secret is issued, because the client must use PKCE instead (token_endpoint_auth_method: "none").
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length) return oauthError(400, "invalid_client_metadata", "redirect_uris is required");
  for (const u of uris) {
    try {
      const p = new URL(u);
      if (p.protocol !== "https:" && !(p.protocol === "http:" && ["localhost", "127.0.0.1"].includes(p.hostname)))
        return oauthError(400, "invalid_client_metadata", "redirect_uris must be https (http allowed only for localhost)");
    } catch {
      return oauthError(400, "invalid_client_metadata", "redirect_uris must be valid URLs");
    }
  }

  const clientId = randomToken(16);
  const name = typeof body.client_name === "string" ? body.client_name.slice(0, 200) : null;
  await query("INSERT INTO dbo.oauth_clients (client_id, name, redirect_uris) VALUES (@id, @name, @uris)", {
    id: clientId,
    name,
    uris: JSON.stringify(uris),
  });

  return NextResponse.json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: uris,
      client_name: name,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    { status: 201, headers: { "Access-Control-Allow-Origin": "*" } }
  );
}
