import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import { PortalError } from "@/lib/portal/policy";
import { disconnect } from "@/lib/quickbooks/client";
import { decideInvoice, quickbooksStatus, syncQuickBooks } from "@/lib/quickbooks/sync";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    await requirePortalActor(true);
    return json(await quickbooksStatus());
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(true);
    const data = await body(request, 2000);
    const invoice = String(data.invoiceId || "");
    switch (data.action) {
      case "match": await decideInvoice(actor, invoice, { action: "match", projectId: String(data.projectId || ""), always: data.always === true }); break;
      case "ignore": case "unmatch": case "mark-sent": case "unmark-sent": await decideInvoice(actor, invoice, { action: data.action }); break;
      case "asks-for":
        if (typeof data.deposit !== "boolean") throw new PortalError("Choose a deposit or the full amount");
        await decideInvoice(actor, invoice, { action: "asks-for", deposit: data.deposit }); break;
      case "sync": await syncQuickBooks(); break;
      case "disconnect":
        if (actor.role !== "admin") throw new PortalError("Administrator required", 403);
        await disconnect(); break;
      default: throw new PortalError("Unknown QuickBooks action");
    }
    return json(await quickbooksStatus());
  } catch (error) {
    return failure(error);
  }
}
