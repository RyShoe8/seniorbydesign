import type { Membership } from "./types";
/** Add project access without narrowing an existing account-wide membership. */
export function invitedProjectAccess(prior: Pick<Membership, "active" | "projectIds"> | null, incoming?: string[]) {
  if (!incoming || (prior?.active && !prior.projectIds)) return undefined;
  return [...new Set([...(prior?.active ? prior.projectIds || [] : []), ...incoming])];
}
