"use client";
import { useEffect, useState } from "react";
import type { DisplayProject } from "./PortalWorkspace";

const KEY = "sbd-portal-manager";
const managers = (projects: DisplayProject[]) => [...new Set(projects.map((p) => p.request?.assignedTo?.trim()).filter((name): name is string => Boolean(name)))].sort();

/** The project manager whose work is shown. Remembered on this computer, so it is chosen once. */
export function useManager() {
  const [manager, set] = useState("");
  useEffect(() => { try { set(localStorage.getItem(KEY) || ""); } catch { /* Everyone's projects show. */ } }, []);
  return [manager, (value: string) => { set(value); try { localStorage.setItem(KEY, value); } catch { /* Not remembered. */ } }] as const;
}
/** A remembered manager with no projects left would hide everything, so it is ignored. */
export const managedBy = (project: DisplayProject, manager: string, all: DisplayProject[]) =>
  !manager || !managers(all).includes(manager) || project.request?.assignedTo?.trim() === manager;

export function ManagerPicker({ projects, value, onChange }: { projects: DisplayProject[]; value: string; onChange: (value: string) => void }) {
  const names = managers(projects);
  if (names.length < 2) return null;
  return <label className="portal-manager">Show projects for<select value={names.includes(value) ? value : ""} onChange={(event) => onChange(event.target.value)}>
    <option value="">Everyone</option>{names.map((name) => <option key={name}>{name}</option>)}
  </select></label>;
}
