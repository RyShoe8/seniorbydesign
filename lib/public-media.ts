const types: Record<string, string> = { jpeg: "image/jpeg", jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif" };
export function imageType(name: string, bytes?: Buffer) {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  const type = Object.hasOwn(types, ext) ? types[ext] : undefined;
  if (!bytes || !type) return type;
  const head = bytes.toString("ascii", 0, 12);
  const detected = bytes.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg"
    : bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png"
    : /^GIF8[79]a/.test(head) ? "image/gif" : /^RIFF[\s\S]{4}WEBP/.test(head) ? "image/webp"
    : /^....ftypavi[fs]/s.test(head) ? "image/avif" : undefined;
  return detected === type ? type : undefined;
}
export function mediaPath(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
      url.hostname !== (process.env.PUBLIC_MEDIA_HOST || "ojowr6s1wfyjdusl.public.blob.vercel-storage.com")) return;
    const path = decodeURIComponent(url.pathname).slice(1);
    if (!path.startsWith("images/") || /[\\%\x00-\x1f]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) return;
    const type = imageType(path);
    if (type) return { path, type };
  } catch { return; }
}
