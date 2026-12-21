import { randomUUID } from "crypto";
import type { ClientSession } from "mongodb";
import { collections, transaction } from "@/lib/portal/db";
import { openFile, takeUpload } from "@/lib/portal/file-store";
import { MAX_PHOTO_BYTES, storePhoto } from "@/lib/portal/photo-files";
import { canRead, enumValue, isStaff, PortalError, text } from "@/lib/portal/policy";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import { displayPhoto, isComplete, photoSides, removeSpace, saveSpace, visiblePhoto } from "@/lib/portal/spaces";
import type { Actor, PhotoSpace, PortalPhoto, Project } from "@/lib/portal/types";
import { checkedProjectFolder } from "@/lib/sharepoint/auto";
import { requireInside } from "@/lib/sharepoint/boundary";
import { browsePhotos, readSourceFile, sharepointConfigured } from "@/lib/sharepoint/client";
import { sourcePath, sourceUrl } from "@/lib/sharepoint/files";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Photos chosen in the editor but not saved to a space yet. */
type Draft = PortalPhoto & { _id: string; projectId: string };
const drafts = async () => (await collections()).db.collection<Draft>("portalPhotoDrafts");

/** Shows one photo to someone who can see the project. Clients only reach photos in spaces they can see. */
export async function GET(request: Request) {
  try {
    const actor = await requirePortalActor(), staff = isStaff(actor), c = await collections();
    const params = new URL(request.url).searchParams, id = params.get("photo") || "";
    const project = await c.projects.findOne({ _id: params.get("project") || "" });
    if (!project || !canRead(actor, project)) throw new PortalError("Photo not found", 404);
    const photo = visiblePhoto(project.spaces, id, staff) || (staff ? await (await drafts()).findOne({ _id: id, projectId: project._id }) : null);
    const stored = photo && await openFile(params.get("size") === "thumb" ? photo.thumbId : photo.storageId);
    if (!stored) throw new PortalError("Photo not found", 404);
    return new Response(stored.stream, {
      headers: {
        "Content-Type": "image/webp", "Content-Length": String(stored.size), "Content-Disposition": "inline",
        // A photo's address never changes what it shows, so a browser may keep it briefly.
        "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox", "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (error) { return failure(error); }
}

async function projectFolder(project: Project) {
  if (!sharepointConfigured()) throw new PortalError("SharePoint is not connected. Upload the photo instead.", 503);
  if (!project.filesFolder) throw new PortalError("This project has no SharePoint folder linked yet. Link one under Edit project details, or upload the photo instead.");
  return checkedProjectFolder(project, project.filesFolder);
}

/** Changes a project's spaces. Only the space being edited has to be unchanged, so a file sync never blocks a save. */
async function changeSpaces(
  projectId: string, actor: Actor, action: "space-saved" | "space-removed",
  change: (project: Project, session: ClientSession) => Promise<{ space: PhotoSpace; spaces: PhotoSpace[]; note: string }>,
) {
  return transaction(async (session) => {
    const c = await collections();
    const project = await c.projects.findOne({ _id: projectId, archived: false }, { session });
    if (!project) throw new PortalError("Active project not found", 404);
    const { space, spaces, note } = await change(project, session);
    const saved = await c.projects.updateOne({ _id: projectId, version: project.version }, { $set: { spaces, updatedAt: new Date() }, $inc: { version: 1 } }, { session });
    if (!saved.matchedCount) throw new PortalError("Project changed. Try again.", 409);
    await c.events.insertOne({ _id: randomUUID(), projectId, action, actorId: actor.id, email: actor.email, at: new Date(), note, before: project.spaces || [], after: spaces }, { session });
    return { id: space.id, visible: action === "space-saved" && isComplete(space) };
  });
}

export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(true), data = await body(request, 10000), c = await collections();
    const projectId = text(data.projectId, "Project ID");
    const project = await c.projects.findOne({ _id: projectId, archived: false });
    if (!project) throw new PortalError("Active project not found", 404);

    if (data.action === "browse") {
      const root = await projectFolder(project);
      const folder = data.folder ? sourcePath(sourceUrl(String(data.folder))) : null;
      if (folder) requireInside(root, sourceUrl(folder), true);
      return json({ root, ...await browsePhotos(root, folder, enumValue(data.side, photoSides, "Side")) });
    }
    if (data.action === "choose" || data.action === "upload") {
      let photo: PortalPhoto;
      if (data.action === "choose") {
        const root = await projectFolder(project), url = String(data.url || "");
        requireInside(root, url);
        photo = await storePhoto((await readSourceFile(url)).bytes, sourcePath(url).split("/").pop()!, "sharepoint");
      } else {
        const upload = await takeUpload(String(data.pathname || ""), MAX_PHOTO_BYTES);
        try { photo = await storePhoto(upload.bytes || Buffer.alloc(0), text(data.name, "File name", 300), "upload"); }
        finally { await upload.discard().catch(() => {}); }
      }
      await (await drafts()).insertOne({ ...photo, _id: photo.id, projectId });
      return json({ photo: displayPhoto(photo, true) });
    }
    if (data.action === "save") {
      return json(await changeSpaces(projectId, actor, "space-saved", async (current, session) => {
        const store = await drafts(), spaces = current.spaces || [];
        const mine = spaces.find((space) => space.id === data.spaceId);
        const find = async (value: unknown) => {
          if (!value) return undefined;
          const kept = [mine?.before, mine?.after].find((photo) => photo?.id === value);
          if (kept) return kept;
          const draft = await store.findOne({ _id: String(value), projectId }, { session });
          if (!draft) throw new PortalError("A photo is no longer available. Choose it again.", 409);
          await store.deleteOne({ _id: draft._id }, { session });
          const { _id, projectId: _project, ...photo } = draft;
          return photo;
        };
        const before = await find(data.before), after = await find(data.after);
        const result = saveSpace(spaces, { id: data.spaceId ? String(data.spaceId) : undefined, version: data.version, name: data.name, before, after }, { id: randomUUID(), at: new Date().toISOString() });
        return { ...result, note: `${mine ? "Updated" : "Added"} the space ${result.space.name}${isComplete(result.space) ? " with before and after photos" : ""}` };
      }));
    }
    if (data.action === "remove")
      return json(await changeSpaces(projectId, actor, "space-removed", async (current) => {
        const result = removeSpace(current.spaces || [], text(data.spaceId, "Space"), data.version);
        return { ...result, note: `Removed the space ${result.space.name}` };
      }));
    throw new PortalError("Unknown photo action");
  } catch (error) { return failure(error); }
}
