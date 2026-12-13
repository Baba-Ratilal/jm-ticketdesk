import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getClient, hashSecret, issueTokenPair, pkceOk } from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store", Pragma: "no-cache", "Access-Control-Allow-Origin": "*" };
const oauthError = (status: number, error: string, description?: string) =>
  NextResponse.json({ error, ...(description ? { error_description: description } : {}) }, { status, headers: noStore });

async function readBody(req: NextRequest): Promise<Record<string, string>> {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/json")) return req.json().catch(() => ({}));
  const form = await req.formData().catch(() => null);
  if (!form) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) out[k] = String(v);
  return out;
}

/** Token endpoint for the MCP OAuth connector: authorization_code (+PKCE) and refresh_token grants. */
export async function POST(req: NextRequest) {
  const b = await readBody(req);
  const grant_type = b.grant_type;

  if (grant_type === "authorization_code") {
    const { code, redirect_uri, client_id, code_verifier } = b;
    if (!code || !redirect_uri || !client_id || !code_verifier) return oauthError(400, "invalid_request", "Missing code, redirect_uri, client_id or code_verifier");

    const [row] = await query<any>(
      `SELECT id, client_id, user_id, redirect_uri, scope, code_challenge, used, expires_at
         FROM dbo.oauth_codes WHERE code_hash=@h`,
      { h: hashSecret(code) }
    );
    if (!row || row.used || new Date(row.expires_at) < new Date()) return oauthError(400, "invalid_grant", "That code is unknown, used or expired");
    if (row.client_id !== client_id || row.redirect_uri !== redirect_uri) return oauthError(400, "invalid_grant", "client_id or redirect_uri does not match");
    if (!pkceOk(code_verifier, row.code_challenge)) return oauthError(400, "invalid_grant", "code_verifier does not match");

    await query("UPDATE dbo.oauth_codes SET used=1 WHERE id=@id", { id: row.id });
    const { access, refresh, expiresIn } = await issueTokenPair(row.user_id, client_id, row.scope);
    return NextResponse.json(
      { access_token: access, token_type: "Bearer", expires_in: expiresIn, refresh_token: refresh, scope: row.scope || undefined },
      { headers: noStore }
    );
  }

  if (grant_type === "refresh_token") {
    const { refresh_token, client_id } = b;
    if (!refresh_token) return oauthError(400, "invalid_request", "Missing refresh_token");

    const [row] = await query<any>(
      `SELECT id, client_id, user_id, scope, revoked, refresh_expires_at FROM dbo.oauth_tokens WHERE refresh_hash=@h`,
      { h: hashSecret(refresh_token) }
    );
    if (!row || row.revoked || !row.refresh_expires_at || new Date(row.refresh_expires_at) < new Date())
      return oauthError(400, "invalid_grant", "That refresh token is unknown, revoked or expired");
    if (client_id && row.client_id !== client_id) return oauthError(400, "invalid_grant", "client_id does not match");

    // rotate: this refresh token can only be used once
    await query("UPDATE dbo.oauth_tokens SET revoked=1 WHERE id=@id", { id: row.id });
    const { access, refresh, expiresIn } = await issueTokenPair(row.user_id, row.client_id, row.scope);
    return NextResponse.json(
      { access_token: access, token_type: "Bearer", expires_in: expiresIn, refresh_token: refresh, scope: row.scope || undefined },
      { headers: noStore }
    );
  }

  const client = b.client_id ? await getClient(b.client_id) : null;
  if (b.client_id && !client) return oauthError(400, "invalid_client", "Unknown client_id");
  return oauthError(400, "unsupported_grant_type", "Use authorization_code or refresh_token");
}
