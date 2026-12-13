// OAuth 2.1 (authorization code + PKCE) so an MCP client such as Claude can sign in as a
// specific person and call the API on their behalf, without ever seeing their password.
// Mirrors the hashed, single-use-code pattern already used for sign-in codes and password resets.
import { createHash, createHmac, randomBytes } from "crypto";
import type { NextRequest } from "next/server";
import { query } from "./db";

/** Random URL-safe token, hex-encoded. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("hex");

/** Keyed hash so a stolen database row cannot be replayed as a live code/token. */
export const hashSecret = (secret: string) => createHmac("sha256", process.env.NEXTAUTH_SECRET ?? "").update(secret).digest("hex");

/** RFC 7636 "S256" check: base64url(sha256(code_verifier)) === code_challenge. */
export function pkceOk(verifier: string, challenge: string): boolean {
  if (!verifier || !challenge) return false;
  const got = createHash("sha256").update(verifier).digest("base64url");
  return got === challenge;
}

/**
 * The address this server is reachable at, for building absolute OAuth URLs. Prefers the
 * request's own forwarded host (so it is correct from the LAN IP, the public domain, or
 * localhost alike); falls back to NEXTAUTH_URL, then the known LAN address.
 */
export function baseUrl(req?: NextRequest | Request): string {
  if (req) {
    const h = req.headers;
    const proto = h.get("x-forwarded-proto") || (new URL(req.url).protocol === "https:" ? "https" : "http");
    const host = (h.get("x-forwarded-host") || h.get("host") || "").split(",")[0].trim();
    if (host) return `${proto}://${host}`;
  }
  return process.env.NEXTAUTH_URL || "http://192.168.1.5:3000";
}

export type OAuthClient = { client_id: string; name: string | null; redirect_uris: string[] };

export async function getClient(clientId: string): Promise<OAuthClient | null> {
  const [c] = await query<{ client_id: string; name: string | null; redirect_uris: string }>(
    "SELECT client_id, name, redirect_uris FROM dbo.oauth_clients WHERE client_id=@id",
    { id: clientId }
  );
  if (!c) return null;
  let uris: string[] = [];
  try {
    uris = JSON.parse(c.redirect_uris);
  } catch {}
  return { client_id: c.client_id, name: c.name, redirect_uris: uris };
}

const ACCESS_MINUTES = 60; // 1 hour access token
const REFRESH_DAYS = 180; // 6 month refresh token, rotated on every use

/** Issues a fresh access + refresh token pair for a user/client, invalidating none (caller revokes the old one). */
export async function issueTokenPair(userId: string, clientId: string, scope: string | null) {
  const access = randomToken();
  const refresh = randomToken();
  await query(
    `INSERT INTO dbo.oauth_tokens (access_hash, refresh_hash, client_id, user_id, scope, access_expires_at, refresh_expires_at)
     VALUES (@a, @r, @c, @u, @s, DATEADD(minute, @am, SYSUTCDATETIME()), DATEADD(day, @rd, SYSUTCDATETIME()))`,
    { a: hashSecret(access), r: hashSecret(refresh), c: clientId, u: userId, s: scope, am: ACCESS_MINUTES, rd: REFRESH_DAYS }
  );
  return { access, refresh, expiresIn: ACCESS_MINUTES * 60 };
}
