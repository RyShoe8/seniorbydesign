import 'server-only';
import { cache } from 'react';

import {
  getHomepageContentCollection,
  getPortfolioCategoriesCollection,
  getPartnersCollection,
  getTeamMembersCollection,
  getServicesCollection,
  getProjectsCollection,
  getPortfolioItemsCollection,
  getBlogPostsCollection,
  getResourcesCollection,
} from '@/lib/db';
import { blogPreviewTokensMatch } from '@/lib/blog-preview';
import { normalizeServiceSlug } from '@/lib/service-slug';
import { normalizeSlug } from '@/lib/slug';
import { runSeoSlugMigration } from '@/lib/seo-slug-migrations';

/** One-time per process: persist lowercase canonical service slugs in MongoDB. */
let serviceSlugMigration: Promise<void> | null = null;

/** One-time per process: rename legacy team/blog slugs in MongoDB. */
let seoSlugMigration: Promise<void> | null = null;

async function runServiceSlugCanonicalMigration() {
  const collection = await getServicesCollection();
  const docs = await collection.find({}, { projection: { slug: 1 } }).toArray();
  for (const d of docs) {
    if (!d.slug || typeof d.slug !== 'string') continue;
    const canon = normalizeServiceSlug(d.slug);
    if (canon && d.slug !== canon) {
      await collection.updateOne(
        { _id: d._id },
        { $set: { slug: canon, updatedAt: new Date() } }
      );
    }
  }
}

function ensureServiceSlugMigration(): Promise<void> {
  if (!serviceSlugMigration) {
    serviceSlugMigration = runServiceSlugCanonicalMigration().catch((err) => {
      console.error('[services] Canonical slug migration failed:', err);
      serviceSlugMigration = null;
      return undefined;
    });
  }
  return serviceSlugMigration;
}

function ensureSeoSlugMigration(): Promise<void> {
  if (!seoSlugMigration) {
    seoSlugMigration = runSeoSlugMigration().catch((err) => {
      console.error('[seo] Slug migration failed:', err);
      seoSlugMigration = null;
      return undefined;
    });
  }
  return seoSlugMigration;
}

function decodeSlugParam(slug: string): string {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

// Homepage
export async function getHomepageContent() {
  const collection = await getHomepageContentCollection();
  const content = await collection.findOne({});
  return content;
}

// Legacy rows without a position use their alphabetical rank. Public reads never
// race a staff reorder by writing defaults back to the database.
function displayOrder<T extends { order: number; name: string }>(rows: T[]) {
  if (rows.every(row => row.order !== undefined)) return rows;
  let rank = 0;
  return rows.map(row => row.order === undefined ? { ...row, order: ++rank } : row)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

// Lists only show the cover. The category page reads the complete gallery.
export async function getPortfolioCategories() {
  const collection = await getPortfolioCategoriesCollection();
  const rows = await collection.find({}, { projection: { images: { $slice: 1 } } })
    .sort({ order: 1, name: 1 }).toArray();
  return displayOrder(rows);
}

export const getPortfolioCategory = cache(async (slug: string) => {
  const collection = await getPortfolioCategoriesCollection();
  return await collection.findOne({ slug });
});

export async function getPortfolioItem(slug: string) {
  const collection = await getPortfolioItemsCollection();
  return await collection.findOne({ slug });
}

// Partners
export async function getPartners() {
  try {
    const collection = await getPartnersCollection();
    const partners = await collection.find({}).sort({ order: 1 }).toArray();
    return partners;
  } catch (error) {
    return [];
  }
}

// Team
export async function getTeamMembers() {
  await ensureSeoSlugMigration();
  const collection = await getTeamMembersCollection();
  
  return displayOrder(await collection.find({}).sort({ order: 1, name: 1 }).toArray());
}

export const getTeamMember = cache(async (slug: string) => {
  await ensureSeoSlugMigration();
  const collection = await getTeamMembersCollection();
  const decoded = decodeSlugParam(slug);
  const normalized = normalizeSlug(decoded);

  const exact = await collection.findOne({ slug: decoded });
  if (exact) return exact;

  if (normalized) {
    const caseInsensitive = await collection.findOne({
      $expr: { $eq: [{ $toLower: '$slug' }, normalized] },
    });
    if (caseInsensitive) return caseInsensitive;
  }

  return null;
});

// Services
export async function getServices() {
  await ensureServiceSlugMigration();
  const collection = await getServicesCollection();
  return await collection.find({}).sort({ title: 1 }).toArray();
}

export const getService = cache(async (slug: string) => {
  await ensureServiceSlugMigration();
  const collection = await getServicesCollection();
  let decoded: string;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    decoded = slug;
  }
  const normalized = normalizeServiceSlug(decoded);

  const exact = await collection.findOne({ slug: decoded });
  if (exact) return exact;

  if (normalized) {
    const caseInsensitive = await collection.findOne({
      $expr: { $eq: [{ $toLower: '$slug' }, normalized] },
    });
    if (caseInsensitive) return caseInsensitive;
  }

  return null;
});

/** Published posts excluding one slug, most recent first (for related links). */
export async function getRelatedBlogPosts(currentSlug: string, limit = 3) {
  await ensureSeoSlugMigration();
  const collection = await getBlogPostsCollection();
  return collection.find({ publishedAt: { $exists: true, $not: { $type: "null" } }, slug: { $exists: true, $nin: ['', currentSlug] } },
    { projection: { slug: 1, title: 1, excerpt: 1, featuredImage: 1 } })
    .sort({ publishedAt: -1 }).limit(limit).toArray();
}

// Projects
export async function getProjects() {
  const collection = await getProjectsCollection();
  return await collection.find({}).toArray();
}

// Blog
export async function getBlogPosts() {
  await ensureSeoSlugMigration();
  const collection = await getBlogPostsCollection();
  return await collection
    .find({ publishedAt: { $exists: true } })
    .sort({ publishedAt: -1 })
    .toArray()
    .then(posts => posts.filter(post => post.publishedAt != null));
}

export const getPublishedBlogPost = cache(async (slug: string) => {
  await ensureSeoSlugMigration();
  const collection = await getBlogPostsCollection();
  const decoded = decodeSlugParam(slug);
  const normalized = normalizeSlug(decoded);

  let post = await collection.findOne({
    slug: decoded,
    publishedAt: { $exists: true },
  });

  if (!post && normalized) {
    post = await collection.findOne({
      $expr: { $eq: [{ $toLower: '$slug' }, normalized] },
      publishedAt: { $exists: true },
    });
  }

  if (!post?.publishedAt) {
    return null;
  }
  return post;
});

export async function getBlogPostForPreview(slug: string, token: string) {
  const collection = await getBlogPostsCollection();
  const post = await collection.findOne({ slug });
  if (!post || !blogPreviewTokensMatch(post.previewToken, token)) {
    return null;
  }
  return post;
}

// Resources
export async function getResources() {
  const collection = await getResourcesCollection();
  return await collection.find({}).sort({ name: 1 }).toArray();
}




