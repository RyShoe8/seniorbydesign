// Before and after photos, grouped by space. A space is any area of the project, not necessarily a room.
import { PortalError, text } from "./policy";
import type { PhotoSpace, PortalPhoto } from "./types";

export const photoSides = ["before", "after"] as const;
export type PhotoSide = typeof photoSides[number];
export type DisplayPhoto = Pick<PortalPhoto, "id" | "width" | "height"> & { name?: string };
export type DisplaySpace = Pick<PhotoSpace, "id" | "name" | "version"> & { before?: DisplayPhoto; after?: DisplayPhoto };
const MAX_SPACES = 200;

/** Clients only see a space once both views are there. */
export const isComplete = (space: { before?: unknown; after?: unknown }) => Boolean(space.before && space.after);

/** Where a photo is stored never leaves the server; photos open through /api/portal/photos. */
export function displayPhoto(photo: PortalPhoto, staff: boolean): DisplayPhoto {
  return { id: photo.id, width: photo.width, height: photo.height, ...(staff ? { name: photo.name } : {}) };
}
export function visibleSpaces(spaces: PhotoSpace[] | undefined, staff: boolean): DisplaySpace[] {
  return (spaces || []).filter((space) => staff || isComplete(space)).map((space) => ({
    id: space.id, name: space.name, version: space.version,
    ...(space.before ? { before: displayPhoto(space.before, staff) } : {}),
    ...(space.after ? { after: displayPhoto(space.after, staff) } : {}),
  }));
}
/** A photo this viewer may open. */
export function visiblePhoto(spaces: PhotoSpace[] | undefined, id: string, staff: boolean) {
  return (spaces || []).filter((space) => staff || isComplete(space))
    .flatMap((space) => [space.before, space.after]).find((photo) => photo?.id === id);
}

function currentSpace(spaces: PhotoSpace[], id: string, version: unknown) {
  const space = spaces.find((item) => item.id === id);
  if (!space) throw new PortalError("This space was removed. Close this window to see the latest.", 404);
  if (space.version !== version) throw new PortalError("Someone just changed this space. Close this window and open it again.", 409);
  return space;
}

/** Adds a space, or replaces the name and photos of an existing one. */
export function saveSpace(
  spaces: PhotoSpace[],
  input: { id?: string; version?: unknown; name: unknown; before?: PortalPhoto; after?: PortalPhoto },
  created: { id: string; at: string },
) {
  const prior = input.id ? currentSpace(spaces, input.id, input.version) : undefined;
  const name = text(input.name, "Space name", 120);
  if (spaces.some((space) => space !== prior && space.name.toLowerCase() === name.toLowerCase()))
    throw new PortalError(`This project already has a space called ${name}. Edit that one, or use a different name.`);
  if (!prior && spaces.length >= MAX_SPACES) throw new PortalError(`A project can have up to ${MAX_SPACES} spaces`);
  // Photos are stored by their contents, so this catches the same picture even under two file names.
  if (input.before && input.after && input.before.storageId === input.after.storageId)
    throw new PortalError("The before and after photos are the same picture. Choose a different one for one of them.");
  const space: PhotoSpace = {
    id: prior?.id || created.id, name,
    ...(input.before ? { before: input.before } : {}),
    ...(input.after ? { after: input.after } : {}),
    version: (prior?.version || 0) + 1, updatedAt: created.at,
  };
  return { space, spaces: prior ? spaces.map((item) => (item === prior ? space : item)) : [...spaces, space] };
}
export function removeSpace(spaces: PhotoSpace[], id: string, version: unknown) {
  const space = currentSpace(spaces, id, version);
  return { space, spaces: spaces.filter((item) => item !== space) };
}
