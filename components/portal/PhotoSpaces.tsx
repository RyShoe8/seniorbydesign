"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DisplayPhoto, DisplaySpace, PhotoSide } from "@/lib/portal/spaces";
import type { DisplayProject } from "./PortalWorkspace";
import "./photo-spaces.css";

const LABELS = { before: "Before", after: "After" } as const;
const SIDES: PhotoSide[] = ["before", "after"];
const photoUrl = (projectId: string, photo: DisplayPhoto, thumb = false) =>
  `/api/portal/photos?project=${encodeURIComponent(projectId)}&photo=${encodeURIComponent(photo.id)}${thumb ? "&size=thumb" : ""}`;
const problemText = (error: unknown) => error instanceof Error ? error.message : "Please try again";

async function send<T>(data: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/portal/photos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Please try again");
  return result;
}

export default function PhotoSpaces({ project, staff, onChanged }: { project: DisplayProject; staff: boolean; onChanged: () => Promise<void> }) {
  const spaces = project.spaces || [];
  const [editing, setEditing] = useState<DisplaySpace | "new" | null>(null);
  const [viewing, setViewing] = useState<DisplaySpace | null>(null);
  const editable = staff && !project.archived;
  return <section className="portal-panel" id="photos">
    <header className="portal-files-heading">
      <div><h2>Before and after</h2><p>{staff ? "Add each space with its before and after views. Clients see a space once it has both." : "See how each space has changed."}</p></div>
      {editable && <button type="button" onClick={() => setEditing("new")}>+ Add a space</button>}
    </header>
    {spaces.length ? <ul className="portal-spaces">{spaces.map(space => {
      const missing = SIDES.filter(side => !space[side]);
      return <li key={space.id} className="portal-space">
        <div className="portal-space-heading"><h3>{space.name}</h3>
          {staff && <span className={`portal-space-state ${missing.length ? "waiting" : ""}`}>{missing.length ? `Not visible to client: needs ${missing.join(" and ")} photo${missing.length > 1 ? "s" : ""}` : "Visible to client"}</span>}
          {editable && <button type="button" className="secondary" aria-label={`Edit ${space.name}`} onClick={() => setEditing(space)}>Edit</button>}
        </div>
        <div className="portal-space-pair">{SIDES.map(side => {
          const photo = space[side];
          return <figure key={side}><figcaption>{LABELS[side]}</figcaption>
            {photo
              ? <button type="button" className="portal-space-photo" aria-label={`Enlarge ${space.name}, ${side}`} onClick={() => setViewing(space)}><img src={photoUrl(project._id, photo, true)} alt={`${space.name}, ${side}`} width={photo.width} height={photo.height} loading="lazy" /></button>
              : <div className="portal-space-photo empty">No {side} photo yet</div>}
          </figure>;
        })}</div>
      </li>;
    })}</ul> : <div className="portal-files-empty"><strong>No before and after photos yet</strong><p>{staff ? "Add a space, such as Dining Room or Front Entry, then choose its photos." : "Your SBD team will share photos here when they are ready."}</p></div>}
    {viewing && <Viewer projectId={project._id} space={viewing} onClose={() => setViewing(null)} />}
    {editing && <SpaceEditor project={project} space={editing === "new" ? undefined : editing} onChanged={onChanged} onClose={() => setEditing(null)} />}
  </section>;
}

/** Opens as soon as it is rendered; the parent removes it when it closes. */
function useOpenDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  return dialog;
}

function Viewer({ projectId, space, onClose }: { projectId: string; space: DisplaySpace; onClose: () => void }) {
  const dialog = useOpenDialog();
  return <dialog ref={dialog} className="portal-project-dialog portal-space-viewer" aria-label={`${space.name}, before and after`} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
    <div className="portal-project-dialog-body">
      <div className="portal-space-heading"><h2>{space.name}</h2><button type="button" className="secondary" onClick={() => dialog.current?.close()}>Close</button></div>
      <div className="portal-space-pair">{SIDES.map(side => {
        const photo = space[side];
        return photo && <figure key={side}><figcaption>{LABELS[side]}</figcaption><img src={photoUrl(projectId, photo)} alt={`${space.name}, ${side}`} width={photo.width} height={photo.height} /></figure>;
      })}</div>
    </div>
  </dialog>;
}

/** Browsers can read BMP but the server can't, so it is converted before it is sent. */
async function readyToSend(file: File): Promise<Blob> {
  if (!/\.bmp$/i.test(file.name)) return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("This photo could not be read")), "image/png"));
}

function SpaceEditor({ project, space, onChanged, onClose }: { project: DisplayProject; space?: DisplaySpace; onChanged: () => Promise<void>; onClose: () => void }) {
  const dialog = useOpenDialog();
  const [name, setName] = useState(space?.name || "");
  const [photos, setPhotos] = useState<Record<PhotoSide, DisplayPhoto | undefined>>({ before: space?.before, after: space?.after });
  const [working, setWorking] = useState<Record<PhotoSide, string>>({ before: "", after: "" });
  const [picking, setPicking] = useState<PhotoSide | null>(null);
  const [saving, setSaving] = useState(false), [confirming, setConfirming] = useState(false), [problem, setProblem] = useState("");
  const [dropping, setDropping] = useState<PhotoSide | null>(null);
  const busy = saving || Boolean(working.before || working.after);
  const complete = Boolean(photos.before && photos.after);

  async function add(side: PhotoSide, label: string, get: () => Promise<{ photo: DisplayPhoto }>) {
    setProblem(""); setPicking(null); setWorking(now => ({ ...now, [side]: label }));
    try {
      const { photo } = await get();
      setPhotos(now => ({ ...now, [side]: photo }));
    } catch (error) { setProblem(`${LABELS[side]} photo: ${problemText(error)}`); }
    finally { setWorking(now => ({ ...now, [side]: "" })); }
  }
  const uploadFile = (side: PhotoSide, file: File) => add(side, "Uploading…", async () => {
    if (file.size > 50 * 1024 * 1024) throw new Error("Choose a photo no larger than 50 MB");
    const { upload } = await import("@vercel/blob/client");
    const { pathname } = await upload(`portal-photo-uploads/${crypto.randomUUID()}`, await readyToSend(file), {
      access: "private", handleUploadUrl: "/api/portal/photos/upload", contentType: "application/octet-stream",
    });
    setWorking(now => ({ ...now, [side]: "Converting…" }));
    return send({ action: "upload", projectId: project._id, pathname, name: file.name });
  });
  async function finish(data: Record<string, unknown>) {
    setSaving(true); setProblem("");
    try {
      await send({ ...data, projectId: project._id, spaceId: space?.id, version: space?.version });
      await onChanged();
      dialog.current?.close();
    } catch (error) { setProblem(problemText(error)); setSaving(false); }
  }

  return <dialog ref={dialog} className="portal-project-dialog portal-space-dialog" aria-labelledby="space-editor-title" onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
    <div className="portal-project-dialog-body">
      <h2 id="space-editor-title">{space ? "Edit space" : "Add a space"}</h2>
      <form onSubmit={event => { event.preventDefault(); void finish({ action: "save", name, before: photos.before?.id, after: photos.after?.id }); }}>
        <label>Space name<input value={name} onChange={event => setName(event.target.value)} required maxLength={120} placeholder="Dining Room, Front Entry, Courtyard…" autoFocus={!space} disabled={saving} /></label>
        <div className="portal-space-pair">{SIDES.map(side => {
          const photo = photos[side];
          return <fieldset key={side} disabled={saving || Boolean(working[side])} className={`portal-space-slot ${dropping === side ? "dropping" : ""}`}
            onDragOver={event => { event.preventDefault(); setDropping(side); }} onDragLeave={() => setDropping(null)}
            onDrop={event => { event.preventDefault(); setDropping(null); const file = event.dataTransfer.files[0]; if (file && !saving && !working[side]) void uploadFile(side, file); }}>
            <legend>{LABELS[side]}</legend>
            <div className={`portal-space-photo ${photo ? "" : "empty"}`}>
              {photo && <img src={photoUrl(project._id, photo, true)} alt={`${LABELS[side]} photo`} width={photo.width} height={photo.height} />}
              {working[side] ? <span className="portal-space-working" role="status">{working[side]}</span> : !photo && <span>Drop a photo here, or use a button below</span>}
            </div>
            <div className="portal-space-actions">
              <button type="button" className="secondary" aria-expanded={picking === side} onClick={() => setPicking(picking === side ? null : side)}>SharePoint</button>
              <label className="portal-space-upload">Upload<input type="file" accept="image/*,.heic,.heif" aria-label={`Upload ${side} photo`} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void uploadFile(side, file); }} /></label>
              {photo && <button type="button" className="portal-text-button" aria-label={`Clear ${side} photo`} onClick={() => setPhotos(now => ({ ...now, [side]: undefined }))}>Clear</button>}
            </div>
          </fieldset>;
        })}</div>
        {picking && <SharePointPicker key={picking} projectId={project._id} side={picking} onPick={url => add(picking, "Copying from SharePoint…", () => send({ action: "choose", projectId: project._id, url }))} />}
        {problem && <p className="portal-alert" role="alert">{problem}</p>}
        <p className="portal-space-note">{complete ? "The client will see this space as soon as you save." : "You can save now and add the rest later. The client sees this space once it has both photos."}</p>
        <div className="portal-dialog-footer">
          {space && <button type="button" className="portal-text-button portal-space-remove" disabled={busy} onClick={() => confirming ? void finish({ action: "remove" }) : setConfirming(true)}>{confirming ? "Yes, remove this space" : "Remove space"}</button>}
          <button type="button" className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
          <button disabled={busy}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </div>
  </dialog>;
}

type Listing = { root: string; path: string; more: boolean; folders: { name: string; path: string }[]; photos: { name: string; url: string; thumbnail?: string }[] };
function SharePointPicker({ projectId, side, onPick }: { projectId: string; side: PhotoSide; onPick: (url: string) => void }) {
  const [listing, setListing] = useState<Listing | null>(null), [loading, setLoading] = useState(true), [problem, setProblem] = useState("");
  const [filter, setFilter] = useState("");
  const latest = useRef(0), panel = useRef<HTMLElement>(null);
  const open = useCallback(async (folder?: string) => {
    const request = ++latest.current;
    setLoading(true); setProblem(""); setFilter("");
    try { const next = await send<Listing>({ action: "browse", projectId, side, folder }); if (request === latest.current) setListing(next); }
    catch (error) { if (request === latest.current) setProblem(problemText(error)); }
    finally { if (request === latest.current) setLoading(false); }
  }, [projectId, side]);
  useEffect(() => { void open(); }, [open]);
  // The photos open below the two views, which can be off the bottom of the window.
  useEffect(() => { if (listing) panel.current?.scrollIntoView({ block: "start" }); }, [listing]);
  const below = listing ? listing.path.slice(listing.root.length).split("/").filter(Boolean) : [];
  const shown = listing?.photos.filter(photo => photo.name.toLowerCase().includes(filter.trim().toLowerCase())) || [];
  return <section ref={panel} className="portal-space-picker" aria-label={`Choose the ${side} photo from SharePoint`} aria-busy={loading}>
    <h3>Choose the {side} photo</h3>
    {problem && <p className="portal-alert" role="alert">{problem}</p>}
    {listing && <div role="navigation" aria-label="SharePoint folders">{[listing.root.split("/").pop()!, ...below].map((part, index, all) => {
      const path = [listing.root, ...below.slice(0, index)].join("/");
      return index === all.length - 1 ? <strong key={path}>{part}</strong> : <span key={path}><button type="button" className="portal-text-button" disabled={loading} onClick={() => open(path)}>{part}</button> / </span>;
    })}</div>}
    {loading && <p role="status">Opening SharePoint…</p>}
    {!loading && !problem && listing && <>
      {listing.folders.length > 0 && <ul className="portal-space-folders">{listing.folders.map(folder => <li key={folder.path}><button type="button" className="secondary" onClick={() => open(folder.path)}>{folder.name}</button></li>)}</ul>}
      {listing.photos.length > 12 && <label>Find a photo by name<input type="search" value={filter} onChange={event => setFilter(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} /></label>}
      {shown.length > 0 && <ul className="portal-space-grid">{shown.map(photo => <li key={photo.url}><button type="button" title={photo.name} onClick={() => onPick(photo.url)}>
        <span className="portal-space-thumb">{photo.thumbnail && <img src={photo.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}</span><span>{photo.name}</span>
      </button></li>)}</ul>}
      {!shown.length && <p>{filter ? "No photo names match." : listing.folders.length ? "No photos directly in this folder. Open one of the folders above." : "No photos in this folder."}</p>}
      {listing.more && <p>This folder is very large, so only the first 1,000 items are shown.</p>}
    </>}
  </section>;
}
