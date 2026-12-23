import { createHash } from "crypto";
import { collections } from "@/lib/portal/db";
import { openFile, takeUpload } from "@/lib/portal/file-store";
import { PortalError, text } from "@/lib/portal/policy";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import type { PortalDocument, Project } from "@/lib/portal/types";
import { checkedProjectFolder } from "@/lib/sharepoint/auto";
import { safeFileName, saveQuoteFile } from "@/lib/sharepoint/client";
import { sourceUrl } from "@/lib/sharepoint/files";
import { ingestFile } from "@/lib/sharepoint/ingest";
import { approveOwnFile } from "@/lib/sharepoint/shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const MAX_BYTES = 50 * 1024 * 1024;

async function folderOf(project: Project) {
  if (!project.filesFolder) throw new PortalError("Link this project's SharePoint folder under Edit project details before uploading a quote.");
  return checkedProjectFolder(project, project.filesFolder);
}
/** Saving to SharePoint can fail without losing the upload: the portal keeps its copy and staff can try again. */
async function trySave(root: string, name: string, bytes: Buffer) {
  try { return { saved: await saveQuoteFile(sourceUrl(root), name, bytes), problem: "" }; }
  catch (error) { return { saved: null, problem: error instanceof PortalError ? error.message : "SharePoint could not be reached." }; }
}

/** Quote files uploaded by SBD staff. Each joins the list of quotes to send, hidden from clients, and is added to the project's SharePoint folder. */
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(true), data = await body(request, 10000), c = await collections();
    const projectId = text(data.projectId, "Project ID");
    const load = async () => {
      const project = await c.projects.findOne({ _id: projectId, archived: false });
      if (!project) throw new PortalError("Active project not found", 404);
      return project;
    };
    const project = await load();

    if (data.action === "upload") {
      const upload = await takeUpload(String(data.pathname || ""), MAX_BYTES);
      try {
        const name = safeFileName(text(data.name, "File name", 300)), bytes = upload.bytes;
        if (!/.\.(pdf|docx?|xlsx?)$/i.test(name)) throw new PortalError("Upload the quote as a PDF, Word or Excel file", 415);
        if (!bytes?.length) throw new PortalError("Choose a file no larger than 50 MB", 413);
        if (/\.pdf$/i.test(name) && !bytes.subarray(0, 1024).includes("%PDF-")) throw new PortalError("This file is not a readable PDF", 415);
        const root = await folderOf(project);
        const contentHash = createHash("sha256").update(bytes).digest("hex");
        const same = project.documents.find((doc) => doc.category === "Quotes" && !doc.historical && doc.contentHash === contentHash);
        if (same) throw new PortalError(same.removed ? `This file is already here as ${same.name}, under skipped files. Put it back instead.` : `This file is already here as ${same.name}.`, 409);
        const { saved, problem } = await trySave(root, name, bytes);
        const url = saved?.url || sourceUrl(`${root}/${name}`);
        // Read again: saving to SharePoint takes long enough for someone else to change the project.
        await ingestFile(projectId, (await load()).version, {
          url, name: saved ? decodeURIComponent(url.split("/").pop()!) : name, category: "Quotes", hidden: true, family: `private:${url}`,
          sourceModified: new Date().toISOString(), sharepointPending: !saved,
        }, bytes, actor, saved?.sourceItemId, saved?.eTag);
        if (saved) await approveOwnFile(projectId, saved.url, actor);
        return json({ savedToSharePoint: Boolean(saved), problem });
      } finally { await upload.discard().catch(() => {}); }
    }

    if (data.action === "save-to-sharepoint") {
      const doc = project.documents.find((d) => d.id === data.documentId && d.sharepointPending);
      if (!doc?.storageId) throw new PortalError("This file is already in SharePoint. Refresh to see it.", 409);
      const stored = await openFile(doc.storageId);
      if (!stored) throw new PortalError("The uploaded file could not be opened", 404);
      const { saved, problem } = await trySave(await folderOf(project), doc.name, Buffer.from(await new Response(stored.stream).arrayBuffer()));
      if (!saved) throw new PortalError(problem, 502);
      const changes: Partial<PortalDocument> = { url: saved.url, sourceKey: createHash("sha256").update(`family:private:${saved.url}`).digest("hex"), sourceItemId: saved.sourceItemId, sourceETag: saved.eTag };
      await c.projects.updateOne({ _id: projectId, "documents.id": doc.id }, {
        $set: Object.fromEntries(Object.entries(changes).map(([key, value]) => [`documents.$.${key}`, value])),
        $unset: { "documents.$.sharepointPending": "" }, $inc: { version: 1 },
      });
      await approveOwnFile(projectId, saved.url, actor);
      return json({ savedToSharePoint: true });
    }
    throw new PortalError("Unknown quote action");
  } catch (error) { return failure(error); }
}
