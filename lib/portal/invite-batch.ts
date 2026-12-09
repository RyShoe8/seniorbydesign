/** Browser-safe validation: check the whole list before sending any invitation. */
export function inviteEmails(value: string) {
  const emails = [...new Set(value.split(/[\s,;]+/).filter(Boolean).map(email => email.toLowerCase()))];
  if (!emails.length || emails.length > 20) throw new Error("Enter between 1 and 20 email addresses.");
  const invalid = emails.find(email => email.length > 254 || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email));
  if (invalid) throw new Error(`Check this email address: ${invalid}`);
  return emails;
}
export async function sendInviteBatch(emails: string[], send: (email: string) => Promise<void>) {
  const results: { email: string; sent: boolean; error?: string }[] = [];
  for (const email of emails) {
    try { await send(email); results.push({ email, sent: true }); }
    catch (error) { results.push({ email, sent: false, error: error instanceof Error ? error.message : "Unable to send. Try again." }); }
  }
  return results;
}
