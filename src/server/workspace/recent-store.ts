import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

const MAX_RECENT_WORKSPACES = 10;

const RecentWorkspaceEntrySchema = z.object({
  path: z.string().min(1),
  name: z.string().min(1),
  parentDir: z.string(),
  lastOpenedAt: z.number().int().nonnegative(),
});

const RecentWorkspacesFileSchema = z.object({
  version: z.literal(1),
  recents: z.array(RecentWorkspaceEntrySchema),
});

export type RecentWorkspaceEntry = z.infer<typeof RecentWorkspaceEntrySchema>;

export function getDefaultRecentStorePath(): string {
  if (process.platform === 'win32') {
    const appData =
      process.env.APPDATA && process.env.APPDATA.trim().length > 0
        ? process.env.APPDATA
        : path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'harnex', 'recent-workspaces.json');
  }
  const configHome =
    process.env.XDG_CONFIG_HOME && process.env.XDG_CONFIG_HOME.trim().length > 0
      ? process.env.XDG_CONFIG_HOME
      : path.join(os.homedir(), '.config');
  return path.join(configHome, 'harnex', 'recent-workspaces.json');
}

function normalizeKey(rawPath: string): string {
  const resolved = path.resolve(rawPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function directoryExists(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

export class RecentWorkspacesStore {
  private readonly filePath: string;
  private readonly maxItems: number;

  constructor(options?: { filePath?: string; maxItems?: number }) {
    this.filePath = options?.filePath ?? getDefaultRecentStorePath();
    this.maxItems = options?.maxItems ?? MAX_RECENT_WORKSPACES;
  }

  private async readAll(): Promise<RecentWorkspaceEntry[]> {
    const raw = await readFile(this.filePath, 'utf8').catch(() => null);
    if (raw === null) {
      return [];
    }
    try {
      const parsedJson: unknown = JSON.parse(raw);
      const parsed = RecentWorkspacesFileSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return [];
      }
      const seen = new Set<string>();
      const unique: RecentWorkspaceEntry[] = [];
      for (const item of parsed.data.recents) {
        const key = normalizeKey(item.path);
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        unique.push(item);
      }
      return unique.slice(0, this.maxItems);
    } catch {
      return [];
    }
  }

  private async writeAll(recents: readonly RecentWorkspaceEntry[]): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const payload = {
      version: 1 as const,
      recents: recents.slice(0, this.maxItems),
    };
    await writeFile(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  async list(options?: { filterExisting?: boolean }): Promise<RecentWorkspaceEntry[]> {
    const entries = await this.readAll();
    if (!options?.filterExisting) {
      return entries;
    }
    const checks = await Promise.all(
      entries.map(async (entry) => ((await directoryExists(entry.path)) ? entry : null)),
    );
    return checks.filter((entry): entry is RecentWorkspaceEntry => entry !== null);
  }

  async record(rawPath: string): Promise<RecentWorkspaceEntry[]> {
    const resolved = path.resolve(rawPath);
    const key = normalizeKey(resolved);
    const existing = await this.readAll();
    const nextEntry: RecentWorkspaceEntry = {
      path: resolved,
      name: path.basename(resolved) || resolved,
      parentDir: path.dirname(resolved),
      lastOpenedAt: Date.now(),
    };
    const next = [nextEntry, ...existing.filter((item) => normalizeKey(item.path) !== key)].slice(
      0,
      this.maxItems,
    );
    await this.writeAll(next);
    return next;
  }

  async remove(rawPath: string): Promise<RecentWorkspaceEntry[]> {
    const key = normalizeKey(rawPath);
    const existing = await this.readAll();
    const next = existing.filter((item) => normalizeKey(item.path) !== key);
    await this.writeAll(next);
    return next;
  }
}
