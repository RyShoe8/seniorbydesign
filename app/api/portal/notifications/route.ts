import { timingSafeEqual } from "crypto";
import { announceSharedItems } from "@/lib/portal/client-updates";
import { deliverEmails } from "@/lib/portal/notifications";
import { json } from "@/lib/portal/server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const matches = (supplied: string, expected = "") =>
  Boolean(expected) &&
  Buffer.byteLength(supplied) === Buffer.byteLength(expected) &&
  timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
// Called on a schedule (see vercel.json), never from the browser. Vercel sends CRON_SECRET as a bearer token.
// Emails normally go out as soon as something happens; this retries any that failed and announces new files.
export async function GET(request: Request) {
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  if (!matches(supplied, process.env.CRON_SECRET) && !matches(supplied, process.env.PORTAL_NOTIFICATION_SECRET))
    return json({ error: "Unauthorized" }, 401);
  try {
    const start = Date.now();
    await announceSharedItems(start + 20_000);
    return json(await deliverEmails({ until: start + 40_000 }));
  } catch (error) {
    console.error("Portal email run failed", error);
    return json({ error: "Email run failed" }, 500);
  }
}
