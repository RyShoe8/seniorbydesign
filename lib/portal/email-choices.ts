/** The project emails a person can turn off on their account page. Anything that needs an answer from them, and account security, is always sent. */
export const EMAIL_CHOICES = {
  updates: { audience: "client", label: "Project updates", detail: "When a project's status, payment, order or installation date changes, or SBD leaves you a note." },
  files: { audience: "client", label: "New files and photos", detail: "When SBD adds files or before and after photos to a project." },
  activity: { audience: "team", label: "Client activity", detail: "When a client sends a request, answers a quote, or reports a payment or delivery." },
} as const;
export type EmailChoice = keyof typeof EMAIL_CHOICES;
export const choicesFor = (staff: boolean) =>
  (Object.keys(EMAIL_CHOICES) as EmailChoice[]).filter((key) => EMAIL_CHOICES[key].audience === (staff ? "team" : "client"));
export const wantsEmail = (user: { emailsOff?: string[] }, choice: EmailChoice) => !user.emailsOff?.includes(choice);
