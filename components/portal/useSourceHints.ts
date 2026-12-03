"use client";
import { useEffect, useState } from "react";
const KEY = "sbd.portal.source-hints";
const EVENT = "portal-source-hints-change";
export function useSourceHints() {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    const read = () => { try { setEnabled(localStorage.getItem(KEY) !== "off"); } catch { /* Storage may be unavailable. */ } };
    const changed = (event: Event) => setEnabled((event as CustomEvent<boolean>).detail);
    read();
    window.addEventListener("storage", read);
    window.addEventListener(EVENT, changed);
    return () => { window.removeEventListener("storage", read); window.removeEventListener(EVENT, changed); };
  }, []);
  const update = (value: boolean) => {
    setEnabled(value);
    try { localStorage.setItem(KEY, value ? "on" : "off"); } catch { /* Retain the current preference in mounted views. */ }
    window.dispatchEvent(new CustomEvent(EVENT, { detail: value }));
  };
  return [enabled, update] as const;
}
