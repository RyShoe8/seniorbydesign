"use client";
import FileIngest from "./FileIngest";
import { StatusBadge, type DisplayProject } from "./PortalWorkspace";

export default function ProjectFiles({ project, presentation, admin, onChanged }: {
  project: DisplayProject; presentation: boolean; admin: boolean; onChanged: () => Promise<void>;
}) {
  const relevant = project.documents.filter(file => presentation ? file.category === "Presentations" : file.category !== "Presentations");
  const current = relevant.filter(file => !file.historical);
  const history = relevant.filter(file => file.historical);
  const row = (file: typeof relevant[number], earlier = false) => <li className="portal-file-card" key={file.id}>
    <div className="portal-file-card-copy" tabIndex={0} data-source="SharePoint: Source document filename. Version numbers and saved dates are recorded by the portal when a file is imported."><strong>{file.name}</strong><span>
      {!presentation && `${file.category} · `}{file.revision ? `Version ${file.revision}` : "Linked file"}
      {file.ingestedAt && ` · ${new Date(file.ingestedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`}
    </span></div>
    <a className="portal-link secondary" href={`/api/portal/documents?project=${project._id}&document=${file.id}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${file.name}${file.revision ? ` version ${file.revision}` : ""}`}>{earlier ? "Open version" : "Open"} ↗</a>
  </li>;
  return <section className="portal-panel portal-project-files" id={presentation ? "presentation" : "documents"}>
    <header className="portal-files-heading"><div><h2>{presentation ? "Presentations" : "Documents"}</h2><p>{presentation ? "Current presentations shared with this project's clients." : "Current documents shared with this project's clients."}</p></div>
      {presentation && <div className="portal-presentation-status" tabIndex={0} data-source="Portal: Presentation status is maintained by SBD in the portal; it has no Smartsheet column mapping."><small>Presentation status</small><StatusBadge value={project.request?.presentation || "Not recorded"} /></div>}
    </header>
    {current.length ? <ul className="portal-file-list" aria-label={presentation ? "Current presentations" : "Current documents"}>{current.map(file => row(file))}</ul> : <div className="portal-files-empty"><strong>{presentation ? "No presentations published yet" : "No documents published yet"}</strong><p>{admin ? "Check SharePoint for updates or add a file below." : "Your SBD team will share files here when they are ready."}</p></div>}
    {admin && <FileIngest key={`${project._id}-${presentation}`} project={project} presentation={presentation} onChanged={onChanged} />}
    {history.length > 0 && <details className="portal-file-history"><summary>Earlier versions ({history.length})</summary><ul className="portal-file-list">{history.map(file => row(file, true))}</ul></details>}
  </section>;
}
