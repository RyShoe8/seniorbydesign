"use client";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import PasswordInput from "./PasswordInput";
import "./portal.css";
import "./portal-work.css";
import "@/components/brand/workspace-theme.css";
import "./portal-hotel.css";
export default function AccountForm({
  mode,
}: {
  mode: "login" | "reset" | "accept";
}) {
  const [invitation, setInvitation] = useState(false);
  /** The link confirms a new sign-in address, and what happened once it was used. */
  const [newEmail, setNewEmail] = useState(""), [confirmed, setConfirmed] = useState(false);
  const [profile, setProfile] = useState({ fullName: "", position: "", phone: "" });
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [token, setToken] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mode === "login" && new URLSearchParams(location.search).has("ready")) setMessage("Your account is ready. Sign in below.");
    if (mode === "accept") {
      const raw = location.hash.slice(1);
      setToken(raw);
      fetch("/api/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "inspect", token: raw }) }).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setInvitation(d.invitation); setNewEmail(d.newEmail || ""); }).catch(e => setMessage(e.message));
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
          redirect: false,
        });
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
            action: newEmail ? "confirm-email" : mode,
            email,
            password,
            token,
            ...profile,
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (newEmail) {
          // Every session has ended, so the next step is signing in with the new address.
          await signOut({ redirect: false });
          setConfirmed(true);
          setMessage(`Done. Sign in with ${newEmail} from now on.`);
          return;
        }
        if (mode === "accept") {
          // Verified: go straight in, with no second trip to the sign-in page.
          const home = data.staff ? "/admin" : "/portal";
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
              accept: confirmed ? "Your email is changed" : newEmail ? "Confirm your new email" : "Verify your account",
            }[mode]
          }
        </h1>
        {message && (
          <p role="status" className="portal-alert">
            {message}
          </p>
        )}
        {newEmail && !confirmed && <p>Use <strong>{newEmail}</strong> to sign in and to get your project emails.</p>}
        {!confirmed && <form onSubmit={submit}>
          {["login", "reset"].includes(mode) && (
            <label>
              Email
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
          )}
          {mode === "accept" && invitation && <>
            <label>Full name<input autoComplete="name" required value={profile.fullName} onChange={e => setProfile({ ...profile, fullName: e.target.value })} maxLength={150} /></label>
            <label>Position<input autoComplete="organization-title" required value={profile.position} onChange={e => setProfile({ ...profile, position: e.target.value })} maxLength={150} /></label>
            <label>Phone number (optional)<input type="tel" autoComplete="tel" value={profile.phone} onChange={e => setProfile({ ...profile, phone: e.target.value })} maxLength={50} /></label>
          </>}
          {mode !== "reset" && !newEmail && (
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
          {mode === "accept" && !newEmail && (
            <p className="portal-muted">
              Already have an account? Sign in first, then reopen the invitation
              link. Existing members can leave the password blank.
            </p>
          )}
          <button disabled={busy}>
            {busy ? "Please wait…" : { login: "Sign in", reset: "Send reset link", accept: newEmail ? "Confirm this address" : invitation ? "Accept invitation" : "Save new password" }[mode]}
          </button>
        </form>}
        <div className="portal-actions">
          {mode !== "login" && <Link href="/account/login">{confirmed ? "Sign in" : "Back to sign in"}</Link>}
          {mode !== "reset" && !newEmail && <Link href="/account/reset">Forgot password?</Link>}
        </div>
      </div>
    </div>
  );
}
