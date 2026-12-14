"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { Logo } from "@/components/Icon";
import { api } from "@/lib/api";

/** Only ever redirect back into this app (a single leading slash) — never off-site. */
function safeNext(n: string | null): string {
  if (!n || !n.startsWith("/") || n.startsWith("//")) return "/";
  return n;
}

function LoginForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const next = safeNext(sp.get("next"));
  const prefillId = sp.get("u") || "";
  const [loginId, setLoginId] = useState(prefillId);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"pw" | "otp">("pw");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");

  useEffect(() => {
    // already signed in? go straight to the app (or wherever we were headed)
    api("/api/me").then(() => router.replace(next)).catch(() => {});
  }, [router, next]);

  async function finish(otp: string) {
    const res = await signIn("credentials", { loginId, password, otp, redirect: false });
    if (res?.ok && !res.error) {
      router.replace(next);
      return;
    }
    setError(
      res?.error === "LOCKED" ? "Too many wrong attempts. This account is locked for 15 minutes — try again later or ask IT."
      : res?.error === "RATE_LIMITED" ? "Too many attempts. Wait a few minutes and try again."
      : res?.error === "OTP_INVALID" ? "That code is wrong or has expired. Check the email, or go back and ask for a new code."
      : "Wrong user ID or password, or the account is disabled."
    );
    setBusy(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (step === "otp") return await finish(code.trim());
      // step 1: check the password; if a code is needed it is emailed now
      const r = await api<{ otp: boolean; email?: string }>("/api/login/otp", { method: "POST", body: JSON.stringify({ loginId, password }) });
      if (r.otp) {
        setSentTo(r.email || "your email");
        setStep("otp");
        setCode("");
        setBusy(false);
        return;
      }
      await finish("");
    } catch (e: any) {
      setError(e?.message || "Could not sign in. Please try again.");
      setBusy(false);
    }
  }

  async function resend() {
    setError("");
    setBusy(true);
    try {
      const r = await api<{ email?: string }>("/api/login/otp", { method: "POST", body: JSON.stringify({ loginId, password }) });
      setSentTo(r.email || sentTo);
      setError("A new code has been sent.");
    } catch (e: any) {
      setError(e?.message || "Could not send a new code.");
    }
    setBusy(false);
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

        <form className="card pad form" onSubmit={submit}>
          <div>
            <h2 style={{ fontSize: 18 }}>{step === "pw" ? "Sign in" : "Enter your sign-in code"}</h2>
            <p className="sub" style={{ marginTop: 4 }}>{step === "pw" ? "Use your ERP user ID and password." : `We emailed a 6-digit code to ${sentTo}. It works for 10 minutes.`}</p>
          </div>

          {step === "pw" && prefillId && !error && <p className="alert ok">Account created — sign in with your new password.</p>}
          {error && <p className={`alert ${error.startsWith("A new code") ? "ok" : "bad"}`} role="alert">{error}</p>}

          {step === "otp" ? (
            <div>
              <label className="lbl" htmlFor="f_otp">6-digit code</label>
              <input
                className="in"
                id="f_otp"
                name="otp"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                autoComplete="one-time-code"
                autoFocus
                required
                style={{ letterSpacing: 8, fontSize: 22, textAlign: "center" }}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </div>
          ) : (
            <>
          <div>
              <label className="lbl" htmlFor="f_login">User ID</label>
              <input
                className="in"
                id="f_login"
                name="loginId"
                autoComplete="username"
                autoCapitalize="none"
                autoFocus
                required
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
              />
            </div>
            <div>
              <label className="lbl" htmlFor="f_pw">Password</label>
              <input
                className="in"
                id="f_pw"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <p style={{ marginTop: 6, textAlign: "right" }}>
                <a href="/forgot-password" style={{ color: "var(--accent)", textDecoration: "underline", fontSize: 13 }}>Forgot password?</a>
              </p>
            </div>
            </>
          )}

          <button type="submit" disabled={busy} className="btn pri block" style={{ padding: "12px 14px" }}>
            {busy ? "Please wait…" : step === "otp" ? "Verify and sign in" : "Sign in"}
          </button>
          {step === "pw" && (
            <p className="sub" style={{ textAlign: "center" }}>
              New here? <a href="/signup" style={{ color: "var(--accent)", textDecoration: "underline" }}>Create an account</a>
            </p>
          )}
          {step === "otp" && (
            <div className="acts" style={{ justifyContent: "space-between" }}>
              <button type="button" className="btn sm" disabled={busy} onClick={() => { setStep("pw"); setCode(""); setError(""); }}>← Back</button>
              <button type="button" className="btn sm" disabled={busy} onClick={resend}>Send a new code</button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
