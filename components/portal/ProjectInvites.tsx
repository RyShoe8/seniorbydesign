"use client";
import { useState } from "react";
export default function ProjectInvites({ projectId, name }: { projectId: string; name: string }) {
  const [emails, setEmails] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function send(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/portal/organizations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "invite-project", projectId, emails: emails.split(/[\s,;]+/).filter(Boolean) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const results = data.results as { email: string; sent: boolean; error?: string }[];
      setMessage(results.map(result => `${result.email}: ${result.sent ? "invitation sent" : result.error}`).join("; "));
      setEmails(results.filter(result => !result.sent).map(result => result.email).join("\n"));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Please try again."); }
    finally { setBusy(false); }
  }
  return <details className="portal-project-invites"><summary>Invite client contacts</summary>
    <p>Invite up to 20 contacts to view {name} and its shared documents. These invitations grant access to this project only, without approval or account-management rights. Existing access is kept. Invite someone from another project to add that project too.</p>
    <form onSubmit={send}><label>Email addresses<textarea required value={emails} onChange={event => setEmails(event.target.value)} placeholder="One email per line, or separated by commas" rows={4} /></label><button disabled={busy}>{busy ? "Sending invitations…" : "Send project invitations"}</button></form>
    {message && <p role="status">{message}</p>}
  </details>;
}
