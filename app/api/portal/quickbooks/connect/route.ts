import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import { PortalError } from "@/lib/portal/policy";
import { beginSignIn } from "@/lib/quickbooks/client";
export const dynamic = "force-dynamic";

/** Starts the connection and returns the Intuit page to open. */
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(true);
    await body(request, 200);
    if (actor.role !== "admin") throw new PortalError("Administrator required", 403);
    return json({ url: await beginSignIn(actor.id) });
  } catch (error) {
    return failure(error);
  }
}
