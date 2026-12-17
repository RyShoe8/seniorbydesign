"use client";
import Link from "next/link";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import Image from "next/image";
import { useEffect, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import PasswordInput from "./PasswordInput";
import "./portal.css";
import "./portal-work.css";
import "@/components/brand/workspace-theme.css";
export default function AccountForm({
  mode,
}: {
  mode: "login" | "reset" | "accept" | "change";
}) {
  const [code, setCode] = useState<string | null>(null);
  const [invitation, setInvitation] = useState(false);
  const [profile, setProfile] = useState({ fullName: "", position: "", phone: "" });
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [current, setCurrent] = useState(""),
    [token, setToken] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mode === "login" && new URLSearchParams(location.search).has("ready")) setMessage("Your account is ready. Sign in below.");
    if (mode === "accept") {
      const raw = location.hash.slice(1);
      setToken(raw);
      fetch("/api/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "inspect", token: raw }) }).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setInvitation(d.invitation); }).catch(e => setMessage(e.message));
      history.replaceState(null, "", location.pathname);
    }
  }, [mode]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (mode === "login") {
        const result = await signIn("credentials", {
          email,
          password,
          code: code || "",
          redirect: false,
        });
        if (result?.error === "StaffCodeDeliveryFailed") throw new Error("The sign-in email could not be sent. Please try again later.");
        if (result?.error === "StaffCodeRequired" || result?.error === "StaffCodeInvalid") {
          setCode("");
          setMessage(result.error === "StaffCodeRequired" ? "Enter the six-digit code sent to your staff email. It expires in 10 minutes." : "That code is invalid or expired. Try again or request a new code.");
          return;
        }
        if (!result || result.error)
          throw new Error(
            "Unable to sign in. Check your email and password or try again later.",
          );
        location.href = new URLSearchParams(location.search).has("staff")
          ? "/admin"
          : "/portal";
      } else {
        const response = await fetch("/api/account", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: mode === "change" ? "change-password" : mode,
            email,
            password,
            currentPassword: current,
            token,
            ...profile,
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (mode === "accept") {
          // Verified: go straight in, with no second trip to the sign-in page.
          const home = data.staff ? "/admin" : "/portal";
          if (data.staff) { location.href = "/account/login?staff=1&ready=1"; return; }
          if (password && data.email) {
            const result = await signIn("credentials", { email: data.email, password, redirect: false });
            location.href = result?.error ? "/account/login?ready=1" : home;
          } else location.href = home;
          return;
        }
        setMessage(
          data.message || "Your account is ready. You can now sign in.",
        );
        setPassword("");
        if (mode === "change") await signOut({ redirect: false });
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="portal-app">
      <div className="portal-panel portal-login">
        <Image
          src="/images/sbd-logo-transparent.png"
          alt="Senior By Design"
          width={180}
          height={62}
          style={{ height: "auto" }}
        />
        <h1>
          {
            {
              login: "Welcome back",
              reset: "Reset your password",
              accept: "Verify your account",
              change: "Change password",
            }[mode]
          }
        </h1>
        {message && (
          <p role="status" className="portal-alert">
            {message}
          </p>
        )}
        <form onSubmit={submit}>
          {["login", "reset"].includes(mode) && (
            <label title={smartsheetHint()}>
              Email
              <input title={smartsheetHint()}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
          )}
          {mode === "accept" && invitation && <>
            <label title={smartsheetHint()}>Full name<input title={smartsheetHint()} autoComplete="name" required value={profile.fullName} onChange={e => setProfile({ ...profile, fullName: e.target.value })} maxLength={150} /></label>
            <label title={smartsheetHint()}>Position<input title={smartsheetHint()} autoComplete="organization-title" required value={profile.position} onChange={e => setProfile({ ...profile, position: e.target.value })} maxLength={150} /></label>
            <label title={smartsheetHint()}>Phone number (optional)<input title={smartsheetHint()} type="tel" autoComplete="tel" value={profile.phone} onChange={e => setProfile({ ...profile, phone: e.target.value })} maxLength={50} /></label>
          </>}
          {mode === "change" && (
            <label>
              Current password
              <PasswordInput
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                required
              />
            </label>
          )}
          {mode !== "reset" && (
            <label>
              {mode === "login" ? "Password" : mode === "accept" ? "Choose a password (at least 8 characters)" : "New password (at least 8 characters)"}
              <PasswordInput
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                minLength={mode === "login" ? undefined : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required={mode !== "accept"}
              />
            </label>
          )}
          {mode === "accept" && (
            <p className="portal-muted">
              Already have an account? Sign in first, then reopen the invitation
              link. Existing members can leave the password blank.
            </p>
          )}
          {mode === "login" && code !== null && <>
            <label>Verification code<input autoFocus autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required value={code} onChange={event => setCode(event.target.value)} /></label>
            <button type="button" disabled={busy} className="secondary" onClick={() => { setCode(null); setMessage("Sign in again to get a new code."); }}>Request a new code</button>
          </>}
          <button disabled={busy}>
            {busy ? "Please wait…" : { login: "Sign in", reset: "Send reset link", accept: invitation ? "Accept invitation" : "Save new password", change: "Change password" }[mode]}
          </button>
        </form>
        <div className="portal-actions">
          {mode === "change" ? (
            <button type="button" className="secondary" onClick={() => history.back()}>Back</button>
          ) : (
            <>
              {mode !== "login" && <Link href="/account/login">Back to sign in</Link>}
              {mode !== "reset" && <Link href="/account/reset">Forgot password?</Link>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
