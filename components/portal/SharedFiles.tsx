"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { SortedFile } from "@/lib/sharepoint/shared";
import { ask } from "./Ask";
import type { DisplayProject } from "./PortalWorkspace";

type Review = { shared: { id: string; name: string }[]; files: SortedFile[]; at: string | null };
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
  useEffect(() => { load().catch((error) => setProblem(error instanceof Error ? error.message : "The shared files could not be loaded")); }, [load, project.filesSync?.at]);
  if (!review?.shared.length) return problem ? <p role="alert" className="portal-alert">{problem}</p> : null;

  const files = review.files, waiting = files.filter((file) => file.state === "waiting"), elsewhere = files.filter((file) => file.state === "elsewhere");
  const decided = files.filter((file) => file.by), here = (file: SortedFile) => file.suggestion.projectId === project._id;
  const suggested = waiting.filter(here), folders = [...new Set(waiting.map((file) => file.folder))].sort();
  const nameOf = (id: string | null) => review.shared.find((other) => other.id === id)?.name;

  async function decide(choice: Decision, target: { files?: string[]; folders?: string[] }, done: string) {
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
  async function folder(name: string, choice: Decision) {
    const path = files.find((file) => file.folder === name)!.path.split("/").slice(0, -1).join("/");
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
    const other = nameOf(file.suggestion.projectId);
    return `${here(file) ? "Looks like this project" : other ? `Looks like ${other}` : "Not sure"}: ${file.suggestion.reason}`;
  };
  const row = (file: SortedFile, note: ReactNode, actions: Decision[]) => <li className="portal-file-card" key={file.path}>
    <div className="portal-file-card-copy">
      <a className="portal-quote-file" href={link(file.path)} target="_blank" rel="noopener noreferrer">{file.name}<span className="portal-sr-only"> (opens in SharePoint, in a new tab)</span></a>
      <span>{kind(file)}{file.here ? " · Already in this project" : ""}</span>
      <span>{note}</span>
    </div>
    <div className="portal-file-card-actions">
      {actions.includes("rejected") && <button type="button" className="secondary" disabled={working} onClick={() => one(file, "rejected")}>Reject<span className="portal-sr-only"> {file.name}</span></button>}
      {actions.includes("approved") && <button type="button" className={here(file) ? undefined : "secondary"} disabled={working} onClick={() => one(file, "approved")}>Approve<span className="portal-sr-only"> {file.name}</span></button>}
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
    {elsewhere.length > 0 && <details className="portal-file-history"><summary>Probably another project&apos;s ({elsewhere.length})</summary>
      <ul className="portal-file-list">{elsewhere.map((file) => row(file, why(file), ["approved"]))}</ul></details>}
    {decided.length > 0 && <details className="portal-file-history"><summary>Already decided ({decided.length})</summary>
      <ul className="portal-file-list">{decided.map((file) => row(file, `${file.state === "approved" ? "Approved" : "Rejected"} by ${file.by}`, [file.state === "approved" ? "rejected" : "approved"]))}</ul></details>}
  </section>;
}
