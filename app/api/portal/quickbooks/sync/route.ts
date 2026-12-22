import { timingSafeEqual } from "crypto";
import { PortalError } from "@/lib/portal/policy";
import { json } from "@/lib/portal/server";
import { syncQuickBooks } from "@/lib/quickbooks/sync";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Called every 15 minutes (see vercel.json), never from the browser. Vercel sends CRON_SECRET as a bearer token.
export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET || "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  if (!expected || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)))
    return json({ error: "Unauthorized" }, 401);
  try {
    return json(await syncQuickBooks());
  } catch (error) {
    console.error("QuickBooks check failed", error);
    return json({ error: error instanceof PortalError ? error.message : "QuickBooks check failed" }, 500);
  }
}
