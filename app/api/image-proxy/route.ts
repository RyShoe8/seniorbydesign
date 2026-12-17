import { get } from "@vercel/blob";
import { mediaPath } from "@/lib/public-media";

export async function GET(request: Request) {
  const media = mediaPath(new URL(request.url).searchParams.get("url") || "");
  if (!media) return new Response(null, { status: 400 });
  try {
    const result = await get(media.path, { access: "public", token: process.env.BLOB_READ_WRITE_TOKEN });
    if (!result || result.statusCode !== 200 || result.blob.contentType !== media.type)
      return new Response(null, { status: 404 });
    return new Response(result.stream, { headers: {
      "Content-Type": media.type, "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "public, max-age=86400",
    } });
  } catch { return new Response(null, { status: 502 }); }
}
