"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { SortedFile } from "@/lib/sharepoint/shared";
import { ask } from "./Ask";
import type { DisplayProject } from "./PortalWorkspace";

type Review = { shared: { id: string; name: string }[]; files: SortedFile[]; folders: { path: string; name: string }[]; at: string | null };
type Decision = "approved" | "rejected";
const count = (total: number, one: string) => `${total} ${one}${total === 1 ? "" : "s"}`;
const list = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
const link = (path: string) => `https://seniorbydesign.sharepoint.com${path.split("/").map(encodeURIComponent).join("/")}`;
const kind = (file: SortedFile) => file.category || "Other file";
const CLIENTS_SEE = "Clients on this project see approved presentations and documents, and may be emailed about them. Quotes, contracts and other files stay hidden until you share them.";

/** Staff only: files in a SharePoint folder that several of a client's projects share. Each waits here until it is approved for this project. */
export default function SharedFiles({ project, onChanged }: { project: DisplayProject; onChanged: () => Promise<void> | void }) {
  const [review, setReview] = useState<Review | null>(null);
  const [working, setWorking] = useState(false), [message, setMessage] = useState(""), [problem, setProblem] = useState("");
  const load = useCallback(async () => {
    const response = await fetch(`/api/portal/shared-files?project=${encodeURIComponent(project._id)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    setReview(data);
  }, [project._id]);
  useEffect(() => { load().catch((error) => setProblem(error instanceof Error ? error.message : "The shared files could not be loaded")); }, [load, project.filesSync?.at, project.version]);
  if (!review?.shared.length) return problem ? <p role="alert" className="portal-alert">{problem}</p> : null;

  const files = review.files, inState = (state: SortedFile["state"]) => files.filter((file) => file.state === state);
  const suggested = inState("waiting"), misplaced = inState("misplaced"), unsure = inState("unsure"), older = inState("older"), elsewhere = inState("elsewhere"), rejected = inState("rejected");
  const here = (file: SortedFile) => file.suggestion.projectId === project._id;
  // Folders with something still to decide in them, for staff who would rather settle a whole folder at once.
  const folders = [...new Set([...suggested, ...misplaced, ...unsure].map((file) => file.folder))].filter(Boolean).sort();
  const nameOf = (id: string | null) => review.shared.find((other) => other.id === id)?.name;

  async function decide(choice: Decision | "restore" | "ask", target: { files?: string[]; folders?: string[] }, done: string) {
    setWorking(true); setMessage(""); setProblem("");
    try {
      const response = await fetch("/api/portal/shared-files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: project._id, choice, ...target }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      await load(); await onChanged();
      setMessage(`${done}${choice === "approved" ? " New files appear here within a minute or two." : ""}`);
    } catch (error) { setProblem(error instanceof Error ? error.message : "Please try again"); }
    finally { setWorking(false); }
  }
  const one = (file: SortedFile, choice: Decision) => decide(choice, { files: [file.path] }, `${file.name} was ${file.state === "misplaced" ? choice === "rejected" ? "taken out of this project. To undo this, open Rejected files below" : "kept" : choice}.`);
  const pathOf = (name: string) => files.find((file) => file.folder === name)!.path.split("/").slice(0, -1).join("/");
  async function folder(name: string, choice: Decision) {
    const path = pathOf(name);
    const total = files.filter((file) => file.folder === name || file.folder.startsWith(`${name}/`)).length;
    if (await ask({
      title: `${choice === "approved" ? "Approve" : "Reject"} the ${name} folder?`,
      detail: `This covers all ${count(total, "file")} in it now and anything added later, for this project only. ${choice === "approved" ? CLIENTS_SEE : "Nothing is deleted from SharePoint."}`,
      confirm: `${choice === "approved" ? "Approve" : "Reject"} folder`,
    })) await decide(choice, { folders: [path] }, `The ${name} folder was ${choice}.`);
  }
  async function allSuggested() {
    if (await ask({ title: `Approve ${count(suggested.length, "suggested file")}?`, detail: CLIENTS_SEE, confirm: "Approve" }))
      await decide("approved", { files: suggested.map((file) => file.path) }, `${count(suggested.length, "file")} approved.`);
  }
  async function takeOutAll() {
    if (await ask({
      title: `Take ${count(misplaced.length, "file")} out of this project?`,
      detail: `Clients on this project will no longer see ${misplaced.length === 1 ? "it" : "them"}, including earlier versions. Nothing is deleted from SharePoint or changed in other projects, and you can bring files back under Rejected files.`,
      confirm: "Take out",
    })) await decide("rejected", { files: misplaced.map((file) => file.path) }, `${count(misplaced.length, "file")} taken out of this project. To undo this, open Rejected files below.`);
  }
  const why = (file: SortedFile) => {
    const { projectId, reason, notFor, fits } = file.suggestion, other = nameOf(projectId);
    if (here(file)) return `Looks like this project: ${reason}`;
    if (other) return `Looks like ${other}: ${reason}`;
    if (notFor?.ids.includes(project._id)) return `Not this project: ${notFor.reason}`;
    const names = (fits || []).map(nameOf).filter((name): name is string => !!name);
    return fits && !fits.includes(project._id) && names.length ? `Looks like ${names.join(" or ")}` : `Not sure: ${reason}`;
  };
  const whyOlder = ({ instead }: SortedFile) => !instead ? "" : instead.copy
    ? `Same file as the one in ${instead.folder || "the main folder"}` : `Older version of ${instead.name}`;
  // Once the newer version is approved, an older presentation or document would not be added.
  const olderActions = ({ instead, category }: SortedFile): Decision[] => instead?.approved && (instead.copy || ["Presentations", "Documents"].includes(category)) ? [] : ["approved"];
  const fileLink = (file: SortedFile) => <a className="portal-quote-file" href={link(file.path)} target="_blank" rel="noopener noreferrer">{file.name}<span className="portal-sr-only"> (opens in SharePoint, in a new tab)</span></a>;
  const row = (file: SortedFile, note: ReactNode, actions: Decision[], labels = { rejected: "Reject", approved: "Approve" }) => <li className="portal-file-card" key={file.path}>
    <div className="portal-file-card-copy">
      {fileLink(file)}
      <span>{kind(file)}{file.folder && file.folder !== file.category ? ` · ${file.folder} folder` : ""}{file.here && file.state !== "misplaced" ? " · Already in this project" : ""}</span>
      <span>{note}</span>
    </div>
    <div className="portal-file-card-actions">
      {actions.includes("rejected") && <button type="button" className="secondary" disabled={working} onClick={() => one(file, "rejected")}>{labels.rejected}<span className="portal-sr-only"> {file.name}</span></button>}
      {actions.includes("approved") && <button type="button" className={here(file) && file.state === "waiting" ? undefined : "secondary"} disabled={working} onClick={() => one(file, "approved")}>{labels.approved}<span className="portal-sr-only"> {file.name}</span></button>}
    </div>
  </li>;

  return <section className="portal-panel portal-project-files portal-shared-files" aria-labelledby="shared-files-title">
    <header className="portal-files-heading"><div>
      <h2 id="shared-files-title">Files to approve</h2>
      <p>This project shares its SharePoint folder with {list(review.shared.map((other) => other.name))}. New files are added here only when you approve them. You only need to look at the files shown below; the folded lists can be left alone.</p>
    </div>
    {suggested.length > 1 && <div className="portal-actions"><button type="button" disabled={working} onClick={allSuggested}>Approve {suggested.length} suggested</button></div>}
    </header>
    {message && <p role="status" className="portal-alert">{message}</p>}
    {problem && <p role="alert" className="portal-alert">{problem}</p>}
    {!review.at ? <p className="portal-muted">The folder has not been read yet. Its files will be listed here in a few minutes.</p>
      : !suggested.length && !misplaced.length && <div className="portal-files-empty"><strong>Nothing to decide</strong><p>New files that look like this project&apos;s will be suggested here.</p></div>}
    {misplaced.length > 0 && <div className="portal-shared-group portal-misplaced">
      <div className="portal-section-title">
        <div><h3>In this project, but may belong elsewhere</h3>
          <p>{misplaced.length === 1 ? "This file looks" : `These ${misplaced.length} files look`} like another project&apos;s. Clients on this project can see {misplaced.length === 1 ? "it unless it is" : "any that aren't"} hidden.</p></div>
        {misplaced.length > 1 && <div className="portal-actions"><button type="button" disabled={working} onClick={takeOutAll}>Take out all {misplaced.length}</button></div>}
      </div>
      <ul className="portal-file-list">{misplaced.map((file) => row(file, why(file), ["rejected", "approved"], { rejected: "Take out", approved: "Keep" }))}</ul>
    </div>}
    {suggested.length > 0 && <div className="portal-shared-group">
      <h3>Suggested for this project</h3>
      <ul className="portal-file-list">{suggested.map((file) => row(file, why(file), ["rejected", "approved"]))}</ul>
    </div>}
    {unsure.length > 0 && <details className="portal-file-history"><summary>Not sure ({unsure.length})</summary>
      <p className="portal-muted">The portal can&apos;t tell which project these are for. You can leave them. Approve any that this project should have.</p>
      <ul className="portal-file-list">{unsure.map((file) => row(file, why(file), ["rejected", "approved"]))}</ul></details>}
    {folders.length > 0 && <details className="portal-file-history"><summary>Approve or reject a whole folder ({folders.length})</summary>
      <ul className="portal-file-list">{folders.map((name) => <li className="portal-file-card" key={name}>
        <div className="portal-file-card-copy"><strong>{name}</strong><span>{count(files.filter((file) => file.folder === name || file.folder.startsWith(`${name}/`)).length, "file")}</span></div>
        <div className="portal-file-card-actions">
          <button type="button" className="secondary" disabled={working} onClick={() => folder(name, "rejected")}>Reject folder<span className="portal-sr-only"> {name}</span></button>
          <button type="button" className="secondary" disabled={working} onClick={() => folder(name, "approved")}>Approve folder<span className="portal-sr-only"> {name}</span></button>
        </div>
      </li>)}</ul></details>}
    {older.length > 0 && <details className="portal-file-history"><summary>Older versions and copies ({older.length})</summary>
      <p className="portal-muted">You can leave these. Approve one only if this project should have it as well as, or instead of, the newest version.</p>
      <ul className="portal-file-list">{older.map((file) => row(file, whyOlder(file), olderActions(file)))}</ul></details>}
    {elsewhere.length > 0 && <details className="portal-file-history"><summary>Probably another project&apos;s ({elsewhere.length})</summary>
      <ul className="portal-file-list">{elsewhere.map((file) => row(file, why(file), ["approved"]))}</ul></details>}
    {rejected.length > 0 && <details className="portal-file-history"><summary>Rejected files ({rejected.length})</summary>
      <p className="portal-muted">Nothing here is deleted. Bring back a folder or a file to decide it again in the list above. A file that was already in this project goes straight back into it.</p>
      {[...new Set(rejected.map((file) => file.folder))].sort().map((name) => {
        const inside = rejected.filter((file) => file.folder === name), label = name || "Main folder";
        const back = () => name ? decide("restore", { folders: [pathOf(name)] }, `The ${name} folder was brought back.`) : decide("restore", { files: inside.map((file) => file.path) }, `${count(inside.length, "file")} brought back.`);
        return <div className="portal-rejected-folder" key={name}>
          <details><summary>{label} ({inside.length})</summary>
            <ul className="portal-file-list">{inside.map((file) => <li className="portal-file-card" key={file.path}>
              <div className="portal-file-card-copy">{fileLink(file)}<span>Rejected by {file.by}</span></div>
              <div className="portal-file-card-actions"><button type="button" className="secondary" disabled={working} onClick={() => decide("restore", { files: [file.path] }, `${file.name} was brought back.`)}>Bring back<span className="portal-sr-only"> {file.name}</span></button></div>
            </li>)}</ul></details>
          <button type="button" className="secondary" disabled={working} onClick={back}>Bring back {name ? "folder" : "all"}<span className="portal-sr-only"> {label}</span></button>
        </div>;
      })}</details>}
    {review.folders.length > 0 && <div className="portal-muted portal-approved-folders"><p>New files in these folders are approved automatically:</p>
      <ul>{review.folders.map((entry) => <li key={entry.path}>{entry.name} <button type="button" className="portal-text-button" disabled={working} onClick={() => decide("ask", { folders: [entry.path] }, `New files in ${entry.name} will wait for approval.`)}>Ask first<span className="portal-sr-only"> for {entry.name}</span></button></li>)}</ul></div>}
  </section>;
}
