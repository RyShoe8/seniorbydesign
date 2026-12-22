import type { Collection } from "mongodb";
import type { WorkflowEvent } from "./types";

// Quote changes already have their own revision state on the scope. These
// reports need a reply in History independently of the official project status.
export const operationalReports = ["report-payment", "report-delivery", "delivery-issue", "request-install"];

export async function pendingReports(events: Collection<WorkflowEvent>, projectIds?: string[]) {
  if (projectIds?.length === 0) return new Set<string>();
  return new Set(await events.distinct("projectId", {
    ...(projectIds && { projectId: { $in: projectIds } }),
    action: { $in: operationalReports },
    resolution: { $exists: false },
  }));
}
