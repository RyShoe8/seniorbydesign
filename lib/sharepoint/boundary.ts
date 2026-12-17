import { PortalError } from "../portal/policy";
import { SOURCE_ROOT, sourcePath } from "./files";
import { matchFolder, type FolderEntry } from "./match";

export function projectRoot(folder: string, name: string, company: string) {
  const path = sourcePath(folder).replace(/\/+$/, "");
  const parts = path.slice(SOURCE_ROOT.length + 1).split("/");
  if (!company || !parts[0] || parts.length > 2 || parts.some(part => !part.trim()))
    throw new PortalError("Choose the individual project folder in Comm - Remodels.");
  const top = SOURCE_ROOT + "/" + parts[0];
  const index: FolderEntry[] = [{ name: parts[0], path: top, parent: null }];
  if (parts.length === 2) index.push({ name: parts[1], path, parent: top });
  const match = matchFolder(name, company, index);
  if (!("path" in match) || match.path !== path)
    throw new PortalError("The folder must match this project and its owner. Check the project folder link.");
  return path;
}
export function requireInside(root: string, url: string, isFolder = false) {
  const path = sourcePath(url).replace(/\/+$/, "");
  if (!(isFolder && path === root) && !path.startsWith(root + "/"))
    throw new PortalError("Choose a file or folder inside this project’s linked SharePoint folder.", 403);
}
export function overlaps(root: string, other: string) {
  const a = root.toLowerCase(), b = sourcePath(other).replace(/\/+$/, "").toLowerCase();
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}
