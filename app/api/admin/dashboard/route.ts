import {
  getBlogPostsCollection, getPortfolioCategoriesCollection, getProjectsCollection,
  getServicesCollection, getTeamMembersCollection,
} from "@/lib/db";
import { canAccessPortalPreview } from "@/lib/portal/access";
import { collections } from "@/lib/portal/db";
import { projectAction } from "@/lib/portal/requests";
import { failure, json, requireActor } from "@/lib/portal/server";

export const dynamic = "force-dynamic";

/** How many client projects wait on SBD and on clients, read without files' addresses, contacts or notes. */
async function countPortalWork() {
  const { projects } = await collections();
  const counts = { yours: 0, clients: 0 };
  const open = projects.find({ archived: { $ne: true } }, {
    projection: {
      "request.stage": 1, "request.quoteReferences": 1, "request.sheetStatus": 1, "request.presentation": 1,
      scopes: 1, milestones: 1, payment: 1, paymentDetail: 1, order: 1, orderDetail: 1, install: 1,
      "documents.id": 1, "documents.category": 1, "documents.historical": 1, "documents.hidden": 1,
    },
  });
  for await (const project of open) {
    const { owner } = projectAction(project, true);
    if (owner === "sbd") counts.yours++;
    if (owner === "client") counts.clients++;
  }
  return counts;
}

export async function GET() {
  try {
    const actor = await requireActor(true);
    const count = async (collection: Promise<{ countDocuments(): Promise<number> }>) => (await collection).countDocuments();
    const [portfolio, services, teamMembers, projects, blogPosts, portalWork] = await Promise.all([
      count(getPortfolioCategoriesCollection()), count(getServicesCollection()), count(getTeamMembersCollection()),
      count(getProjectsCollection()), count(getBlogPostsCollection()),
      // The website totals don't depend on the portal's.
      canAccessPortalPreview(actor) ? countPortalWork().catch((error) => { console.error("Client portal totals unavailable", error); return null; }) : null,
    ]);
    return json({ stats: { portfolio, services, teamMembers, projects, blogPosts }, portalWork });
  } catch (error) {
    return failure(error);
  }
}
