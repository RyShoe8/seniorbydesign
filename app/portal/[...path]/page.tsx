import { notFound, redirect } from "next/navigation";
import { currentActor } from "@/lib/portal/server";
import { isStaff } from "@/lib/portal/policy";
import { canAccessPortalPreview } from "@/lib/portal/access";
import PortalPage from "../page";
export const dynamic = "force-dynamic";
export { metadata } from "../page";
export default async function Page({ params: routeParams }: { params: Promise<{ path: string[] }> }) {
  const params = await routeParams;
  const [section, kind, method] = params.path;
  if (["create", "imports", "smartsheet", "quickbooks"].includes(section)) {
    const actor = await currentActor();
    if (!actor) redirect("/account/login");
    if (!actor || !isStaff(actor) || !canAccessPortalPreview(actor)) notFound();
  }
  if (section === "contacts" || section === "members") redirect("/portal/organizations");
  if (section === "imports") redirect("/portal/create/project/import");
  if (!["overview", "projects", "remodels", "requests", "approvals", "orders", "contacts", "documents", "organizations", "members", "create", "smartsheet", "quickbooks", "account"].includes(section)) notFound();
  if (section === "create") {
    if (params.path.length > 3 || (kind && !["project", "company"].includes(kind)) || (method && !["scratch", "import"].includes(method))) notFound();
  } else if (params.path.length > (section === "projects" ? 2 : 1)) notFound();
  return <PortalPage />;
}
