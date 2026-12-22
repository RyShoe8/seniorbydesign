"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { describeSource, type SourceDescription } from "@/lib/smartsheet/field-hints";
import type { DisplayProject } from "./PortalWorkspace";
import { useSourceHints } from "./useSourceHints";

const ID = "portal-source-tooltip";
const SHOW_DELAY = 250;
/** Long enough to move from the field onto the link. */
const HIDE_DELAY = 350;
const INTERACTIVE = "a, button, input, select, textarea, summary";
interface Hint extends SourceDescription { x: number; y: number; above: boolean; host: Element }

/** One floating hint naming the Smartsheet cell a field comes from, with a link to its row. Staff only. */
export default function SourceTooltip({ projects }: { projects: DisplayProject[] }) {
  const [enabled] = useSourceHints();
  const [hint, setHint] = useState<Hint | null>(null);
  const latest = useRef(projects);
  latest.current = projects;
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".portal-app");
    if (root) root.dataset.sourceHints = enabled ? "on" : "off";
    if (!enabled) { setHint(null); return; }
    let active: HTMLElement | null = null;
    let previous: string | null = null;
    let returning = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooltip = () => document.getElementById(ID);
    const inside = (node: EventTarget | null) => node instanceof Node && Boolean(tooltip()?.contains(node));
    const hide = () => {
      clearTimeout(timer);
      if (active) {
        if (previous === null) active.removeAttribute("aria-describedby");
        else active.setAttribute("aria-describedby", previous);
      }
      active = null; setHint(null);
    };
    // Scrolling moves the field away from its hint, but must not cancel one that is about to show.
    const scrolled = () => { if (active) hide(); };
    const hideSoon = () => { clearTimeout(timer); timer = setTimeout(hide, HIDE_DELAY); };
    const show = (target: HTMLElement, x: number, y: number) => {
      if (!target.isConnected) return;
      hide();
      active = target;
      previous = target.getAttribute("aria-describedby");
      target.setAttribute("aria-describedby", [previous, ID].filter(Boolean).join(" "));
      const id = target.closest<HTMLElement>("[data-source-project]")?.dataset.sourceProject;
      const row = target.closest<HTMLElement>("[data-source-row]")?.dataset.sourceRow;
      const above = y > window.innerHeight - 200;
      setHint({
        ...describeSource(target.dataset.source!, latest.current.find((project) => project._id === id), row ? Number(row) : undefined),
        x: Math.max(12, Math.min(x, window.innerWidth - 312)), y: above ? y - 10 : y + 14, above,
        // An open dialog covers the rest of the page, so its hints have to sit inside it.
        host: target.closest("dialog") || document.body,
      });
    };
    const field = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-source]") : null;
      return target?.dataset.source && target.closest(".portal-app") ? target : null;
    };
    const over = (event: PointerEvent) => {
      if (inside(event.target)) { clearTimeout(timer); return; }
      const target = field(event);
      if (!target) return;
      clearTimeout(timer);
      // A label and the input in it share one source; moving between them is not a new field.
      if (active && active.dataset.source === target.dataset.source && (active.contains(target) || target.contains(active))) return;
      const { clientX, clientY } = event;
      timer = setTimeout(() => show(target, clientX, clientY), SHOW_DELAY);
    };
    const out = (event: PointerEvent) => {
      // Lifting a finger also counts as leaving; a tapped hint stays until the next tap.
      if (event.pointerType === "touch") return;
      if (active) hideSoon(); else clearTimeout(timer);
    };
    const press = (event: PointerEvent) => {
      if (inside(event.target)) return;
      if (event.pointerType === "touch" && field(event) && !(event.target as Element).closest(INTERACTIVE)) return;
      hide();
    };
    const focus = (event: FocusEvent) => {
      if (inside(event.target)) { clearTimeout(timer); return; }
      if (returning) return;
      const target = field(event);
      // Typing in a form should not be covered by hints, so inputs show theirs on hover only.
      if (!target || !target.matches(":focus-visible") || target.matches("input, select, textarea")) return;
      const rect = target.getBoundingClientRect();
      show(target, rect.left, Math.min(rect.bottom, window.innerHeight - 12));
    };
    const blur = (event: FocusEvent) => { if (!inside(event.relatedTarget)) hide(); };
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape" && active) {
        const back = inside(document.activeElement) ? active : null;
        hide();
        // Going back to the field should not reopen what was just dismissed.
        returning = true; back?.focus(); returning = false;
      }
      // From a focused field, Enter steps onto the link.
      if (event.key === "Enter" && active && document.activeElement === active && !active.matches(INTERACTIVE)) {
        const link = tooltip()?.querySelector("a");
        if (link) { event.preventDefault(); link.focus(); }
      }
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    document.addEventListener("pointerdown", press);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", blur);
    document.addEventListener("keydown", keys);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", blur);
      document.removeEventListener("keydown", keys);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("blur", hide);
    };
  }, [enabled]);
  if (!enabled || !hint) return null;
  return createPortal(
    <div id={ID} role="tooltip" className={`portal-source-tooltip${hint.above ? " above" : ""}`} style={{ left: hint.x, top: hint.y }}>
      <strong>{hint.title}</strong>
      <span>{hint.text}</span>
      {hint.links.map((link) => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">{link.label}<span className="portal-sr-only"> (opens in a new tab)</span></a>)}
    </div>,
    hint.host,
  );
}
