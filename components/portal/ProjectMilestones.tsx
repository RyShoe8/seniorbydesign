"use client";
import { useState } from "react";
import type { Milestones } from "@/lib/portal/types";
import { missingBeforeRelease, paymentReceived, paymentStatusText, reached, releasedToOrder, sbdToday } from "@/lib/portal/requests";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import { titleOf } from "@/lib/portal/names";
import { ask } from "./Ask";
import { displayDate, type DisplayProject } from "./PortalWorkspace";
import { QuickField, saveField, type OnChanged } from "./ProjectWork";

const inWords = (items: string[]) => new Intl.ListFormat("en").format(items);

/** Releases a project to order, or undoes it, after saying what is missing and who will be told. */
function useRelease(project: DisplayProject, onChanged: OnChanged) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const setRelease = async (value: string) => {
    const missing = missingBeforeRelease(project);
    const sheet = project.request?.sheetStatus ? " The Status in Smartsheet doesn't change by itself, so update it there too." : "";
    const agreed = await ask(value
      ? { title: "Release this project to order?", detail: `${missing.length ? `The portal has no record of ${inWords(missing)}. ` : ""}The client will be emailed that SBD is ordering their furnishings.${sheet}`, confirm: missing.length ? "Release anyway" : "Release to order" }
      : { title: "Undo the release to order?", detail: "The project goes back to contract and deposit. The client isn't emailed about this.", confirm: "Undo release" });
    if (!agreed) return;
    setBusy(true); setError("");
    let saved = false;
    try { await saveField(project, "released", value); saved = true; }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Could not save"); }
    await onChanged(saved);
    setBusy(false);
  };
  return { busy, error, setRelease };
}

export function ReleaseToOrder({ project, onChanged }: { project: DisplayProject; onChanged: OnChanged }) {
  const { busy, error, setRelease } = useRelease(project, onChanged);
  return <><button type="button" disabled={busy} onClick={() => void setRelease(sbdToday())}>{busy ? "Saving…" : "Release to order"}<span className="portal-sr-only">: {titleOf(project)}</span></button>
    {error && <p role="alert" className="portal-alert">{error}</p>}</>;
}

/** The points between the client's approval and the install, in order, each with its date. */
export function ProjectMilestones({ project, staff, onChanged }: { project: DisplayProject; staff: boolean; onChanged: OnChanged }) {
  const { busy, error, setRelease } = useRelease(project, onChanged);
  const released = releasedToOrder(project), releasedOn = project.milestones?.released;
  const shown = (key: keyof Milestones, done: string) => {
    const value = project.milestones?.[key];
    if (!value) return "Not yet";
    if (value === "yes") return staff ? `${done}, date not recorded` : done;
    return reached(project, key) ? displayDate(value) : `Planned for ${displayDate(value)}`;
  };
  const date = (key: keyof Milestones, label: string, done: string) => {
    if (!staff) return shown(key, done);
    // A value that came from the sheet is changed there, so the two never disagree.
    if (project.sheetSource?.fields[`milestones.${key}`]?.state === "sheet") return <span tabIndex={0} data-source={smartsheetHint(key)}>{shown(key, done)}<small> From Smartsheet</small></span>;
    const value = project.milestones?.[key];
    return <QuickField project={project} field={key} label={label} type="date" value={value && value !== "yes" ? value : ""} onChanged={onChanged} />;
  };
  const row = (key: string, done: boolean, label: React.ReactNode, value: React.ReactNode) =>
    <li key={key} className={done ? "done" : ""}><i aria-hidden="true">{done ? "✓" : ""}</i><strong>{label}<span className="portal-sr-only">{done ? " (done)" : " (not yet)"}</span></strong><div className="portal-milestone-value">{value}</div></li>;
  return <section className="portal-panel" id="milestones" data-source-project={project._id}>
    <h2>{staff ? "Contract to delivery" : "Your order, step by step"}</h2>
    <ol className="portal-milestones">
      {row("contract", reached(project, "contractSigned"), "Contract signed", date("contractSigned", "Contract signed", "Signed"))}
      {row("payment", paymentReceived(project), "Deposit or payment", <span tabIndex={staff ? 0 : undefined} data-source={smartsheetHint("payment")}>{paymentStatusText(project)}</span>)}
      {row("released", released, staff ? "Released to order" : "Ordering started", releasedOn
        ? <><span tabIndex={staff ? 0 : undefined} data-source="Portal: The day SBD staff released this project to order. It does not come from Smartsheet.">{displayDate(releasedOn)}</span>{staff && <> <button type="button" className="portal-text-button" disabled={busy} onClick={() => void setRelease("")}>Undo</button></>}</>
        : released ? (staff ? "Yes, date not recorded" : "Yes")
        : staff ? <button type="button" disabled={busy} onClick={() => void setRelease(sbdToday())}>{busy ? "Saving…" : "Release to order"}</button> : "Not yet")}
      {staff && row("bol", reached(project, "bolFinal"), <>Bill of lading final <small>Staff only</small></>, date("bolFinal", "Bill of lading final", "Final"))}
      {row("truck", reached(project, "truckLoaded"), staff ? "Truck loaded" : "On its way", date("truckLoaded", "Truck loaded", "Loaded"))}
    </ol>
    {error && <p role="alert" className="portal-alert">{error}</p>}
  </section>;
}
