"use client";
import { useState } from "react";
import { inviteEmails, sendInviteBatch } from "@/lib/portal/invite-batch";
export default function OrganizationInvites({ organizationId, staff, disabled, onInvited }: {
  organizationId: string; staff: boolean; disabled: boolean; onInvited?: () => Promise<void>;
}) {
  const [emails, setEmails] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const role = staff ? "admin" : String(new FormData(event.currentTarget).get("role"));
    setBusy(true); setMessage("");
    try {
      const recipients = inviteEmails(emails);
      const results = await sendInviteBatch(recipients, async email => {
        const response = await fetch("/api/portal/organizations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "invite", organizationId, email, role }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to send invitation.");
      });
      setEmails(results.filter(result => !result.sent).map(result => result.email).join("\n"));
      setMessage(results.map(result => `${result.email}: ${result.sent ? "invitation sent" : result.error}`).join("; "));
      try { await onInvited?.(); } catch { setMessage(current => current + " Refresh to update the invitation list."); }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Please try again."); }
    finally { setBusy(false); }
  }
  return <>
    <h2>{staff ? "Invite account administrators" : "Invite teammates"}</h2>
    <p>These invitations grant access to all projects for this organization{staff ? " and permission to manage its team" : ""}. To grant access only to selected projects, SBD should use Invite client contacts on each project’s Contacts tab. Resending a pending project invitation keeps its existing project limits.</p>
    <form onSubmit={submit}>
      <label>Email addresses<textarea required rows={4} value={emails} disabled={busy || disabled} onChange={event => setEmails(event.target.value)} placeholder="One email per line, or separated by commas or semicolons" /></label>
      <small>Up to 20 contacts at once. Duplicate addresses are sent only once.</small>
      {!staff && <label>Access<select name="role" disabled={busy || disabled}><option value="member">Member</option><option value="admin">Account administrator</option></select></label>}
      <button disabled={busy || disabled}>{busy ? "Sending invitations…" : "Send invitations"}</button>
    </form>
    {message && <p role="status">{message}</p>}
  </>;
}
