import { collections } from "./db";
import type { Actor } from "./types";

export interface AccessLine { name: string; role: string; projects: string }
/** What a signed-in person can open, in the words shown on their account page. */
export async function accountAccess(actor: Actor): Promise<AccessLine[]> {
  if (actor.role)
    return [{
      name: "Senior By Design", role: actor.role === "admin" ? "Administrator" : "Team member",
      projects: actor.portalAccess ? "Website and all client projects" : "Website only",
    }];
  const organizations = await (await collections()).organizations.find({ _id: { $in: actor.memberships.map((m) => m.organizationId) } }).toArray();
  return actor.memberships.map((m) => ({
    name: organizations.find((o) => o._id === m.organizationId)?.name || "Your organization",
    role: m.role === "admin" ? "Administrator" : "Member",
    projects: m.projectIds ? `${m.projectIds.length} ${m.projectIds.length === 1 ? "project" : "projects"}` : "All projects",
  })).sort((a, b) => a.name.localeCompare(b.name));
}
