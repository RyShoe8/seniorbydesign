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

  const files = review.files, waiting = files.filter((file) => file.state === "waiting"), elsewhere = files.filter((file) => file.state === "elsewhere"), older = files.filter((file) => file.state === "older");
  const rejected = files.filter((file) => file.state === "rejected"), here = (file: SortedFile) => file.suggestion.projectId === project._id;
  const suggested = waiting.filter(here), folders = [...new Set(waiting.map((file) => file.folder))].sort();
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
  const one = (file: SortedFile, choice: Decision) => decide(choice, { files: [file.path] }, `${file.name} was ${choice}.`);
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
  const why = (file: SortedFile) => {
    const other = nameOf(file.suggestion.projectId), { notFor } = file.suggestion;
    if (!other && !here(file) && notFor?.ids.includes(project._id)) return `Not this project: ${notFor.reason}`;
    return `${here(file) ? "Looks like this project" : other ? `Looks like ${other}` : "Not sure"}: ${file.suggestion.reason}`;
  };
  const whyOlder = ({ instead }: SortedFile) => !instead ? "" : instead.copy
    ? `Same file as the one in ${instead.folder || "the main folder"}` : `Older version of ${instead.name}`;
  // Once the newer version is approved, an older presentation or document would not be added.
  const olderActions = ({ instead, category }: SortedFile): Decision[] => instead?.approved && (instead.copy || ["Presentations", "Documents"].includes(category)) ? [] : ["approved"];
  const fileLink = (file: SortedFile) => <a className="portal-quote-file" href={link(file.path)} target="_blank" rel="noopener noreferrer">{file.name}<span className="portal-sr-only"> (opens in SharePoint, in a new tab)</span></a>;
  const row = (file: SortedFile, note: ReactNode, actions: Decision[]) => <li className="portal-file-card" key={file.path}>
    <div className="portal-file-card-copy">
      {fileLink(file)}
      <span>{kind(file)}{file.here ? " · Already in this project" : ""}</span>
      <span>{note}</span>
    </div>
    <div className="portal-file-card-actions">
      {actions.includes("rejected") && <button type="button" className="secondary" disabled={working} onClick={() => one(file, "rejected")}>Reject<span className="portal-sr-only"> {file.name}</span></button>}
      {actions.includes("approved") && <button type="button" className={here(file) && file.state === "waiting" ? undefined : "secondary"} disabled={working} onClick={() => one(file, "approved")}>Approve<span className="portal-sr-only"> {file.name}</span></button>}
    </div>
  </li>;

  return <section className="portal-panel portal-project-files portal-shared-files" aria-labelledby="shared-files-title">
    <header className="portal-files-heading"><div>
      <h2 id="shared-files-title">Files to approve</h2>
      <p>This project shares its SharePoint folder with {list(review.shared.map((other) => other.name))}. The portal suggests where each file belongs from quote numbers, file names and folders. New files are added here only when you approve them.</p>
    </div>
    {suggested.length > 1 && <div className="portal-actions"><button type="button" disabled={working} onClick={allSuggested}>Approve {suggested.length} suggested</button></div>}
    </header>
    {message && <p role="status" className="portal-alert">{message}</p>}
    {problem && <p role="alert" className="portal-alert">{problem}</p>}
    {!review.at ? <p className="portal-muted">The folder has not been read yet. Its files will be listed here in a few minutes.</p>
      : !waiting.length && <div className="portal-files-empty"><strong>No files waiting for a decision</strong></div>}
    {folders.map((name) => {
      const inside = waiting.filter((file) => file.folder === name).sort((a, b) => Number(here(b)) - Number(here(a)) || a.name.localeCompare(b.name));
      return <div className="portal-shared-folder" key={name}>
        <div className="portal-section-title">
          <h3>{name || "Main folder"}</h3>
          {name && <div className="portal-actions">
            <button type="button" className="portal-text-button" disabled={working} onClick={() => folder(name, "rejected")}>Reject folder<span className="portal-sr-only"> {name}</span></button>
            <button type="button" className="portal-text-button" disabled={working} onClick={() => folder(name, "approved")}>Approve folder<span className="portal-sr-only"> {name}</span></button>
          </div>}
        </div>
        <ul className="portal-file-list">{inside.map((file) => row(file, why(file), ["rejected", "approved"]))}</ul>
      </div>;
    })}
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
