import { getDesignGuideContentCollection, getPortfolioCategoriesCollection, getHomepageContentCollection } from '@/lib/db';
import StoryExperience from './StoryExperience';

export const revalidate = 0;

export default async function ExperiencePage() {
  // Draft preview can switch data sources without saving. Load all three in parallel.
  const [content, categories, homepage] = await Promise.all([
    getDesignGuideContentCollection().then(col => col.findOne({})),
    getPortfolioCategoriesCollection().then(col => col.find({}, {
      projection: { name: 1, images: { $slice: 14 } },
    }).sort({ order: 1 }).toArray()),
    getHomepageContentCollection().then(col => col.findOne({}, { projection: { testimonials: 1 } })),
  ]);
  const portfolioImages = categories.flatMap(cat =>
    (cat.images || []).map(img => ({
      src: img.url,
      alt: img.altText || img.displayName || cat.name,
      category: cat.name,
      caption: img.displayName || undefined,
    }))
  );
  const existingTestimonials = (homepage?.testimonials || []).map(t => ({
    quote: t.review,
    name: t.name,
    title: [t.position, t.company].filter(Boolean).join(', ') || undefined,
  }));

  // Serialize for client (strip ObjectId, Date)
  const serialized = content
    ? JSON.parse(JSON.stringify(content))
    : null;

  return (
    <StoryExperience
      content={serialized}
      portfolioImages={portfolioImages}
      existingTestimonials={existingTestimonials}
    />
  );
}
