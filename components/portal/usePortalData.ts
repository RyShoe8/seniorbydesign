"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Actor, Membership, Organization } from "@/lib/portal/types";
import type { DisplayProject } from "./PortalWorkspace";

export async function api(path: string, data?: unknown) {
  const res = await fetch(
    `/api/portal/${path}`,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : { cache: "no-store" },
  );
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || "Request failed");
  return value;
}

export interface PortalData {
  projects: DisplayProject[];
  organizations: Organization[];
  actor: Actor;
}

export function usePortalData(pathname: string, busy: boolean, showDirectory: boolean, onError: (text: string) => void, initial?: PortalData) {
  const endpoint = initial ? "projects?view=overview" : "projects";
  const [loading, setLoading] = useState(!initial);
  const [projects, setProjects] = useState<DisplayProject[]>(initial?.projects || []),
    [organizations, setOrganizations] = useState<Organization[]>(initial?.organizations || []),
    [actor, setActor] = useState<Actor | null>(initial?.actor || null),
    [members, setMembers] = useState<Membership[]>([]);
  const [invitations, setInvitations] = useState<
    {
      email: string;
      organizationId: string;
      role: string;
      projectIds?: string[];
      delivery: string;
      expiresAt: string;
    }[]
  >([]);
  const refreshing = useRef(false);
  const hasDraft = useRef(false);
  const [directory, setDirectory] = useState<Organization[] | null>(null);
  const [revision, setRevision] = useState(0);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    const data = await api(endpoint);
    if (request !== sequence.current) return;
    hasDraft.current = false;
    setProjects(data.projects);
    setActor(data.actor);
    setOrganizations(data.organizations);
    setRevision(value => value + 1);
  }, [endpoint]);
  useEffect(() => {
    if (initial) return;
    load().catch(error => onError(error.message)).finally(() => setLoading(false));
  }, [load, onError, initial]);

  useEffect(() => {
    if (!showDirectory || !revision) {
      setDirectory(null);
      return;
    }
    let current = true;
    api("organizations").then(data => {
      if (!current) return;
      setMembers(data.members);
      setInvitations(data.invitations);
      setDirectory(data.organizations);
    }).catch(error => { if (current) onError(error.message); });
    return () => { current = false; };
  }, [showDirectory, revision, onError]);

  useEffect(() => {
    const refresh = async () => {
      // Keep edits intact: forms use project versions as keys.
      if (loading || document.visibilityState !== "visible" || busy || refreshing.current || hasDraft.current ||
          document.querySelector("dialog[open]") ||
          document.activeElement?.closest("input, textarea, select, [contenteditable=true]")) return;
      const request = sequence.current;
      refreshing.current = true;
      try {
        const data = await api(endpoint);
        if (request !== sequence.current || hasDraft.current || document.querySelector("dialog[open]")) return;
        setActor(data.actor);
        setOrganizations(data.organizations);
        setProjects(current => JSON.stringify(current) === JSON.stringify(data.projects) ? current : data.projects);
      } catch { /* Keep the last good view; the next refresh retries. */ }
      finally { refreshing.current = false; }
    };
    const markDraft = (event: Event) => {
      if ((event.target as HTMLElement)?.closest("form:not([data-ask])")) hasDraft.current = true;
    };
    const onFocus = () => { void refresh(); };
    document.addEventListener("input", markDraft);
    document.addEventListener("change", markDraft);
    const timer = window.setInterval(onFocus, 30000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => { document.removeEventListener("input", markDraft); document.removeEventListener("change", markDraft); window.clearInterval(timer); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
  }, [busy, loading, endpoint]);
  useEffect(() => { hasDraft.current = false; }, [pathname]);
  return { projects, actor, organizations, directory, members, invitations, loading, load };
}
