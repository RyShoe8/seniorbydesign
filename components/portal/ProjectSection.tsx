"use client";
import type { ReactNode } from "react";

/** One part of a project page. Closed, it still says how things stand, so most visits need no click at all. */
export default function ProjectSection({ id, title, status, attention = false, sign = "Open", open, onToggle, children }: {
  id: string; title: string; status: ReactNode; attention?: boolean; /** What pressing a closed part does. */ sign?: string; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  return <section className="portal-part" id={`section-${id}`}>
    <h2><button type="button" className="portal-part-toggle" aria-expanded={open} aria-controls={`part-${id}`} onClick={onToggle}>
      <span className="portal-part-title">{title}</span>
      <span className={`portal-part-status ${attention ? "attention" : ""}`}>{status}</span>
      <span className="portal-part-sign" aria-hidden="true">{open ? "Close" : sign}</span>
    </button></h2>
    <div id={`part-${id}`} className="portal-part-body" hidden={!open}>{open && children}</div>
  </section>;
}
