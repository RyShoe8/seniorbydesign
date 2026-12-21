import { createHash, randomUUID } from "crypto";
import decodeHeic from "heic-decode";
import sharp from "sharp";
import { PortalError } from "./policy";
import { storeFile } from "./file-store";
import type { PortalPhoto } from "./types";

export const MAX_PHOTO_BYTES = 50 * 1024 * 1024;
const MAX_PIXELS = 120_000_000;
const FULL = 2400, THUMB = 720;

/** iPhone photos (HEIC). AVIF uses the same container but the normal decoder reads it. */
function isHeic(bytes: Buffer) {
  if (bytes.toString("latin1", 4, 8) !== "ftyp") return false;
  const brands = bytes.toString("latin1", 8, Math.min(bytes.readUInt32BE(0), 256));
  return /hei[cxms]|hev[cxms]|mif1|msf1/.test(brands) && !/avi[fs]/.test(brands);
}

/** Turns any supported photo into two compressed WebP copies, the right way up and without location or camera details. */
export async function convertPhoto(bytes: Buffer) {
  try {
    let image;
    if (isHeic(bytes)) {
      const { width, height, data } = await decodeHeic({ buffer: bytes });
      image = sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 }, limitInputPixels: MAX_PIXELS });
    } else {
      const { format } = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
      if (!format || !["jpeg", "png", "webp", "gif", "tiff", "avif", "heif"].includes(format)) throw new Error("Unsupported format");
      image = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" }).autoOrient();
    }
    const { data: full, info } = await image.flatten({ background: "#ffffff" })
      .resize({ width: FULL, height: FULL, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    const thumb = await sharp(full).resize({ width: THUMB, height: THUMB, fit: "inside", withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
    return { full, thumb, width: info.width, height: info.height };
  } catch {
    throw new PortalError("This photo could not be read. Use a JPG, PNG, HEIC, WebP, TIFF, GIF or AVIF photo; for a camera RAW file, export it as a JPG first.", 415);
  }
}

export async function storePhoto(bytes: Buffer, name: string, source: PortalPhoto["source"]): Promise<PortalPhoto> {
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw new PortalError("Choose a photo no larger than 50 MB", 413);
  const { full, thumb, width, height } = await convertPhoto(bytes);
  const save = (data: Buffer) => storeFile(data, createHash("sha256").update(data).digest("hex"), "webp", "image/webp");
  const [storageId, thumbId] = await Promise.all([save(full), save(thumb)]);
  return { id: randomUUID(), storageId, thumbId, width, height, name: name.slice(0, 300), source, addedAt: new Date().toISOString() };
}
