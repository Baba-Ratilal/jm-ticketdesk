"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/Icon";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState<"id" | "reset">("id");
  const [loginId, setLoginId] = useState("");
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function requestCode(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const r = await api<{ message?: string }>("/api/login/forgot", { method: "POST", body: JSON.stringify({ loginId }) });
      setInfo(r.message || "If that User ID exists and has an email on file, we've sent a reset code to it.");
      setStep("reset");
    } catch (e: any) {
      setError(e?.message || "Something went wrong. Please try again.");
    }
    setBusy(false);
  }

  async function resend() {
    setError("");
    setBusy(true);
    try {
      const r = await api<{ message?: string }>("/api/login/forgot", { method: "POST", body: JSON.stringify({ loginId }) });
      setInfo(r.message || "A new code has been sent, if that User ID exists and has an email on file.");
    } catch (e: any) {
      setError(e?.message || "Could not send a new code.");
    }
    setBusy(false);
  }

  async function doReset(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (next !== again) return setError("The two new passwords do not match.");
    setBusy(true);
    try {
      await api("/api/login/reset", { method: "POST", body: JSON.stringify({ loginId, code: code.trim(), next }) });
      setDone(true);
      setTimeout(() => router.replace("/login"), 1500);
    } catch (e: any) {
      setError(e?.message || "Could not reset the password.");
      setBusy(false);
    }
  }

  return (
    <div className="loginwrap">
      <div className="logincard">
        <div className="loginhead">
          <Logo width={230} />
          <div>
            <h1>To Do Desk</h1>
            <p className="sub">Reset your password</p>
          </div>
        </div>

        {step === "id" ? (
          <form className="card pad form" onSubmit={requestCode}>
            <div>
              <h2 style={{ fontSize: 18 }}>Forgot your password?</h2>
              <p className="sub" style={{ marginTop: 4 }}>Enter your User ID. If the account has an email on file, we'll send it a reset code.</p>
            </div>
            {error && <p className="alert bad" role="alert">{error}</p>}
            <div>
              <label className="lbl" htmlFor="f_login">User ID</label>
              <input
                className="in"
                id="f_login"
                autoComplete="username"
                autoCapitalize="none"
                autoFocus
                required
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
              />
            </div>
            <button type="submit" disabled={busy} className="btn pri block" style={{ padding: "12px 14px" }}>
              {busy ? "Please wait…" : "Send reset code"}
            </button>
            <button type="button" className="btn block" onClick={() => router.replace("/login")}>Back to sign in</button>
          </form>
        ) : (
          <form className="card pad form" onSubmit={doReset}>
            <div>
              <h2 style={{ fontSize: 18 }}>Enter your code and new password</h2>
              {info && <p className="sub" style={{ marginTop: 4 }}>{info}</p>}
            </div>
            {done && <p className="alert ok">Password changed. Taking you to sign in…</p>}
            {error && <p className="alert bad" role="alert">{error}</p>}

            <div>
              <label className="lbl" htmlFor="r_code">6-digit code</label>
              <input
                className="in"
                id="r_code"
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
            <div>
              <label className="lbl" htmlFor="r_new">New password</label>
              <input className="in" id="r_new" type="password" autoComplete="new-password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
              <p className="fine" style={{ marginTop: 4 }}>At least 8 characters.</p>
            </div>
            <div>
              <label className="lbl" htmlFor="r_again">New password again</label>
              <input className="in" id="r_again" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
            </div>

            <button type="submit" disabled={busy || done} className="btn pri block" style={{ padding: "12px 14px" }}>
              {busy ? "Saving…" : "Reset password"}
            </button>
            <div className="acts" style={{ justifyContent: "space-between" }}>
              <button type="button" className="btn sm" disabled={busy} onClick={() => { setStep("id"); setCode(""); setError(""); }}>← Back</button>
              <button type="button" className="btn sm" disabled={busy} onClick={resend}>Send a new code</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
