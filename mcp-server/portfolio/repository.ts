import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { PortfolioData } from "../../src/data/portfolio-types.js";
import {
  defaultIconsFilePath,
  loadAvailableIcons,
  portfolioDataSchema,
  validateIconsInPortfolio,
} from "./schema.js";

export interface BackupEntry {
  id: string;
  fileName: string;
  createdAt: string;
  reason: string;
  sizeBytes: number;
}

export interface PortfolioRepositoryOptions {
  repoRoot: string;
  portfolioFilePath?: string;
  iconsFilePath?: string;
  backupsDir?: string;
  maxBackups?: number;
}

export function serializePortfolioSource(data: PortfolioData): string {
  return [
    "// ============================================================",
    "//  DEFAULT PORTFOLIO CONTENT",
    "//  This is the seed content and the \"Reset to defaults\" target.",
    "//  Managed by src/data/portfolio.ts, /admin export, or the MCP server.",
    "// ============================================================",
    "",
    'import type { PortfolioData } from "./portfolio-types";',
    "",
    `export const defaultPortfolio: PortfolioData = ${JSON.stringify(data, null, 2)};`,
    "",
    "// Named exports keep the public page compatible with the data-driven shape",
    "// while the admin/editor continues to use the complete portfolio object.",
    "export const {",
    "  site,",
    "  hero,",
    "  about,",
    "  education,",
    "  experiences,",
    "  projects,",
    "  skillCategories,",
    "  socialLinks,",
    "  contactInfo,",
    "} = defaultPortfolio;",
    "",
  ].join("\n");
}

export function parsePortfolioSource(source: string): PortfolioData {
  // Strip TypeScript import statements, type annotations, and `export` modifiers so
  // the object literal can be evaluated cleanly in an isolated VM context.
  const withoutImports = source.replace(/^\s*import\s+[\s\S]*?;\s*$/gm, "");
  const match = withoutImports.match(/export\s+const\s+defaultPortfolio\s*(?::\s*PortfolioData)?\s*=\s*/);
  if (!match || match.index === undefined) {
    throw new Error("Could not locate `export const defaultPortfolio` in portfolio source file.");
  }

  let body = withoutImports.slice(match.index + match[0].length);
  const trailingExportIdx = body.search(/\n\s*(?:\/\/[^\n]*\n\s*)*export\s+const\s*\{/);
  if (trailingExportIdx !== -1) {
    body = body.slice(0, trailingExportIdx);
  }
  body = body.trim().replace(/;\s*$/, "");

  const evaluated = vm.runInNewContext(`(${body})`, Object.create(null), { timeout: 500 });
  return portfolioDataSchema.parse(evaluated);
}

export class PortfolioRepository {
  readonly portfolioFilePath: string;
  readonly iconsFilePath: string;
  readonly backupsDir: string;
  private readonly maxBackups: number;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(options: PortfolioRepositoryOptions) {
    this.portfolioFilePath = options.portfolioFilePath ?? path.resolve(options.repoRoot, "src", "data", "portfolio.ts");
    this.iconsFilePath = options.iconsFilePath ?? defaultIconsFilePath(options.repoRoot);
    this.backupsDir = options.backupsDir ?? path.resolve(options.repoRoot, ".mcp-data", "backups");
    this.maxBackups = options.maxBackups ?? 30;
  }

  getAvailableIcons(): string[] {
    return loadAvailableIcons(this.iconsFilePath);
  }

  read(): PortfolioData {
    const raw = fs.readFileSync(this.portfolioFilePath, "utf8");
    return parsePortfolioSource(raw);
  }

  async update(
    mutator: (current: PortfolioData) => PortfolioData,
    reason = "mcp-edit",
  ): Promise<{ data: PortfolioData; backup: BackupEntry }> {
    return this.withLock(async () => {
      const current = this.read();
      const nextRaw = mutator(structuredClone(current));
      const next = portfolioDataSchema.parse(nextRaw);
      validateIconsInPortfolio(next, this.getAvailableIcons());

      const backup = this.writeBackup(current, reason);
      this.atomicWritePortfolio(next);
      return { data: next, backup };
    });
  }

  async createBackup(reason = "manual"): Promise<BackupEntry> {
    return this.withLock(async () => {
      const current = this.read();
      return this.writeBackup(current, reason);
    });
  }

  listBackups(): BackupEntry[] {
    if (!fs.existsSync(this.backupsDir)) return [];
    const files = fs
      .readdirSync(this.backupsDir)
      .filter((name) => name.endsWith(".json"))
      .sort((a, b) => b.localeCompare(a));

    const entries: BackupEntry[] = [];
    for (const fileName of files) {
      const fullPath = path.join(this.backupsDir, fileName);
      try {
        const stat = fs.statSync(fullPath);
        const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8")) as {
          createdAt?: string;
          reason?: string;
        };
        entries.push({
          id: fileName.replace(/\.json$/, ""),
          fileName,
          createdAt: parsed.createdAt ?? stat.mtime.toISOString(),
          reason: parsed.reason ?? "snapshot",
          sizeBytes: stat.size,
        });
      } catch {
        /* ignore unreadable backup files */
      }
    }
    return entries;
  }

  async restoreBackup(backupId: string): Promise<{ data: PortfolioData; preRestoreBackup: BackupEntry }> {
    return this.withLock(async () => {
      const safeId = backupId.replace(/\.json$/, "");
      if (!/^[a-zA-Z0-9._-]+$/.test(safeId)) {
        throw new Error("Invalid backup ID format.");
      }
      const backupPath = path.join(this.backupsDir, `${safeId}.json`);
      if (!fs.existsSync(backupPath)) {
        throw new Error(`Backup "${safeId}" was not found.`);
      }

      const raw = JSON.parse(fs.readFileSync(backupPath, "utf8")) as { data?: unknown };
      const restored = portfolioDataSchema.parse(raw.data ?? raw);
      validateIconsInPortfolio(restored, this.getAvailableIcons());

      const current = this.read();
      const preRestoreBackup = this.writeBackup(current, `pre-restore-${safeId}`);
      this.atomicWritePortfolio(restored);
      return { data: restored, preRestoreBackup };
    });
  }

  private atomicWritePortfolio(data: PortfolioData): void {
    const dir = path.dirname(this.portfolioFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const content = serializePortfolioSource(data);
    const tempPath = `${this.portfolioFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, content, "utf8");
    fs.renameSync(tempPath, this.portfolioFilePath);
  }

  private writeBackup(data: PortfolioData, reason: string): BackupEntry {
    fs.mkdirSync(this.backupsDir, { recursive: true });
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    const safeReason = reason
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "snapshot";
    const id = `${stamp}_${safeReason}`;
    const fileName = `${id}.json`;
    const fullPath = path.join(this.backupsDir, fileName);

    const payload = JSON.stringify(
      {
        id,
        createdAt: now.toISOString(),
        reason: safeReason,
        data,
      },
      null,
      2,
    );
    fs.writeFileSync(fullPath, payload, "utf8");
    this.pruneOldBackups();

    return {
      id,
      fileName,
      createdAt: now.toISOString(),
      reason: safeReason,
      sizeBytes: Buffer.byteLength(payload, "utf8"),
    };
  }

  private pruneOldBackups(): void {
    const files = fs
      .readdirSync(this.backupsDir)
      .filter((name) => name.endsWith(".json"))
      .sort((a, b) => b.localeCompare(a));

    for (const stale of files.slice(this.maxBackups)) {
      try {
        fs.unlinkSync(path.join(this.backupsDir, stale));
      } catch {
        /* ignore cleanup errors */
      }
    }
  }

  private withLock<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(task, task);
    this.writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
