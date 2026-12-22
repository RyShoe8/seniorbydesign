import {
  getBlogPostsCollection, getPortfolioCategoriesCollection, getProjectsCollection,
  getServicesCollection, getTeamMembersCollection,
} from "@/lib/db";
import { canAccessPortalPreview } from "@/lib/portal/access";
import { collections } from "@/lib/portal/db";
import { pendingReports } from "@/lib/portal/reports";
import { projectAction } from "@/lib/portal/requests";
import { failure, json, requireActor } from "@/lib/portal/server";

export const dynamic = "force-dynamic";

// The website dashboard needs counts, never the files, contact data or draft content.
async function countPortalWork() {
  const { projects, events } = await collections();
  const pending = await pendingReports(events);
  const cursor = projects.find({ archived: { $ne: true } }, {
    projection: {
      "request.stage": 1, "request.quoteReferences": 1, "request.sheetStatus": 1,
      scopes: 1, "documents.id": 1, "documents.category": 1, "documents.historical": 1,
      "documents.hidden": 1, payment: 1, paymentDetail: 1,
    },
  });
  const counts = { yours: 0, clients: 0 };
  for await (const project of cursor) {
    const { owner } = projectAction({ ...project, pendingReport: pending.has(project._id) }, true);
    if (owner === "sbd") counts.yours++;
    if (owner === "client") counts.clients++;
  }
  return counts;
}

export async function GET() {
  try {
    const actor = await requireActor(true);
    const [portfolio, services, teamMembers, projects, blogPosts, portalWork] = await Promise.all([
      getPortfolioCategoriesCollection().then(c => c.countDocuments()),
      getServicesCollection().then(c => c.countDocuments()),
      getTeamMembersCollection().then(c => c.countDocuments()),
      getProjectsCollection().then(c => c.countDocuments()),
      getBlogPostsCollection().then(c => c.countDocuments()),
      canAccessPortalPreview(actor) ? countPortalWork().catch(() => {
        console.error("Dashboard portal totals unavailable");
        return null;
      }) : null,
    ]);
    return json({ stats: { portfolio, services, teamMembers, projects, blogPosts }, portalWork });
  } catch (error) {
    return failure(error);
  }
}
