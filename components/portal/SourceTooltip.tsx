"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useSourceHints } from "./useSourceHints";

/** One floating source hint for the staff workspace, including existing native field hints. */
export default function SourceTooltip() {
  const [enabled] = useSourceHints();
  const [hint, setHint] = useState<{ text: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".portal-app");
    if (!root) return;
    const normalize = () => root.querySelectorAll<HTMLElement>("[title]").forEach(element => {
      if (/^(Smartsheet:|Portal only|SharePoint:|Portal:)/.test(element.title)) {
        element.dataset.sourceTitle = element.title;
        element.removeAttribute("title");
      }
    });
    normalize();
    const observer = new MutationObserver(normalize);
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });
    return () => {
      observer.disconnect();
      root.querySelectorAll<HTMLElement>("[data-source-title]").forEach(element => {
        element.title = element.dataset.sourceTitle || "";
        delete element.dataset.sourceTitle;
      });
    };
  }, []);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".portal-app");
    if (root) root.dataset.sourceHints = enabled ? "on" : "off";
    if (!enabled) { setHint(null); return; }
    let active: HTMLElement | null = null;
    let previous: string | null = null;
    const hide = () => {
      if (active) {
        if (previous === null) active.removeAttribute("aria-describedby");
        else active.setAttribute("aria-describedby", previous);
      }
      active = null; setHint(null);
    };
    const show = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-source], [data-source-title], [title]") : null;
      const text = target?.dataset.source || target?.dataset.sourceTitle || target?.title;
      if (!target || !target.closest(".portal-app") || !text || !/^(Smartsheet:|Portal only|SharePoint:|Portal:)/.test(text)) { hide(); return; }
      if (active !== target) { hide(); active = target; previous = target.getAttribute("aria-describedby"); target.setAttribute("aria-describedby", [previous, "portal-source-tooltip"].filter(Boolean).join(" ")); }
      const rect = target.getBoundingClientRect();
      const x = event instanceof PointerEvent ? event.clientX : rect.left;
      const y = event instanceof PointerEvent ? event.clientY : rect.bottom;
      setHint({ text, x: Math.max(12, Math.min(x + 12, window.innerWidth - 332)), y: Math.max(12, Math.min(y + 16, window.innerHeight - 132)) });
    };
    const leave = (event: PointerEvent) => { if (active && (!(event.relatedTarget instanceof Node) || !active.contains(event.relatedTarget))) hide(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    document.addEventListener("pointerover", show);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", show);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => { hide(); document.removeEventListener("pointerover", show); document.removeEventListener("pointerout", leave); document.removeEventListener("focusin", show); document.removeEventListener("focusout", hide); document.removeEventListener("keydown", escape); window.removeEventListener("scroll", hide, true); window.removeEventListener("blur", hide); };
  }, [enabled]);
  return enabled && hint ? createPortal(<div id="portal-source-tooltip" role="tooltip" className="portal-source-tooltip" style={{ left: hint.x, top: hint.y }}>{hint.text}</div>, document.body) : null;
}
