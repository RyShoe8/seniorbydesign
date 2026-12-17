import { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import NewsletterCTA from '@/components/v2/NewsletterCTA';
import RelatedServices from '@/components/v2/RelatedServices';
import SeeOurWork from '@/components/v2/SeeOurWork';
import { getService } from '../../actions';
import SeoImage from '@/components/v2/SeoImage';
import { serviceHeroAlt, STATIC_IMAGES } from '@/lib/image-seo';
import PageSchema from '@/components/v2/PageSchema';
import { generateSEOMetadata, ServiceSchema, BreadcrumbSchema } from '@/components/v2/SEO';
import { normalizeServiceSlug } from '@/lib/service-slug';
import { metaDescriptionForServiceBody, serviceBodyPlainTextForSchema } from '@/lib/blog-seo';
import { servicePageTitle, servicePageH1, servicePageIntro } from '@/lib/services-seo';
import { serviceGeoLead } from '@/lib/geo-entity';
import {
  portfolioLinksForService,
  relatedServiceLinksForService,
} from '@/lib/internal-links';
import styles from './page.module.css';

type Props = {
  params: Promise<{ slug: string }>;
};

function canonicalPathSlug(serviceSlug: string) {
  return normalizeServiceSlug(serviceSlug);
}

export async function generateMetadata({ params: routeParams }: Props): Promise<Metadata> {
  const params = await routeParams;
  const decodedSlug = decodeURIComponent(params.slug);
  const service = await getService(decodedSlug);

  if (!service) {
    return {
      title: 'Service Not Found',
    };
  }

  const pathSlug = canonicalPathSlug(service.slug);

  return generateSEOMetadata({
    title: servicePageTitle(service.title, pathSlug),
    description: metaDescriptionForServiceBody(service.body),
    url: `/services/${pathSlug}`,
    image: service.heroImage,
    type: 'website',
    keywords: [
      'interior design services',
      service.title.toLowerCase(),
      'senior living design',
      'commercial interior design',
    ],
  });
}

export const revalidate = 0;

export default async function ServicePage({ params: routeParams }: Props) {
  const params = await routeParams;
  const decodedSlug = decodeURIComponent(params.slug);
  const service = await getService(decodedSlug);

  if (!service) {
    notFound();
  }

  const pathSlug = canonicalPathSlug(service.slug);
  if (decodedSlug !== pathSlug) {
    redirect(`/v2/services/${encodeURIComponent(pathSlug)}`);
  }

  const schemaDescription = serviceBodyPlainTextForSchema(service.body, 800);
  const pageH1 = servicePageH1(service.title, pathSlug);
  const intro = servicePageIntro(pathSlug);
  const geoLead = serviceGeoLead(pathSlug);

  return (
    <>
      <PageSchema
        schemas={[
          ServiceSchema({
            name: pageH1,
            description: schemaDescription,
            url: `/services/${pathSlug}`,
            image: service.heroImage,
          }),
          BreadcrumbSchema([
            { name: 'Home', url: '/' },
            { name: 'Services', url: '/services' },
            { name: pageH1, url: `/services/${pathSlug}` },
          ]),
        ]}
      />
      <section className={`${styles.serviceHero} sbd-page-hero`}>
        <div className={styles.serviceHeroImage}>
          {/* A service without its own photo still opens on an interior, not a blank banner. */}
          <SeoImage
            src={service.heroImage || STATIC_IMAGES.servicesHero}
            alt={serviceHeroAlt(pageH1)}
            fill
            className={styles.heroImage}
            priority
          />
          <h1>{pageH1}</h1>
        </div>
      </section>

      <section className="service-content section-padding reveal-on-scroll">
        <div className="container">
          <div className={styles.serviceBody}>
            <p id="service-entity-lead" className={styles.serviceGeoLead}>
              {geoLead}
            </p>
            {intro ? <p className={styles.serviceIntro}>{intro}</p> : null}
            {service.body.split('\n\n').map((paragraph, i) => (
              <p key={i}>{paragraph}</p>
            ))}
          </div>

          {service.images && service.images.length > 0 && (
            <div className={styles.serviceGallery}>
              {service.images.map((image, i) => (
                <div key={i} className={styles.galleryItem}>
                  <SeoImage
                    src={image}
                    alt={serviceHeroAlt(`${pageH1} gallery image ${i + 1}`)}
                    width={800}
                    height={600}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <SeeOurWork links={portfolioLinksForService(pathSlug)} />
      <RelatedServices links={relatedServiceLinksForService(pathSlug)} heading="Related Services" />

      <NewsletterCTA />
    </>
  );
}
