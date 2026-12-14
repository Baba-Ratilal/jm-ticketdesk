"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/Icon";
import { api } from "@/lib/api";

type Options = { unit: string[]; department: string[]; designation: string[]; domains: string[] };

export default function SignupPage() {
  const router = useRouter();
  const [opts, setOpts] = useState<Options | null>(null);
  const [step, setStep] = useState<"form" | "code">("form");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [unit, setUnit] = useState("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [loginId, setLoginId] = useState("");

  useEffect(() => {
    api<Options>("/api/signup/options").then(setOpts).catch(() => setError("Could not load the sign-up form. Please refresh."));
  }, []);

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== again) return setError("The two passwords do not match.");
    setBusy(true);
    try {
      await api("/api/signup/start", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName, email, phone, unit, department, designation, password }),
      });
      setInfo(`We emailed a 6-digit code to ${email}. It works for 10 minutes.`);
      setStep("code");
    } catch (e: any) {
      setError(e?.message || "Something went wrong. Please try again.");
    }
    setBusy(false);
  }

  async function resend() {
    setError("");
    setBusy(true);
    try {
      await api("/api/signup/start", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName, email, phone, unit, department, designation, password }),
      });
      setInfo(`A new code has been sent to ${email}.`);
    } catch (e: any) {
      setError(e?.message || "Could not send a new code.");
    }
    setBusy(false);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const r = await api<{ login_id: string }>("/api/signup/verify", { method: "POST", body: JSON.stringify({ email, code: code.trim() }) });
      setLoginId(r.login_id);
    } catch (e: any) {
      setError(e?.message || "Could not verify that code.");
      setBusy(false);
    }
  }

  if (loginId) {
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
            <h2 style={{ fontSize: 18, marginTop: 0 }}>Account created</h2>
            <p>
              Your User ID is <b style={{ fontSize: 20, letterSpacing: 1 }}>{loginId.toUpperCase()}</b>. Write it down — you'll need it to sign in, along with the
              password you just chose.
            </p>
            <button type="button" className="btn pri block" style={{ padding: "12px 14px", marginTop: 10 }} onClick={() => router.replace(`/login?u=${encodeURIComponent(loginId)}`)}>
              Go to sign in
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="loginwrap">
      <div className="logincard">
        <div className="loginhead">
          <Logo width={230} />
          <div>
            <h1>To Do Desk</h1>
            <p className="sub">Create your account</p>
          </div>
        </div>

        {step === "form" ? (
          <form className="card pad form" onSubmit={submitForm}>
            <div>
              <h2 style={{ fontSize: 18 }}>Sign up</h2>
              <p className="sub" style={{ marginTop: 4 }}>
                Use your work email{opts?.domains.length ? ` (${opts.domains.map((d) => `@${d}`).join(" or ")})` : ""}. Your User ID is generated for you.
              </p>
            </div>
            {error && <p className="alert bad" role="alert">{error}</p>}

            <div>
              <label className="lbl" htmlFor="s_name">Full name</label>
              <input className="in" id="s_name" autoFocus required value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div>
              <label className="lbl" htmlFor="s_email">Work email</label>
              <input className="in" id="s_email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label className="lbl" htmlFor="s_phone">Phone (optional)</label>
              <input className="in" id="s_phone" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div>
              <label className="lbl" htmlFor="s_unit">Unit</label>
              <select className="in sel" id="s_unit" required value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="" disabled>Choose a unit…</option>
                {opts?.unit.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="lbl" htmlFor="s_dept">Department</label>
              <select className="in sel" id="s_dept" required value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="" disabled>Choose a department…</option>
                {opts?.department.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="lbl" htmlFor="s_desig">Designation</label>
              <select className="in sel" id="s_desig" required value={designation} onChange={(e) => setDesignation(e.target.value)}>
                <option value="" disabled>Choose a designation…</option>
                {opts?.designation.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="lbl" htmlFor="s_pw">Password</label>
              <input className="in" id="s_pw" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
              <p className="fine" style={{ marginTop: 4 }}>At least 8 characters.</p>
            </div>
            <div>
              <label className="lbl" htmlFor="s_pw2">Password again</label>
              <input className="in" id="s_pw2" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
            </div>

            <button type="submit" disabled={busy || !opts} className="btn pri block" style={{ padding: "12px 14px" }}>
              {busy ? "Please wait…" : "Send confirmation code"}
            </button>
            <button type="button" className="btn block" onClick={() => router.replace("/login")}>Already have an account? Sign in</button>
          </form>
        ) : (
          <form className="card pad form" onSubmit={verify}>
            <div>
              <h2 style={{ fontSize: 18 }}>Confirm your email</h2>
              {info && <p className="sub" style={{ marginTop: 4 }}>{info}</p>}
            </div>
            {error && <p className="alert bad" role="alert">{error}</p>}
            <div>
              <label className="lbl" htmlFor="s_code">6-digit code</label>
              <input
                className="in"
                id="s_code"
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
            <button type="submit" disabled={busy} className="btn pri block" style={{ padding: "12px 14px" }}>
              {busy ? "Verifying…" : "Verify and create account"}
            </button>
            <div className="acts" style={{ justifyContent: "space-between" }}>
              <button type="button" className="btn sm" disabled={busy} onClick={() => { setStep("form"); setCode(""); setError(""); }}>← Back</button>
              <button type="button" className="btn sm" disabled={busy} onClick={resend}>Send a new code</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
