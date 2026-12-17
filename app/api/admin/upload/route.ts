import { imageType } from "@/lib/public-media";
import { NextResponse } from 'next/server';
import { getStaffSession } from '@/lib/portal/server';
import { getMediaCollection } from '@/lib/db';
import {
  altFromUploadFields,
  buildSeoImageFilename,
  defaultSpaceTypeForFolder,
} from '@/lib/image-seo';
import crypto from 'crypto';

let putBlob: ((path: string, body: Buffer, options: { access: string; contentType: string }) => Promise<{ url: string }>) | null = null;
try {
  const blobModule = require('@vercel/blob');
  putBlob = blobModule.put;
} catch {
  // @vercel/blob not installed
}

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const session = await getStaffSession();

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!putBlob) {
    return NextResponse.json(
      {
        error: 'Vercel Blob Storage is not configured. Please install @vercel/blob package.',
        code: 'BLOB_NOT_CONFIGURED',
        instructions: 'Run: npm install @vercel/blob',
      },
      { status: 500 }
    );
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      {
        error:
          'BLOB_READ_WRITE_TOKEN environment variable is not set. Please configure Vercel Blob Storage in your Vercel dashboard.',
        code: 'BLOB_TOKEN_MISSING',
        instructions:
          '1. Go to Vercel dashboard → Storage → Create Blob store\n2. Add BLOB_READ_WRITE_TOKEN to environment variables',
      },
      { status: 500 }
    );
  }

  try {
    if (Number(request.headers.get("content-length")) > 4_500_000)
      return NextResponse.json({ error: "Image too large" }, { status: 413 });
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const folder = (formData.get('folder') as string) || 'services';
    const spaceTypeField = formData.get('spaceType') as string | null;
    const projectSlug = (formData.get('projectSlug') as string) || undefined;
    const altDescription = (formData.get('altDescription') as string) || undefined;
    const altTextField = (formData.get('altText') as string) || undefined;

    if (typeof folder !== "string" || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(folder) || folder.length > 100)
      return NextResponse.json({ error: "Invalid image folder" }, { status: 400 });
    if (!file || typeof file === "string" || !file.size || file.size > 4 * 1024 * 1024) {
      return NextResponse.json({ error: 'Choose an image up to 4 MB' }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const type = imageType(file.name, buffer);
    if (!type || type !== file.type) return NextResponse.json({ error: "Choose a valid JPEG, PNG, GIF, AVIF or WebP image." }, { status: 400 });
    const ext = file.name.includes('.') ? file.name.split('.').pop()! : 'jpg';
    const spaceType = defaultSpaceTypeForFolder(folder, spaceTypeField ?? undefined);
    const uniqueToken = crypto.randomBytes(2).toString('hex');
    const filename = buildSeoImageFilename({
      spaceType,
      projectSlug,
      ext,
      uniqueToken,
    });

    const blobPath = `images/${folder}/${filename}`;
    const blob = await putBlob(blobPath, buffer, {
      access: 'public',
      contentType: type,
    });

    const publicUrl = blob.url;
    const altText =
      (altTextField ?? '').trim() ||
      altFromUploadFields(altDescription, spaceType, projectSlug);

    try {
      const mediaCollection = await getMediaCollection();
      const displayName = filename.replace(/\.[^/.]+$/, '');
      await mediaCollection.insertOne({
        filePath: publicUrl,
        displayName,
        altText,
        folder: `images/${folder}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    } catch {
      // Don't fail the upload if media collection update fails
    }

    return NextResponse.json({ url: publicUrl, altText, filename });
  } catch { return NextResponse.json({ error: "Image upload failed" }, { status: 500 }); }
}
