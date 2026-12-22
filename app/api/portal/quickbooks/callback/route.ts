import { NextResponse } from "next/server";
import { accountOrigin } from "@/lib/portal/origins";
import { PortalError } from "@/lib/portal/policy";
import { requirePortalActor } from "@/lib/portal/server";
import { finishSignIn } from "@/lib/quickbooks/client";
export const dynamic = "force-dynamic";

/** Intuit sends the person back here after they approve or decline. */
export async function GET(request: Request) {
  const back = new URL("/portal/quickbooks", accountOrigin("staff") || request.url);
  try {
    const actor = await requirePortalActor(true);
    if (actor.role !== "admin") throw new PortalError("Administrator required", 403);
    await finishSignIn(actor, new URL(request.url).searchParams);
    back.searchParams.set("connected", "1");
  } catch (error) {
    if (!(error instanceof PortalError)) console.error("QuickBooks connection failed", error);
    back.searchParams.set("problem", error instanceof PortalError && error.status === 400 ? "expired" : error instanceof PortalError && error.status === 403 ? "admin" : "failed");
  }
  const response = NextResponse.redirect(back);
  // The address Intuit used holds a one-time code; keep it out of caches and referrers.
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
