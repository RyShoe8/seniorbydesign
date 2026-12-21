import type { Preset, TeamId } from "./staff-teams";

// December 2026 chart. Only returned by the administrator-only staff endpoint.
function entry(team: TeamId, name: string, title: string, lead = ""): Preset {
  return { team, name, title, lead };
}
export const roster = [
  entry("leadership", "Reid Bonner", "CEO / President, Co-owner"),
  entry("leadership", "Glenn Segler", "COO, Co-owner"),
  entry("leadership", "Jimmy Hong", "CFO · Finance and accounting"),
  entry("studio", "Sir-James Joiner", "Studio Director / Project Management Lead"),
  entry("studio", "Steven Allen", "Creative Director"),
  entry("studio", "Annie Tharp", "Director of Design · Design and FF&E oversight"),
  entry("studio", "Laura Wright", "Interior Designer"),
  entry("studio", "Erin Kelly", "Junior Designer"),
  entry("arch", "Madison Gowins", "Senior Architectural Designer / PM"),
  entry("arch", "Warren Wyatt", "Senior Design Coordinator", "Madison Gowins"),
  entry("arch", "Trent Chalmers", "Interior Designer · Revit elevations", "Madison Gowins"),
  entry("arch", "Kayla Winter", "Senior Architectural Designer / PM"),
  entry("arch", "Katherine White", "Architectural Designer", "Kayla Winter"),
  entry("arch", "Elizabeth Cabal", "Junior Designer · Revit support", "Kayla Winter"),
  entry("remodels", "Jackie Jenkins", "Remodel Project Manager"),
  entry("remodels", "Tiffany Duck", "FF&E Remodel Coordinator · client communication", "Jackie Jenkins"),
  entry("remodels", "Gianna Niccolai", "Intern · portal contact for Ryan", "Jackie Jenkins"),
  entry("pwl", "Mario Velazco", "Purchasing Manager"),
  entry("pwl", "Rachel Rush", "Warehouse & Logistics Manager"),
  entry("pwl", "Alois Skloss", "Warehouse / Inventory Control"),
  entry("pwl", "John", "Driver / Installer"),
];
