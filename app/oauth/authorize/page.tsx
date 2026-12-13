import { redirect } from "next/navigation";
import { Logo } from "@/components/Icon";
import { getClient } from "@/lib/oauth";
import { requireUser } from "@/lib/server";
import type { DbUser } from "@/lib/server";

export const dynamic = "force-dynamic";

function ErrorCard({ title, message }: { title: string; message: string }) {
  return (
    <div className="loginwrap">
      <div className="logincard">
        <div className="loginhead">
          <Logo width={230} />
          <div>
            <h1>To Do Desk</h1>
            <p className="sub">Tasks, tickets and meeting actions</p>
          </div>
        </div>
        <div className="card pad">
          <h2 style={{ fontSize: 18, marginTop: 0 }}>{title}</h2>
          <p className="alert bad">{message}</p>
        </div>
      </div>
    </div>
  );
}

/**
 * Consent screen for an MCP client (Claude, say) asking to connect as the signed-in person.
 * Plain HTML form, no client JS: "Allow" posts to /api/oauth/authorize, which issues the code.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const qs = (k: string) => {
    const v = sp[k];
    return typeof v === "string" ? v : Array.isArray(v) ? v[0] ?? "" : "";
  };
  const client_id = qs("client_id");
  const redirect_uri = qs("redirect_uri");
  const response_type = qs("response_type") || "code";
  const scope = qs("scope");
  const state = qs("state");
  const code_challenge = qs("code_challenge");
  const code_challenge_method = qs("code_challenge_method") || "S256";
  const resource = qs("resource");

  if (response_type !== "code" || !client_id || !redirect_uri || !code_challenge || code_challenge_method !== "S256") {
    return (
      <ErrorCard
        title="This connection request is incomplete"
        message="The app trying to connect did not send everything needed (client_id, redirect_uri, and a PKCE code_challenge). Ask whoever is setting up the connection to try again."
      />
    );
  }

  const client = await getClient(client_id);
  if (!client || !client.redirect_uris.includes(redirect_uri)) {
    return (
      <ErrorCard
        title="Unknown connection"
        message="This app isn't registered, or its redirect address doesn't match what it originally gave us. Try adding the connector again."
      />
    );
  }

  let me: DbUser;
  try {
    me = await requireUser();
  } catch {
    const full = "/oauth/authorize?" + new URLSearchParams(sp as Record<string, string>).toString();
    redirect(`/login?next=${encodeURIComponent(full)}`);
  }

  return (
    <div className="loginwrap">
      <div className="logincard">
        <div className="loginhead">
          <Logo width={230} />
          <div>
            <h1>To Do Desk</h1>
            <p className="sub">Tasks, tickets and meeting actions</p>
          </div>
        </div>

        <form className="card pad form" method="POST" action="/api/oauth/authorize">
          <input type="hidden" name="client_id" value={client_id} />
          <input type="hidden" name="redirect_uri" value={redirect_uri} />
          <input type="hidden" name="scope" value={scope} />
          <input type="hidden" name="state" value={state} />
          <input type="hidden" name="code_challenge" value={code_challenge} />
          <input type="hidden" name="code_challenge_method" value={code_challenge_method} />
          <input type="hidden" name="resource" value={resource} />

          <div>
            <h2 style={{ fontSize: 18 }}>Connect {client.name || "an app"}?</h2>
            <p className="sub" style={{ marginTop: 4 }}>
              Signed in as <b>{me.full_name || me.login_id}</b> ({me.login_id})
            </p>
          </div>

          <p style={{ fontSize: 14, color: "var(--fg-2)", lineHeight: 1.5 }}>
            <b>{client.name || "This app"}</b> wants to see and manage your tasks in To Do Desk — the same things
            you can do yourself: view tasks given to you or by you, create tasks, and change status, remarks and
            target dates. It will act only as <b>{me.full_name || me.login_id}</b>, never as anyone else.
          </p>

          <div className="acts" style={{ justifyContent: "flex-end", gap: 10 }}>
            <button type="submit" name="decision" value="deny" className="btn">
              Cancel
            </button>
            <button type="submit" name="decision" value="allow" className="btn pri">
              Allow
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
