import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import { PortalError } from "@/lib/portal/policy";
import { removeLeftovers } from "@/lib/portal/leftovers";
import { connectWebhook, sheetStatus, syncSheet } from "@/lib/smartsheet/sync";
import { setSheetWrites } from "@/lib/smartsheet/writes";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    await requirePortalActor(true);
    return json(await sheetStatus());
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(true);
    const data = await body(request, 2000);
    if (data.action === "preview") return json(await syncSheet({ dryRun: true }));
    if (actor.role !== "admin") throw new PortalError("Administrator required", 403);
    if (data.action === "sync") return json(await syncSheet());
    if (data.action === "set-writes") {
      if (typeof data.enabled !== "boolean") throw new PortalError("Choose on or off");
      await setSheetWrites(data.enabled);
      return json({ success: true });
    }
    if (data.action === "remove-leftovers") {
      const { attached } = await removeLeftovers(data.projects, actor);
      // The removed project's quote rows become projects now, rather than at the next sheet change.
      if (!attached) return json({ success: true });
      try { return json(await syncSheet()); }
      catch { return json({ success: true, warning: "The project was removed, but the sheet could not be read. Choose Update now to bring its rows in." }); }
    }
    if (data.action === "connect-webhook") {
      await connectWebhook();
      return json({ success: true });
    }
    throw new PortalError("Unknown Smartsheet action");
  } catch (error) {
    return failure(error);
  }
}
