import type { Membership, Organization, Project } from "./types";

type Owned = Pick<Project, "_id" | "companyId" | "operatorId" | "archived">;
export const belongs = (project: Owned, id: string) => !project.archived && Boolean(id) && (project.companyId === id || project.operatorId === id);
/** The field that ties a project to an organization or to an operator. */
export const ownerField = (org: Pick<Organization, "type">) => (org.type === "company" ? "companyId" : "operatorId");
const sees = (member: Membership, project: Owned, id: string) =>
  member.active && member.organizationId === id && Boolean(id) && (!member.projectIds || member.projectIds.includes(project._id));
const emails = (members: Membership[]) => new Set(members.map((member) => member.email.toLowerCase()));

/** Everyone who can open a project, through its organization or its operator. */
export const viewers = (project: Owned, members: Membership[]) =>
  project.archived ? new Set<string>() : emails(members.filter((m) => sees(m, project, project.companyId) || sees(m, project, project.operatorId)));

/** What changes for people when a project leaves one organization or operator and, perhaps, joins another. */
export function accessChange(project: Owned, from: string, to: string, members: Membership[]) {
  const before = viewers(project, members);
  const other = project.companyId === from ? project.operatorId : project.companyId;
  // Only people who can see everything at the new place get a project without being given it.
  const after = emails(members.filter((m) => sees(m, project, other) || (Boolean(to) && m.active && m.organizationId === to && !m.projectIds)));
  return { lose: [...before].filter((email) => !after.has(email)), gain: [...after].filter((email) => !before.has(email)) };
}
