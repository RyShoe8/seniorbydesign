import { ObjectId } from 'mongodb';
import type { SignatureBrand, SignatureTemplate } from '@seniorbydesign/signature-engine';

export interface User {
  _id?: ObjectId;
  email: string;
  password: string;
  role: 'admin' | 'user' | 'team' | 'external';
  portalAccess?: boolean;
  fullName?: string;
  position?: string;
  assignment?: import("./staff-teams").Assignment;
  phone?: string;
  /** Project emails this person turned off. Anything not listed is sent. See lib/portal/email-choices.ts. */
  emailsOff?: string[];
  disabled?: boolean;
  adminGranted?: boolean;
  emailVerifiedAt?: Date;
  sessionVersion?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Service {
  _id?: ObjectId;
  slug: string;
  title: string;
  heroImage?: string;
  body: string;
  images: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PortfolioImage {
  url: string;
  displayName: string;
  altText: string;
}

export interface PortfolioCategory {
  _id?: ObjectId;
  slug: string;
  name: string;
  images: PortfolioImage[];
  order: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PortfolioItem {
  _id?: ObjectId;
  slug: string;
  category: string;
  title: string;
  images: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface Project {
  _id?: ObjectId;
  name: string;
  zipCode: string;
  latitude?: number;
  longitude?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeamMember {
  _id?: ObjectId;
  slug: string;
  name: string;
  title: string;
  bio: string;
  profileImage?: string;
  linkedin?: string;
  facebook?: string;
  instagram?: string;
  order: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BlogPost {
  _id?: ObjectId;
  slug: string;
  title: string;
  excerpt: string;
  body: string;
  featuredImage?: string;
  author: string;
  publishedAt?: Date;
  previewToken?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Resource {
  _id?: ObjectId;
  name: string;
  link: string;
  note?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Partner {
  _id?: ObjectId;
  name: string;
  logo: string;
  displayName?: string;
  altText?: string;
  url?: string;
  category?: 'Owner and Operators' | 'Architects' | 'Construction Partners';
  order: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface HomepageContent {
  _id?: ObjectId;
  heroHeadline: string;
  heroSubheadline: string;
  heroVideo?: string;
  testimonials: {
    review: string;
    name: string;
    position: string;
    company: string;
  }[];
  partners: string[];
  updatedAt: Date;
}

export interface Media {
  _id?: ObjectId;
  filePath: string;
  displayName: string;
  altText: string;
  folder?: string;
  fileSize?: number;
  width?: number;
  height?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BrochureSettings {
  _id?: ObjectId;
  allowMailRequests: boolean;
  updatedAt: Date;
}

export interface BrochureRequest {
  _id?: ObjectId;
  brochureType: 'digital' | 'physical';
  createdAt: Date;
}

/** Single org-wide row for the email signature builder (brand + template). */
export interface SignatureOrgSettings {
  _id?: ObjectId;
  /** Discriminator so only one document is canonical (see app/api/admin/signature). */
  scope?: 'organization';
  brand: SignatureBrand;
  template: SignatureTemplate;
  updatedAt: Date;
}

export type { DesignGuideContent } from './design-guide-models';




