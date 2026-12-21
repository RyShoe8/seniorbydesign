import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { isUploadPath, uploadToken } from "@/lib/portal/file-store";
import { MAX_PHOTO_BYTES } from "@/lib/portal/photo-files";
import { PortalError } from "@/lib/portal/policy";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
export const dynamic = "force-dynamic";

/** Lets a signed-in staff member's browser send one photo straight to private storage, past the 4 MB request limit. */
export async function POST(request: Request) {
  try {
    await requirePortalActor(true);
    const data = await body(request, 10000);
    if (data.type !== "blob.generate-client-token") throw new PortalError("Unknown upload request");
    return json(await handleUpload({
      request, body: data as unknown as HandleUploadBody, token: uploadToken(),
      onBeforeGenerateToken: async (pathname) => {
        if (!isUploadPath(pathname)) throw new PortalError("Unknown upload address");
        return { allowedContentTypes: ["application/octet-stream"], maximumSizeInBytes: MAX_PHOTO_BYTES, addRandomSuffix: false };
      },
    }));
  } catch (error) { return failure(error); }
}
