import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { PortfolioData } from "../../src/data/portfolio-types.js";
import type { PortfolioRepository } from "../portfolio/repository.js";
import {
  PORTFOLIO_SECTIONS,
  REORDERABLE_LIST_KEYS,
  aboutDetailSchema,
  contactItemSchema,
  educationItemSchema,
  experienceItemSchema,
  linkItemSchema,
  portfolioDataSchema,
  projectItemSchema,
  safeHrefSchema,
  sectionHeadingSchema,
  skillCategoryItemSchema,
  type PortfolioSectionKey,
  type ReorderableListKey,
} from "../portfolio/schema.js";

function jsonResult(payload: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
}

function errorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

function assertScope(scopes: string[] | undefined, required: "portfolio:read" | "portfolio:write"): void {
  if (!scopes) return;
  if (scopes.includes(required)) return;
  if (required === "portfolio:read" && scopes.includes("portfolio:write")) return;
  throw new Error(`Insufficient OAuth scope: "${required}" is required.`);
}

function resolveIndex<T>(
  items: T[],
  index: number | undefined,
  predicate: ((item: T) => boolean) | undefined,
  noun: string,
): number {
  if (index !== undefined) {
    if (!Number.isInteger(index) || index < 0 || index >= items.length) {
      throw new Error(`${noun} index ${index} is out of range (0..${Math.max(0, items.length - 1)}).`);
    }
    return index;
  }
  if (predicate) {
    const found = items.findIndex(predicate);
    if (found === -1) {
      throw new Error(`No matching ${noun.toLowerCase()} found.`);
    }
    return found;
  }
  throw new Error(`Provide either an index or a match field to identify the ${noun.toLowerCase()}.`);
}

function insertAtPosition<T>(items: T[], item: T, position?: "start" | "end" | number): T[] {
  const next = [...items];
  if (position === "start") {
    next.unshift(item);
  } else if (typeof position === "number" && Number.isInteger(position)) {
    const clamped = Math.max(0, Math.min(position, next.length));
    next.splice(clamped, 0, item);
  } else {
    next.push(item);
  }
  return next;
}

function moveArrayItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex < 0 || fromIndex >= items.length) {
    throw new Error(`fromIndex ${fromIndex} is out of range (0..${Math.max(0, items.length - 1)}).`);
  }
  if (toIndex < 0 || toIndex >= items.length) {
    throw new Error(`toIndex ${toIndex} is out of range (0..${Math.max(0, items.length - 1)}).`);
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

const positionSchema = z.union([z.literal("start"), z.literal("end"), z.number().int().min(0)]).optional();

async function runTool(fn: () => Promise<CallToolResult> | CallToolResult): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}

export function registerPortfolioTools(server: McpServer, repo: PortfolioRepository): void {
  // ---------------- Read & Reference ----------------

  server.registerTool(
    "get_portfolio",
    {
      description: "Read the entire portfolio or a specific section from src/data/portfolio.ts.",
      inputSchema: {
        section: z.enum(PORTFOLIO_SECTIONS).optional(),
      },
    },
    async ({ section }, extra) =>
      runTool(() => {
        assertScope(extra.authInfo?.scopes, "portfolio:read");
        const data = repo.read();
        if (section) {
          return jsonResult({ section, data: data[section as PortfolioSectionKey] });
        }
        return jsonResult(data);
      }),
  );

  server.registerTool(
    "list_available_icons",
    {
      description: "List all valid Lucide icon names supported by src/data/icons.tsx.",
      inputSchema: {},
    },
    async (_args, extra) =>
      runTool(() => {
        assertScope(extra.authInfo?.scopes, "portfolio:read");
        const icons = repo.getAvailableIcons();
        return jsonResult({ count: icons.length, icons });
      }),
  );

  server.registerTool(
    "list_backups",
    {
      description: "List saved portfolio backups created before edits or manually.",
      inputSchema: {},
    },
    async (_args, extra) =>
      runTool(() => {
        assertScope(extra.authInfo?.scopes, "portfolio:read");
        const backups = repo.listBackups();
        return jsonResult({ count: backups.length, backups });
      }),
  );

  // ---------------- Singletons & Copy ----------------

  server.registerTool(
    "update_site_info",
    {
      description: "Update profile identity, CV path, browser tab title, and meta description.",
      inputSchema: {
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        cvPath: safeHrefSchema.optional(),
        siteTitle: z.string().optional(),
        metaDescription: z.string().optional(),
      },
    },
    async (patch, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            site: {
              ...draft.site,
              ...(patch.firstName !== undefined ? { firstName: patch.firstName } : {}),
              ...(patch.lastName !== undefined ? { lastName: patch.lastName } : {}),
              ...(patch.cvPath !== undefined ? { cvPath: patch.cvPath } : {}),
              ...(patch.siteTitle !== undefined ? { siteTitle: patch.siteTitle } : {}),
              ...(patch.metaDescription !== undefined ? { metaDescription: patch.metaDescription } : {}),
            },
          }),
          "update-site",
        );
        return jsonResult({ site: data.site, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_hero",
    {
      description: "Update hero badge, name, tagline, tech tags, CTA buttons, and visibility toggles.",
      inputSchema: {
        badge: z.string().optional(),
        showBadge: z.boolean().optional(),
        name: z.string().trim().min(1).optional(),
        description: z.string().optional(),
        techTags: z.array(z.string().trim().min(1)).optional(),
        showTechTags: z.boolean().optional(),
        ctaText: z.string().optional(),
        ctaHref: safeHrefSchema.optional(),
        secondaryCtaText: z.string().optional(),
        secondaryCtaHref: safeHrefSchema.optional(),
        showSecondaryCta: z.boolean().optional(),
        showSocials: z.boolean().optional(),
      },
    },
    async (patch, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            hero: {
              ...draft.hero,
              ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
            },
          }),
          "update-hero",
        );
        return jsonResult({ hero: data.hero, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_section_headings",
    {
      description: "Update title, subtitle, and contact intro copy for one or more page sections.",
      inputSchema: {
        about: sectionHeadingSchema.partial().optional(),
        experience: sectionHeadingSchema.partial().optional(),
        projects: sectionHeadingSchema.partial().optional(),
        skills: sectionHeadingSchema.partial().optional(),
        contact: sectionHeadingSchema.extend({ intro: z.string() }).partial().optional(),
      },
    },
    async (patch, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const nextSections = { ...draft.sections };
          if (patch.about) nextSections.about = { ...nextSections.about, ...patch.about };
          if (patch.experience) nextSections.experience = { ...nextSections.experience, ...patch.experience };
          if (patch.projects) nextSections.projects = { ...nextSections.projects, ...patch.projects };
          if (patch.skills) nextSections.skills = { ...nextSections.skills, ...patch.skills };
          if (patch.contact) nextSections.contact = { ...nextSections.contact, ...patch.contact };
          return { ...draft, sections: nextSections };
        }, "update-sections");
        return jsonResult({ sections: data.sections, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_about_copy",
    {
      description: "Update about cardTitle, educationTitle, or manage summary paragraphs.",
      inputSchema: {
        cardTitle: z.string().optional(),
        educationTitle: z.string().optional(),
        paragraphs: z.array(z.string().trim().min(1)).optional(),
        addParagraph: z.string().trim().min(1).optional(),
        updateParagraph: z
          .object({ index: z.number().int().min(0), text: z.string().trim().min(1) })
          .optional(),
        removeParagraphIndex: z.number().int().min(0).optional(),
      },
    },
    async (args, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          let paragraphs = [...draft.about.paragraphs];
          if (args.paragraphs !== undefined) {
            paragraphs = args.paragraphs;
          }
          if (args.updateParagraph !== undefined) {
            const { index, text } = args.updateParagraph;
            if (index >= paragraphs.length) {
              throw new Error(`Paragraph index ${index} is out of range.`);
            }
            paragraphs[index] = text;
          }
          if (args.addParagraph !== undefined) {
            paragraphs.push(args.addParagraph);
          }
          if (args.removeParagraphIndex !== undefined) {
            if (args.removeParagraphIndex >= paragraphs.length) {
              throw new Error(`Paragraph index ${args.removeParagraphIndex} is out of range.`);
            }
            paragraphs.splice(args.removeParagraphIndex, 1);
          }
          return {
            ...draft,
            about: {
              ...draft.about,
              ...(args.cardTitle !== undefined ? { cardTitle: args.cardTitle } : {}),
              ...(args.educationTitle !== undefined ? { educationTitle: args.educationTitle } : {}),
              paragraphs,
            },
          };
        }, "update-about");
        return jsonResult({ about: data.about, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_settings",
    {
      description: "Update portfolio settings such as the contact form endpoint.",
      inputSchema: {
        formEndpoint: safeHrefSchema,
      },
    },
    async ({ formEndpoint }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update(
          (draft) => ({ ...draft, settings: { ...draft.settings, formEndpoint } }),
          "update-settings",
        );
        return jsonResult({ settings: data.settings, backupId: backup.id });
      }),
  );

  // ---------------- Projects ----------------

  server.registerTool(
    "add_project",
    {
      description: "Add a new project to the portfolio.",
      inputSchema: {
        title: z.string().trim().min(1),
        category: z.string().default("Full Stack Application"),
        description: z.string().default(""),
        features: z.array(z.string().trim().min(1)).default([]),
        technologies: z.array(z.string().trim().min(1)).default([]),
        github: safeHrefSchema.default(""),
        githubFrontend: safeHrefSchema.default(""),
        githubBackend: safeHrefSchema.default(""),
        position: positionSchema,
      },
    },
    async ({ position, ...project }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const validated = projectItemSchema.parse(project);
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            projects: insertAtPosition(draft.projects, validated, position),
          }),
          "add-project",
        );
        return jsonResult({ projects: data.projects, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_project",
    {
      description: "Update an existing project matched by index or current title.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchTitle: z.string().optional(),
        title: z.string().trim().min(1).optional(),
        category: z.string().optional(),
        description: z.string().optional(),
        features: z.array(z.string().trim().min(1)).optional(),
        technologies: z.array(z.string().trim().min(1)).optional(),
        github: safeHrefSchema.optional(),
        githubFrontend: safeHrefSchema.optional(),
        githubBackend: safeHrefSchema.optional(),
      },
    },
    async ({ index, matchTitle, ...patch }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.projects,
            index,
            matchTitle ? (p) => p.title.toLowerCase() === matchTitle.trim().toLowerCase() : undefined,
            "Project",
          );
          const updated = projectItemSchema.parse({
            ...draft.projects[targetIdx],
            ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          });
          draft.projects[targetIdx] = updated;
          return draft;
        }, "update-project");
        return jsonResult({ projects: data.projects, backupId: backup.id });
      }),
  );

  server.registerTool(
    "delete_project",
    {
      description: "Remove a project matched by index or title.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchTitle: z.string().optional(),
      },
    },
    async ({ index, matchTitle }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        let removedTitle = "";
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.projects,
            index,
            matchTitle ? (p) => p.title.toLowerCase() === matchTitle.trim().toLowerCase() : undefined,
            "Project",
          );
          removedTitle = draft.projects[targetIdx].title;
          draft.projects.splice(targetIdx, 1);
          return draft;
        }, "delete-project");
        return jsonResult({ removedTitle, projects: data.projects, backupId: backup.id });
      }),
  );

  // ---------------- Experiences ----------------

  server.registerTool(
    "add_experience",
    {
      description: "Add a work experience entry (defaults to top/start of timeline).",
      inputSchema: {
        title: z.string().trim().min(1),
        company: z.string().default(""),
        period: z.string().default(""),
        responsibilities: z.array(z.string().trim().min(1)).default([]),
        position: positionSchema,
      },
    },
    async ({ position, ...experience }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const validated = experienceItemSchema.parse(experience);
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            experiences: insertAtPosition(draft.experiences, validated, position ?? "start"),
          }),
          "add-experience",
        );
        return jsonResult({ experiences: data.experiences, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_experience",
    {
      description: "Update a work experience entry matched by index or title (and optional company).",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchTitle: z.string().optional(),
        matchCompany: z.string().optional(),
        title: z.string().trim().min(1).optional(),
        company: z.string().optional(),
        period: z.string().optional(),
        responsibilities: z.array(z.string().trim().min(1)).optional(),
      },
    },
    async ({ index, matchTitle, matchCompany, ...patch }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.experiences,
            index,
            matchTitle
              ? (exp) =>
                  exp.title.toLowerCase() === matchTitle.trim().toLowerCase() &&
                  (!matchCompany || exp.company.toLowerCase() === matchCompany.trim().toLowerCase())
              : undefined,
            "Experience",
          );
          draft.experiences[targetIdx] = experienceItemSchema.parse({
            ...draft.experiences[targetIdx],
            ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          });
          return draft;
        }, "update-experience");
        return jsonResult({ experiences: data.experiences, backupId: backup.id });
      }),
  );

  server.registerTool(
    "delete_experience",
    {
      description: "Delete a work experience entry matched by index or title.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchTitle: z.string().optional(),
        matchCompany: z.string().optional(),
      },
    },
    async ({ index, matchTitle, matchCompany }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.experiences,
            index,
            matchTitle
              ? (exp) =>
                  exp.title.toLowerCase() === matchTitle.trim().toLowerCase() &&
                  (!matchCompany || exp.company.toLowerCase() === matchCompany.trim().toLowerCase())
              : undefined,
            "Experience",
          );
          draft.experiences.splice(targetIdx, 1);
          return draft;
        }, "delete-experience");
        return jsonResult({ experiences: data.experiences, backupId: backup.id });
      }),
  );

  // ---------------- Education ----------------

  server.registerTool(
    "add_education",
    {
      description: "Add an education qualification (defaults to top/start of list).",
      inputSchema: {
        degree: z.string().trim().min(1),
        institution: z.string().default(""),
        period: z.string().default(""),
        position: positionSchema,
      },
    },
    async ({ position, ...edu }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const validated = educationItemSchema.parse(edu);
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            education: insertAtPosition(draft.education, validated, position ?? "start"),
          }),
          "add-education",
        );
        return jsonResult({ education: data.education, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_education",
    {
      description: "Update an education qualification matched by index or degree.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchDegree: z.string().optional(),
        degree: z.string().trim().min(1).optional(),
        institution: z.string().optional(),
        period: z.string().optional(),
      },
    },
    async ({ index, matchDegree, ...patch }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.education,
            index,
            matchDegree ? (ed) => ed.degree.toLowerCase() === matchDegree.trim().toLowerCase() : undefined,
            "Education",
          );
          draft.education[targetIdx] = educationItemSchema.parse({
            ...draft.education[targetIdx],
            ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          });
          return draft;
        }, "update-education");
        return jsonResult({ education: data.education, backupId: backup.id });
      }),
  );

  server.registerTool(
    "delete_education",
    {
      description: "Delete an education qualification matched by index or degree.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchDegree: z.string().optional(),
      },
    },
    async ({ index, matchDegree }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.education,
            index,
            matchDegree ? (ed) => ed.degree.toLowerCase() === matchDegree.trim().toLowerCase() : undefined,
            "Education",
          );
          draft.education.splice(targetIdx, 1);
          return draft;
        }, "delete-education");
        return jsonResult({ education: data.education, backupId: backup.id });
      }),
  );

  // ---------------- Skill Categories ----------------

  server.registerTool(
    "add_skill_category",
    {
      description: "Add a new skill category card.",
      inputSchema: {
        title: z.string().trim().min(1),
        icon: z.string().trim().min(1).default("Code2"),
        skills: z.array(z.string().trim().min(1)).default([]),
        position: positionSchema,
      },
    },
    async ({ position, ...category }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const validated = skillCategoryItemSchema.parse(category);
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            skillCategories: insertAtPosition(draft.skillCategories, validated, position),
          }),
          "add-skill-category",
        );
        return jsonResult({ skillCategories: data.skillCategories, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_skill_category",
    {
      description: "Update a skill category's title, icon, full skills list, or add/remove individual skills.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchTitle: z.string().optional(),
        title: z.string().trim().min(1).optional(),
        icon: z.string().trim().min(1).optional(),
        skills: z.array(z.string().trim().min(1)).optional(),
        addSkills: z.array(z.string().trim().min(1)).optional(),
        removeSkills: z.array(z.string().trim().min(1)).optional(),
      },
    },
    async ({ index, matchTitle, title, icon, skills, addSkills, removeSkills }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.skillCategories,
            index,
            matchTitle ? (cat) => cat.title.toLowerCase() === matchTitle.trim().toLowerCase() : undefined,
            "Skill category",
          );
          const current = draft.skillCategories[targetIdx];
          let nextSkills = skills !== undefined ? [...skills] : [...current.skills];
          if (removeSkills?.length) {
            const toRemove = new Set(removeSkills.map((s) => s.toLowerCase()));
            nextSkills = nextSkills.filter((s) => !toRemove.has(s.toLowerCase()));
          }
          if (addSkills?.length) {
            const existing = new Set(nextSkills.map((s) => s.toLowerCase()));
            for (const skill of addSkills) {
              if (!existing.has(skill.toLowerCase())) {
                nextSkills.push(skill);
                existing.add(skill.toLowerCase());
              }
            }
          }

          draft.skillCategories[targetIdx] = skillCategoryItemSchema.parse({
            title: title ?? current.title,
            icon: icon ?? current.icon,
            skills: nextSkills,
          });
          return draft;
        }, "update-skill-category");
        return jsonResult({ skillCategories: data.skillCategories, backupId: backup.id });
      }),
  );

  server.registerTool(
    "delete_skill_category",
    {
      description: "Delete a skill category matched by index or title.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchTitle: z.string().optional(),
      },
    },
    async ({ index, matchTitle }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.skillCategories,
            index,
            matchTitle ? (cat) => cat.title.toLowerCase() === matchTitle.trim().toLowerCase() : undefined,
            "Skill category",
          );
          draft.skillCategories.splice(targetIdx, 1);
          return draft;
        }, "delete-skill-category");
        return jsonResult({ skillCategories: data.skillCategories, backupId: backup.id });
      }),
  );

  // ---------------- About Details (Quick Facts) ----------------

  server.registerTool(
    "add_about_detail",
    {
      description: "Add a quick-fact card under the About section (e.g. Location, Email, Degree).",
      inputSchema: {
        icon: z.string().trim().min(1).default("Star"),
        label: z.string().trim().min(1),
        value: z.string().default(""),
        position: positionSchema,
      },
    },
    async ({ position, ...detail }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const validated = aboutDetailSchema.parse(detail);
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            about: {
              ...draft.about,
              details: insertAtPosition(draft.about.details, validated, position),
            },
          }),
          "add-about-detail",
        );
        return jsonResult({ details: data.about.details, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_about_detail",
    {
      description: "Update an About quick-fact card matched by index or label.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchLabel: z.string().optional(),
        icon: z.string().trim().min(1).optional(),
        label: z.string().trim().min(1).optional(),
        value: z.string().optional(),
      },
    },
    async ({ index, matchLabel, ...patch }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.about.details,
            index,
            matchLabel ? (d) => d.label.toLowerCase() === matchLabel.trim().toLowerCase() : undefined,
            "About detail",
          );
          draft.about.details[targetIdx] = aboutDetailSchema.parse({
            ...draft.about.details[targetIdx],
            ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          });
          return draft;
        }, "update-about-detail");
        return jsonResult({ details: data.about.details, backupId: backup.id });
      }),
  );

  server.registerTool(
    "delete_about_detail",
    {
      description: "Delete an About quick-fact card matched by index or label.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchLabel: z.string().optional(),
      },
    },
    async ({ index, matchLabel }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.about.details,
            index,
            matchLabel ? (d) => d.label.toLowerCase() === matchLabel.trim().toLowerCase() : undefined,
            "About detail",
          );
          draft.about.details.splice(targetIdx, 1);
          return draft;
        }, "delete-about-detail");
        return jsonResult({ details: data.about.details, backupId: backup.id });
      }),
  );

  // ---------------- Social Links ----------------

  server.registerTool(
    "add_social_link",
    {
      description: "Add a social link shown in the Hero, Contact section, and Footer.",
      inputSchema: {
        icon: z.string().trim().min(1).default("Globe"),
        label: z.string().trim().min(1),
        href: safeHrefSchema,
        position: positionSchema,
      },
    },
    async ({ position, ...link }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const validated = linkItemSchema.parse(link);
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            socialLinks: insertAtPosition(draft.socialLinks, validated, position),
          }),
          "add-social-link",
        );
        return jsonResult({ socialLinks: data.socialLinks, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_social_link",
    {
      description: "Update a social link matched by index or label.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchLabel: z.string().optional(),
        icon: z.string().trim().min(1).optional(),
        label: z.string().trim().min(1).optional(),
        href: safeHrefSchema.optional(),
      },
    },
    async ({ index, matchLabel, ...patch }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.socialLinks,
            index,
            matchLabel ? (link) => link.label.toLowerCase() === matchLabel.trim().toLowerCase() : undefined,
            "Social link",
          );
          draft.socialLinks[targetIdx] = linkItemSchema.parse({
            ...draft.socialLinks[targetIdx],
            ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          });
          return draft;
        }, "update-social-link");
        return jsonResult({ socialLinks: data.socialLinks, backupId: backup.id });
      }),
  );

  server.registerTool(
    "delete_social_link",
    {
      description: "Delete a social link matched by index or label.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchLabel: z.string().optional(),
      },
    },
    async ({ index, matchLabel }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.socialLinks,
            index,
            matchLabel ? (link) => link.label.toLowerCase() === matchLabel.trim().toLowerCase() : undefined,
            "Social link",
          );
          draft.socialLinks.splice(targetIdx, 1);
          return draft;
        }, "delete-social-link");
        return jsonResult({ socialLinks: data.socialLinks, backupId: backup.id });
      }),
  );

  // ---------------- Contact Info ----------------

  server.registerTool(
    "add_contact_info",
    {
      description: "Add a contact detail card shown beside the contact form.",
      inputSchema: {
        icon: z.string().trim().min(1).default("Mail"),
        label: z.string().trim().min(1),
        value: z.string().default(""),
        href: safeHrefSchema.default(""),
        position: positionSchema,
      },
    },
    async ({ position, ...item }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const validated = contactItemSchema.parse(item);
        const { data, backup } = await repo.update(
          (draft) => ({
            ...draft,
            contactInfo: insertAtPosition(draft.contactInfo, validated, position),
          }),
          "add-contact-info",
        );
        return jsonResult({ contactInfo: data.contactInfo, backupId: backup.id });
      }),
  );

  server.registerTool(
    "update_contact_info",
    {
      description: "Update a contact detail card matched by index or label.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchLabel: z.string().optional(),
        icon: z.string().trim().min(1).optional(),
        label: z.string().trim().min(1).optional(),
        value: z.string().optional(),
        href: safeHrefSchema.optional(),
      },
    },
    async ({ index, matchLabel, ...patch }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.contactInfo,
            index,
            matchLabel ? (item) => item.label.toLowerCase() === matchLabel.trim().toLowerCase() : undefined,
            "Contact detail",
          );
          draft.contactInfo[targetIdx] = contactItemSchema.parse({
            ...draft.contactInfo[targetIdx],
            ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          });
          return draft;
        }, "update-contact-info");
        return jsonResult({ contactInfo: data.contactInfo, backupId: backup.id });
      }),
  );

  server.registerTool(
    "delete_contact_info",
    {
      description: "Delete a contact detail card matched by index or label.",
      inputSchema: {
        index: z.number().int().min(0).optional(),
        matchLabel: z.string().optional(),
      },
    },
    async ({ index, matchLabel }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          const targetIdx = resolveIndex(
            draft.contactInfo,
            index,
            matchLabel ? (item) => item.label.toLowerCase() === matchLabel.trim().toLowerCase() : undefined,
            "Contact detail",
          );
          draft.contactInfo.splice(targetIdx, 1);
          return draft;
        }, "delete-contact-info");
        return jsonResult({ contactInfo: data.contactInfo, backupId: backup.id });
      }),
  );

  // ---------------- Reordering, Full Replace & Backups ----------------

  server.registerTool(
    "reorder_list",
    {
      description: "Move an item from one index to another in any portfolio list.",
      inputSchema: {
        list: z.enum(REORDERABLE_LIST_KEYS),
        fromIndex: z.number().int().min(0),
        toIndex: z.number().int().min(0),
      },
    },
    async ({ list, fromIndex, toIndex }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update((draft) => {
          switch (list as ReorderableListKey) {
            case "education":
              draft.education = moveArrayItem(draft.education, fromIndex, toIndex);
              break;
            case "experiences":
              draft.experiences = moveArrayItem(draft.experiences, fromIndex, toIndex);
              break;
            case "projects":
              draft.projects = moveArrayItem(draft.projects, fromIndex, toIndex);
              break;
            case "skillCategories":
              draft.skillCategories = moveArrayItem(draft.skillCategories, fromIndex, toIndex);
              break;
            case "socialLinks":
              draft.socialLinks = moveArrayItem(draft.socialLinks, fromIndex, toIndex);
              break;
            case "contactInfo":
              draft.contactInfo = moveArrayItem(draft.contactInfo, fromIndex, toIndex);
              break;
            case "about.details":
              draft.about.details = moveArrayItem(draft.about.details, fromIndex, toIndex);
              break;
            case "about.paragraphs":
              draft.about.paragraphs = moveArrayItem(draft.about.paragraphs, fromIndex, toIndex);
              break;
            case "hero.techTags":
              draft.hero.techTags = moveArrayItem(draft.hero.techTags, fromIndex, toIndex);
              break;
          }
          return draft;
        }, `reorder-${list}`);
        return jsonResult({ list, data, backupId: backup.id });
      }),
  );

  server.registerTool(
    "replace_portfolio",
    {
      description: "Validate and replace the entire portfolio document in src/data/portfolio.ts.",
      inputSchema: {
        portfolio: portfolioDataSchema,
      },
    },
    async ({ portfolio }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, backup } = await repo.update(() => portfolio as PortfolioData, "replace-portfolio");
        return jsonResult({ updated: true, backupId: backup.id, summary: { projects: data.projects.length } });
      }),
  );

  server.registerTool(
    "create_backup",
    {
      description: "Create a named snapshot of the current portfolio in .mcp-data/backups/.",
      inputSchema: {
        reason: z.string().trim().min(1).max(32).default("manual"),
      },
    },
    async ({ reason }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const backup = await repo.createBackup(reason);
        return jsonResult({ backup });
      }),
  );

  server.registerTool(
    "restore_backup",
    {
      description: "Restore src/data/portfolio.ts from a saved backup ID.",
      inputSchema: {
        backupId: z.string().trim().min(1),
      },
    },
    async ({ backupId }, extra) =>
      runTool(async () => {
        assertScope(extra.authInfo?.scopes, "portfolio:write");
        const { data, preRestoreBackup } = await repo.restoreBackup(backupId);
        return jsonResult({
          restoredFrom: backupId,
          preRestoreBackupId: preRestoreBackup.id,
          data,
        });
      }),
  );
}
