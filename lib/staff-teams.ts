export const teams = {
  leadership: "Leadership",
  studio: "Design Studio",
  arch: "Architectural Design",
  remodels: "Remodels",
  pwl: "Purchasing, Warehouse & Logistics",
};

export type TeamId = keyof typeof teams;
export type Assignment = { team: TeamId; title: string; lead: string };
export type Preset = Assignment & { name: string };

export function validAssignment(value: unknown): value is Assignment {
  if (!value || typeof value !== "object") return false;
  const { team, title, lead } = value as Record<string, unknown>;
  return typeof team === "string" && Object.hasOwn(teams, team)
    && typeof title === "string" && title.length <= 120
    && typeof lead === "string" && lead.length <= 80;
}
