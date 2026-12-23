import { collections } from "@/lib/portal/db";
import { PortalError, showsInPortal } from "@/lib/portal/policy";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import { checkedProjectFolder, folderIndex } from "@/lib/sharepoint/auto";
import { requireInside } from "@/lib/sharepoint/boundary";
import { sharepointConfigured } from "@/lib/sharepoint/client";
import { sourceUrl } from "@/lib/sharepoint/files";
import { decideFiles, reviewFiles } from "@/lib/sharepoint/shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function load(id: string) {
  const project = await (await collections()).projects.findOne({ _id: id, archived: false });
  if (!project || !showsInPortal(project)) throw new PortalError("Active project not found", 404);
  return project;
}
const nothing = { shared: [], files: [], at: null };

/** Files in a SharePoint folder that several of a client's projects share, and which project each looks like it belongs to. SBD staff only. */
export async function GET(request: Request) {
  try {
    await requirePortalActor(true);
    const project = await load(new URL(request.url).searchParams.get("project") || "");
    if (!sharepointConfigured() || !project.filesFolder) return json(nothing);
    // A folder the portal can't use is explained by the file check itself.
    const root = await checkedProjectFolder(project, project.filesFolder).catch(() => "");
    return json(root ? await reviewFiles(project, root, await folderIndex()) : nothing);
  } catch (error) { return failure(error); }
}
/** Approves or rejects files and folders for one project. */
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(true), data = await body(request, 300000);
    const choice = (["approved", "rejected", "restore", "ask"] as const).find((known) => known === data.choice);
    if (!choice) throw new PortalError("Choose approve or reject");
    const project = await load(String(data.projectId || ""));
    if (!project.filesFolder) throw new PortalError("This project has no SharePoint folder yet", 409);
    const root = await checkedProjectFolder(project, project.filesFolder);
    const items = (["file", "folder"] as const).flatMap((kind) => {
      const paths: unknown = data[`${kind}s`] ?? [];
      if (!Array.isArray(paths)) throw new PortalError("Choose the files to decide");
      return paths.map((path) => { requireInside(root, sourceUrl(String(path))); return { path: String(path).replace(/\/+$/, ""), kind }; });
    });
    if (!items.length || items.length > 500) throw new PortalError("Choose the files to decide");
    await decideFiles(project._id, root, await folderIndex(), items, choice, actor);
    return json({ success: true });
  } catch (error) { return failure(error); }
}
