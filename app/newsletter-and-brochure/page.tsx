'use client';

import { useState, useEffect, useCallback } from 'react';
import SeoImage from '@/components/v2/SeoImage';
import { getRecaptchaToken } from '@/lib/recaptcha-client';
import { heroAlt, STATIC_IMAGES } from '@/lib/image-seo';
import styles from './page.module.css';

interface BrochureSettings {
  allowMailRequests: boolean;
}

export default function NewsletterAndBrochure() {
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    address: '',
    city: '',
    state: '',
    zip: '',
    website: '',
    newsletter: false,
    brochureType: 'digital' as 'digital' | 'physical',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [requestSubmitted, setRequestSubmitted] = useState(false);
  const [brochureSettings, setBrochureSettings] = useState<BrochureSettings>({
    allowMailRequests: true,
  });
  const [isLoadingSettings, setIsLoadingSettings] = useState(true);

  const fetchBrochureSettings = useCallback(async () => {
    try {
      const response = await fetch('/api/brochure-settings');
      if (response.ok) {
        const data = await response.json();
        setBrochureSettings(data);
        // If mail requests are disabled, ensure brochureType is set to digital
        setFormData(prev => {
          if (!data.allowMailRequests && prev.brochureType === 'physical') {
            return { ...prev, brochureType: 'digital' };
          }
          return prev;
        });
      }
    } catch (error) {
      console.error('Error fetching brochure settings:', error);
    } finally {
      setIsLoadingSettings(false);
    }
  }, []);

  useEffect(() => {
    fetchBrochureSettings();
  }, [fetchBrochureSettings]);

  const formatWebsite = (url: string): string => {
    if (!url) return '';
    // Remove whitespace
    url = url.trim();
    if (!url) return '';

    // Remove www. if present
    url = url.replace(/^www\./i, '');

    // Remove http:// or https:// if present
    url = url.replace(/^https?:\/\//i, '');

    // Add https:// if not empty
    if (url) {
      url = `https://${url}`;
    }

    return url;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitStatus('idle');

    try {
      let recaptchaToken: string;
      try {
        recaptchaToken = await getRecaptchaToken('newsletter');
      } catch {
        setSubmitStatus('error');
        return;
      }

      // Format website URL before submitting
      const formattedData = {
        ...formData,
        website: formData.website ? formatWebsite(formData.website) : '',
        recaptchaToken,
      };

      const response = await fetch('/api/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formattedData),
      });

      if (response.ok) {
        setSubmitStatus('success');
        setRequestSubmitted(true);
        setFormData({
          firstName: '',
          lastName: '',
          email: '',
          address: '',
          city: '',
          state: '',
          zip: '',
          website: '',
          newsletter: false,
          brochureType: 'digital',
        });
      } else {
        setSubmitStatus('error');
      }
    } catch (error) {
      setSubmitStatus('error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value;
    setFormData({
      ...formData,
      [e.target.name]: value,
    });
  };

  const handleWebsiteBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    if (e.target.value) {
      const formatted = formatWebsite(e.target.value);
      setFormData({
        ...formData,
        website: formatted,
      });
    }
  };

  return (
    <>
      <section className={`${styles.newsletterHero} sbd-page-hero`}>
        <div className={styles.newsletterHeroImage}>
          <SeoImage
            src={STATIC_IMAGES.newsletterHero}
            alt={heroAlt('newsletter')}
            fill
            className={styles.heroImage}
            priority
          />
          <h1>Newsletter & Brochure</h1>
        </div>
      </section>

      <section className="newsletter-content section-padding reveal-on-scroll">
        <div className="container">
          <div className={styles.newsletterFormWrapper}>
            <div className={styles.brochureIntro}>
              <span className={styles.eyebrow}>The SBD brochure</span>
              <h2>Download Our Brochure</h2>
              <p>
                {brochureSettings.allowMailRequests
                  ? 'Get instant access to our digital brochure, or opt to receive a physical copy by mail. You can also join our family and receive our monthly newsletter.'
                  : 'Get instant access to our digital brochure. You can also join our family and receive our monthly newsletter.'}
              </p>
              <ul className={styles.editions}>
                <li>
                  <span>Digital edition</span>
                  Sent to you right away.
                </li>
                {brochureSettings.allowMailRequests && (
                  <li>
                    <span>Printed edition</span>
                    A physical copy, mailed to your address.
                  </li>
                )}
                <li>
                  <span>Monthly newsletter</span>
                  Optional. Tick the box to join.
                </li>
              </ul>
            </div>

            <div className={styles.brochureForm}>
            {isLoadingSettings ? (
              <p>Loading...</p>
            ) : (
              <form onSubmit={handleSubmit} className="newsletter-form">
                <div className={styles.formRow}>
                  <div className={styles.formGroup}>
                    <label htmlFor="firstName">First Name *</label>
                    <input
                      type="text"
                      id="firstName"
                      name="firstName" autoComplete="given-name"
                      required
                      value={formData.firstName}
                      onChange={handleChange}
                    />
                  </div>
                  <div className={styles.formGroup}>
                    <label htmlFor="lastName">Last Name *</label>
                    <input
                      type="text"
                      id="lastName"
                      name="lastName" autoComplete="family-name"
                      required
                      value={formData.lastName}
                      onChange={handleChange}
                    />
                  </div>
                </div>

                <div className={styles.formGroup}>
                  <label htmlFor="email">Email *</label>
                  <input
                    type="email"
                    id="email"
                    name="email" autoComplete="email"
                    required
                    value={formData.email}
                    onChange={handleChange}
                  />
                </div>

                <div className={styles.formGroup}>
                  <label htmlFor="website">Your Website</label>
                  <input
                    type="text"
                    id="website"
                    name="website" autoComplete="url"
                    value={formData.website}
                    onChange={handleChange}
                    onBlur={handleWebsiteBlur}
                    placeholder="example.com"
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      name="newsletter"
                      checked={formData.newsletter}
                      onChange={handleChange}
                    />
                    Subscribe to monthly newsletter
                  </label>
                </div>

                {brochureSettings.allowMailRequests ? (
                  <div className={styles.formGroup}>
                    <label htmlFor="brochureType">Brochure Type *</label>
                    <select
                      id="brochureType"
                      name="brochureType"
                      required
                      value={formData.brochureType}
                      onChange={handleChange}
                    >
                      <option value="digital">Digital Download</option>
                      <option value="physical">Physical Copy (Mailed)</option>
                    </select>
                  </div>
                ) : (
                  <input type="hidden" name="brochureType" value="digital" />
                )}

                {formData.brochureType === 'physical' && (
                  <>
                    <div className={styles.formGroup}>
                      <label htmlFor="address">Address *</label>
                      <input
                        type="text"
                        id="address"
                        name="address" autoComplete="street-address"
                        required={formData.brochureType === 'physical'}
                        value={formData.address}
                        onChange={handleChange}
                      />
                    </div>

                    <div className={styles.formRow}>
                      <div className={styles.formGroup}>
                        <label htmlFor="city">City *</label>
                        <input
                          type="text"
                          id="city"
                          name="city" autoComplete="address-level2"
                          required={formData.brochureType === 'physical'}
                          value={formData.city}
                          onChange={handleChange}
                        />
                      </div>
                      <div className={styles.formGroup}>
                        <label htmlFor="state">State *</label>
                        <input
                          type="text"
                          id="state"
                          name="state" autoComplete="address-level1"
                          required={formData.brochureType === 'physical'}
                          value={formData.state}
                          onChange={handleChange}
                        />
                      </div>
                      <div className={styles.formGroup}>
                        <label htmlFor="zip">ZIP Code *</label>
                        <input
                          type="text"
                          id="zip"
                          name="zip" autoComplete="postal-code"
                          required
                          value={formData.zip}
                          onChange={handleChange}
                        />
                      </div>
                    </div>
                  </>
                )}

                {submitStatus === 'success' && (
                  <div className={`${styles.formMessage} ${styles.success}`} role="status">
                    Thank you! {formData.brochureType === 'digital' ? 'Your download link has been sent to your email.' : 'Your brochure will be mailed to you shortly.'}
                  </div>
                )}

                {submitStatus === 'error' && (
                  <div className={`${styles.formMessage} ${styles.error}`} role="alert">
                    There was an error processing your request. Please try again.
                  </div>
                )}

                <button type="submit" className={`btn ${styles.send}`} disabled={isSubmitting}>
                  {isSubmitting ? 'Sending…' : 'Request the brochure'}
                  {!isSubmitting && <span aria-hidden="true">→</span>}
                </button>
              </form>
            )}

            {/* PDF access after lead capture — website path only; interactive /experience is admin-email only */}
            {requestSubmitted && (
              <section className={`${styles.downloadSection} section-padding`}>
                <div className="container">
                  <h2 className={styles.centeredHeading}>Your Brochure is Ready</h2>
                  <div className={styles.downloadOptions}>
                    <a
                      href="/files/SBD Interactive Brochure.pdf"
                      download="SBD Interactive Brochure.pdf"
                      className={`btn ${styles.downloadBtn}`}
                    >
                      Download Brochure
                    </a>
                  </div>
                </div>
              </section>
            )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
