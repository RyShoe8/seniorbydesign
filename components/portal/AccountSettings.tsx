"use client";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { signIn, signOut } from "next-auth/react";
import { EMAIL_CHOICES, type EmailChoice } from "@/lib/portal/email-choices";
import type { AccessLine } from "@/lib/portal/account-access";
import PasswordInput from "./PasswordInput";
import Section from "./ProjectSection";

type Part = "details" | "email" | "password";
interface Me {
  email: string; fullName: string; position: string; phone: string; staff: boolean;
  /** A new address waiting for its owner to open the link sent to it. */
  pendingEmail: string;
  emails: Partial<Record<EmailChoice, boolean>>;
  access: AccessLine[];
}
const toSignIn = () => { window.location.href = "/account/login"; };

async function account(action: string, data: Record<string, unknown> = {}) {
  const response = await fetch("/api/account", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...data }),
  });
  const value = await response.json();
  if (response.status === 401) toSignIn();
  if (!response.ok) throw new Error(value.error || "Please try again.");
  return value;
}

/** Everything about your own account. Each line says how things stand, with the button to change it beside it. */
export default function AccountSettings({ onSaved }: { onSaved?: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState<Part | "">("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<{ part: string; text: string; error?: boolean } | null>(null);
  const load = useCallback(async () => setMe(await account("me")), []);
  useEffect(() => { load().catch((e) => setNotice({ part: "page", text: e.message, error: true })); }, [load]);

  /** `part` is where the answer shows, beside what was pressed. */
  async function run(part: string, work: () => Promise<string>) {
    setBusy(part);
    setNotice(null);
    try {
      setNotice({ part, text: await work() });
      return true;
    } catch (error) {
      setNotice({ part, text: error instanceof Error ? error.message : "Please try again.", error: true });
      return false;
    } finally {
      setBusy("");
    }
  }
  const message = (part: string) => notice?.part === part &&
    <p role={notice.error ? "alert" : "status"} className={notice.error ? "portal-alert" : "portal-notice"}>{notice.text}</p>;
  if (!me) return message("page") || <p>Loading your account…</p>;

  const save = (part: Part, work: (fields: Record<string, string>) => Promise<string>) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    if (await run(part, () => work(fields))) setOpen("");
  };
  const part = (id: Part, title: string, status: string, children: ReactNode, attention = false) => <>
    <Section id={id} title={title} status={status} attention={attention} open={open === id} sign="Change"
      onToggle={() => { setNotice(null); setOpen(open === id ? "" : id); }}>{notice?.error && message(id)}{children}</Section>
    {!notice?.error && message(id)}
  </>;
  const choices = Object.entries(me.emails) as [EmailChoice, boolean][];

  return <div className="portal-account">
    <div className="portal-work-heading"><h1>Account settings</h1></div>
    <div className="portal-parts">
      {part("details", "Your details", [me.fullName, me.position, me.phone].filter(Boolean).join(" · ") || "Add your name",
        <form className="portal-do-form" onSubmit={save("details", async (fields) => {
          const { message: text } = await account("update-profile", fields);
          await load(); onSaved?.();
          return text;
        })}>
          <label>Full name<input name="fullName" autoComplete="name" required maxLength={150} defaultValue={me.fullName} /></label>
          <label>Position<input name="position" autoComplete="organization-title" maxLength={150} defaultValue={me.position} /></label>
          <label>Phone number (optional)<input name="phone" type="tel" autoComplete="tel" maxLength={50} defaultValue={me.phone} /></label>
          <button disabled={busy === "details"}>{busy === "details" ? "Saving…" : "Save details"}</button>
        </form>)}
      {part("email", "Email address", me.pendingEmail ? `${me.email} · Open the link we sent to ${me.pendingEmail}` : me.email, <>
        {me.pendingEmail && <div className="portal-account-pending">
          <p>We sent a link to <strong>{me.pendingEmail}</strong>. Open it to start using that address. Until then you still sign in with {me.email}.</p>
          <button type="button" className="secondary" disabled={busy === "email"} onClick={() => run("email", async () => {
            const { message: text } = await account("cancel-email-change");
            await load(); setOpen("");
            return text;
          })}>Keep my current email</button>
        </div>}
        <form className="portal-do-form" onSubmit={save("email", async (fields) => {
          const { message: text } = await account("change-email", fields);
          await load();
          return text;
        })}>
          <p>You sign in with this address, and we send your project emails to it. We&rsquo;ll send a link to the new address to check that it works.</p>
          <label>New email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
          <label>Your password<PasswordInput name="currentPassword" autoComplete="current-password" required /></label>
          <button disabled={busy === "email"}>{busy === "email" ? "Sending…" : "Send the link"}</button>
        </form>
      </>, Boolean(me.pendingEmail))}
      {part("password", "Password", "Hidden",
        <form className="portal-do-form" onSubmit={save("password", async ({ currentPassword, password }) => {
          await account("change-password", { currentPassword, password });
          // The change ends every session. This device signs straight back in with the new password.
          const back = await signIn("credentials", { email: me.email, password, redirect: false });
          if (!back || back.error) { toSignIn(); return "Your password is changed. Please sign in with it."; }
          return "Your password is changed. Your other devices are signed out.";
        })}>
          <label>Current password<PasswordInput name="currentPassword" autoComplete="current-password" required /></label>
          <label>New password (at least 8 characters)<PasswordInput name="password" autoComplete="new-password" required minLength={8} /></label>
          <button disabled={busy === "password"}>{busy === "password" ? "Saving…" : "Change password"}</button>
        </form>)}
    </div>

    {choices.length > 0 && <section aria-labelledby="account-emails">
      <h2 id="account-emails">Emails you get</h2>
      {choices.map(([choice, on]) => <label className="portal-account-choice" key={choice}>
        <input type="checkbox" checked={on} disabled={busy === "emails"} onChange={() => run("emails", async () => {
          await account("email-choice", { choice, on: !on });
          setMe({ ...me, emails: { ...me.emails, [choice]: !on } });
          return `${EMAIL_CHOICES[choice].label}: ${on ? "off" : "on"}. Saved.`;
        })} />
        <span><strong>{EMAIL_CHOICES[choice].label}</strong><span>{EMAIL_CHOICES[choice].detail}</span></span>
      </label>)}
      {message("emails")}
      <p>{me.staff
        ? "If nobody at SBD gets these, they go to the main SBD inbox. Account emails, such as password resets, are always sent."
        : "Quotes for you to review, answers to your requests and account emails are always sent."}</p>
    </section>}

    <section aria-labelledby="account-access">
      <h2 id="account-access">Your access</h2>
      {me.access.length ? <ul className="portal-todo-list">{me.access.map((line) =>
        <li className="portal-account-access" key={line.name}><strong>{line.name}</strong><span>{line.role} · {line.projects}</span></li>)}</ul>
        : <p>You don&rsquo;t have access to any projects yet.</p>}
      <p>{me.staff ? "An SBD administrator can change this." : <>To change this, write to <a href="mailto:info@seniorbydesign.com">info@seniorbydesign.com</a>.</>}</p>
    </section>

    <section aria-labelledby="account-signout">
      <h2 id="account-signout">Sign out</h2>
      <p>If you used a shared computer or lost a device, sign out on every device.</p>
      {message("signout")}
      <div className="portal-do-actions">
        <button type="button" onClick={() => signOut({ callbackUrl: "/account/login" })}>Sign out here</button>
        <button type="button" className="secondary" disabled={busy === "signout"} onClick={() => run("signout", async () => {
          const { message: text } = await account("sign-out-everywhere");
          await signOut({ callbackUrl: "/account/login" });
          return text;
        })}>Sign out on every device</button>
      </div>
    </section>
  </div>;
}
