import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getClient, hashSecret, randomToken } from "@/lib/oauth";
import { requireUser } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CODE_MINUTES = 2;

/** Handles the "Allow" / "Cancel" submit from /oauth/authorize. Issues a one-time, 2-minute authorization code. */
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const get = (k: string) => String(form.get(k) ?? "");
  const client_id = get("client_id");
  const redirect_uri = get("redirect_uri");
  const scope = get("scope") || null;
  const state = get("state");
  const code_challenge = get("code_challenge");
  const code_challenge_method = get("code_challenge_method");
  const decision = get("decision");

  let me;
  try {
    me = await requireUser(req); // same-origin form post; checkOrigin applies as for any other mutation
  } catch {
    const qp = new URLSearchParams({ client_id, redirect_uri, scope: scope ?? "", state, code_challenge, code_challenge_method, response_type: "code" });
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent("/oauth/authorize?" + qp.toString())}`, req.url), 303);
  }

  const client = await getClient(client_id);
  if (!client || !client.redirect_uris.includes(redirect_uri) || code_challenge_method !== "S256" || !code_challenge) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const back = new URL(redirect_uri);
  if (decision !== "allow") {
    back.searchParams.set("error", "access_denied");
    if (state) back.searchParams.set("state", state);
    return NextResponse.redirect(back, 303);
  }

  const code = randomToken();
  await query(
    `INSERT INTO dbo.oauth_codes (code_hash, client_id, user_id, redirect_uri, scope, code_challenge, expires_at)
     VALUES (@h, @c, @u, @r, @s, @cc, DATEADD(minute, @m, SYSUTCDATETIME()))`,
    { h: hashSecret(code), c: client_id, u: me.id, r: redirect_uri, s: scope, cc: code_challenge, m: CODE_MINUTES }
  );

  back.searchParams.set("code", code);
  if (state) back.searchParams.set("state", state);
  return NextResponse.redirect(back, 303);
}
