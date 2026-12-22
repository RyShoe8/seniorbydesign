import { failure, json, requirePortalActor } from "@/lib/portal/server";
import { readProjects } from "@/lib/portal/project-view";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const actor = await requirePortalActor();
    const overview = request && new URL(request.url).searchParams.get("view") === "overview";
    return json(await readProjects(actor, overview));
  } catch (error) {
    return failure(error);
  }
}
