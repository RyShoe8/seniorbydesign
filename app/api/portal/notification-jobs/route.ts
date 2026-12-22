import { ObjectId } from "mongodb";
import { queueCollection } from "@/lib/portal/notifications";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import { PortalError } from "@/lib/portal/policy";
export const dynamic = "force-dynamic";
/** Emails Brevo has not accepted. Records from before delivery was switched on have no version and are left out. */
export async function GET() {
  try {
    await requirePortalActor(true);
    return json(
      await (await queueCollection())
        .find({ v: 2, state: "failed" })
        .project({ projectId: 1, action: 1, audience: 1, to: 1, subject: 1, state: 1, attempts: 1, createdAt: 1 })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray(),
    );
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    await requirePortalActor(true);
    const data = await body(request, 10000);
    if (typeof data.id !== "string" || !ObjectId.isValid(data.id))
      throw new PortalError("Invalid notification");
    // Goes out on the next scheduled run.
    await (await queueCollection()).updateOne(
      { _id: new ObjectId(data.id), v: 2, state: "failed" },
      { $set: { state: "pending", attempts: 0, nextAt: new Date() } },
    );
    return json({ success: true });
  } catch (e) {
    return failure(e);
  }
}
