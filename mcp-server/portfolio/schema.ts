import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { PortfolioData } from "../../src/data/portfolio-types.js";

export const FALLBACK_ICONS = [
  "Award",
  "Briefcase",
  "Building2",
  "Calendar",
  "Camera",
  "CheckCircle2",
  "Clock",
  "Cloud",
  "Code2",
  "Cpu",
  "Database",
  "Download",
  "ExternalLink",
  "Facebook",
  "Figma",
  "FileText",
  "GitBranch",
  "Github",
  "Globe",
  "GraduationCap",
  "Heart",
  "Instagram",
  "Layers",
  "Layout",
  "Link",
  "Linkedin",
  "Lock",
  "Mail",
  "MapPin",
  "MessageCircle",
  "Palette",
  "Phone",
  "Rocket",
  "Send",
  "Server",
  "Shield",
  "Sparkles",
  "Star",
  "Terminal",
  "Twitter",
  "User",
  "Users",
  "Wrench",
  "Youtube",
  "Zap",
] as const;

export function loadAvailableIcons(iconsFilePath: string): string[] {
  try {
    const source = fs.readFileSync(iconsFilePath, "utf8");
    const match = source.match(/export const iconMap\s*:[^=]*=\s*\{([\s\S]*?)\};/);
    if (!match) return [...FALLBACK_ICONS];

    const names = new Set<string>();
    for (const rawLine of match[1].split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("//")) continue;
      const keyMatch = line.match(/^([A-Za-z0-9_]+)\s*(?::|,)/);
      if (keyMatch) names.add(keyMatch[1]);
    }
    return names.size > 0 ? Array.from(names).sort((a, b) => a.localeCompare(b)) : [...FALLBACK_ICONS];
  } catch {
    return [...FALLBACK_ICONS];
  }
}

export function isSafeHref(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("#") || trimmed.startsWith("/")) return true;
  return /^(https?:\/\/|mailto:|tel:)/i.test(trimmed);
}

export const safeHrefSchema = z
  .string()
  .refine(isSafeHref, "URL must be empty or start with https://, http://, mailto:, tel:, /, or #");

export const sectionHeadingSchema = z.object({
  title: z.string().trim().min(1),
  subtitle: z.string(),
});

export const siteInfoSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  cvPath: safeHrefSchema,
  siteTitle: z.string(),
  metaDescription: z.string(),
});

export const heroInfoSchema = z.object({
  badge: z.string(),
  showBadge: z.boolean(),
  name: z.string().trim().min(1),
  description: z.string(),
  techTags: z.array(z.string().trim().min(1)),
  showTechTags: z.boolean(),
  ctaText: z.string(),
  ctaHref: safeHrefSchema,
  secondaryCtaText: z.string(),
  secondaryCtaHref: safeHrefSchema,
  showSecondaryCta: z.boolean(),
  showSocials: z.boolean(),
});

export const aboutDetailSchema = z.object({
  icon: z.string().trim().min(1),
  label: z.string().trim().min(1),
  value: z.string(),
});

export const aboutInfoSchema = z.object({
  cardTitle: z.string(),
  educationTitle: z.string(),
  paragraphs: z.array(z.string().trim().min(1)),
  details: z.array(aboutDetailSchema),
});

export const educationItemSchema = z.object({
  degree: z.string().trim().min(1),
  institution: z.string(),
  period: z.string(),
});

export const experienceItemSchema = z.object({
  title: z.string().trim().min(1),
  company: z.string(),
  period: z.string(),
  responsibilities: z.array(z.string().trim().min(1)),
});

export const projectItemSchema = z.object({
  title: z.string().trim().min(1),
  category: z.string(),
  description: z.string(),
  features: z.array(z.string().trim().min(1)),
  technologies: z.array(z.string().trim().min(1)),
  github: safeHrefSchema,
  githubFrontend: safeHrefSchema,
  githubBackend: safeHrefSchema,
});

export const skillCategoryItemSchema = z.object({
  title: z.string().trim().min(1),
  icon: z.string().trim().min(1),
  skills: z.array(z.string().trim().min(1)),
});

export const linkItemSchema = z.object({
  icon: z.string().trim().min(1),
  label: z.string().trim().min(1),
  href: safeHrefSchema,
});

export const contactItemSchema = z.object({
  icon: z.string().trim().min(1),
  label: z.string().trim().min(1),
  value: z.string(),
  href: safeHrefSchema,
});

export const portfolioDataSchema: z.ZodType<PortfolioData> = z.object({
  site: siteInfoSchema,
  hero: heroInfoSchema,
  sections: z.object({
    about: sectionHeadingSchema,
    experience: sectionHeadingSchema,
    projects: sectionHeadingSchema,
    skills: sectionHeadingSchema,
    contact: sectionHeadingSchema.extend({ intro: z.string() }),
  }),
  about: aboutInfoSchema,
  education: z.array(educationItemSchema),
  experiences: z.array(experienceItemSchema),
  projects: z.array(projectItemSchema),
  skillCategories: z.array(skillCategoryItemSchema),
  socialLinks: z.array(linkItemSchema),
  contactInfo: z.array(contactItemSchema),
  settings: z.object({
    formEndpoint: safeHrefSchema,
  }),
});

export const PORTFOLIO_SECTIONS = [
  "site",
  "hero",
  "sections",
  "about",
  "education",
  "experiences",
  "projects",
  "skillCategories",
  "socialLinks",
  "contactInfo",
  "settings",
] as const;

export type PortfolioSectionKey = (typeof PORTFOLIO_SECTIONS)[number];

export const REORDERABLE_LIST_KEYS = [
  "education",
  "experiences",
  "projects",
  "skillCategories",
  "socialLinks",
  "contactInfo",
  "about.details",
  "about.paragraphs",
  "hero.techTags",
] as const;

export type ReorderableListKey = (typeof REORDERABLE_LIST_KEYS)[number];

export function validateIconsInPortfolio(data: PortfolioData, validIcons: string[]): void {
  const allowed = new Set(validIcons);
  const invalid: string[] = [];

  for (const detail of data.about.details) {
    if (!allowed.has(detail.icon)) invalid.push(`about.details (${detail.label}): "${detail.icon}"`);
  }
  for (const category of data.skillCategories) {
    if (!allowed.has(category.icon)) invalid.push(`skillCategories (${category.title}): "${category.icon}"`);
  }
  for (const link of data.socialLinks) {
    if (!allowed.has(link.icon)) invalid.push(`socialLinks (${link.label}): "${link.icon}"`);
  }
  for (const contact of data.contactInfo) {
    if (!allowed.has(contact.icon)) invalid.push(`contactInfo (${contact.label}): "${contact.icon}"`);
  }

  if (invalid.length > 0) {
    throw new Error(
      `Unsupported icon name(s): ${invalid.join(", ")}. Call list_available_icons to see supported icons.`,
    );
  }
}

export function defaultIconsFilePath(repoRoot: string): string {
  return path.resolve(repoRoot, "src", "data", "icons.tsx");
}
