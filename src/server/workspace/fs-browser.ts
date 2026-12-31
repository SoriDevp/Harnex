import { readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { err, ok, type Result } from '../core/result.js';
import type { DomainError } from '../core/types.js';

export interface DirectoryEntry {
  readonly name: string;
  readonly path: string;
  readonly hasManifest: boolean;
}

export interface DirectoryListing {
  readonly currentDir: string;
  readonly parentDir: string | null;
  readonly roots: readonly string[];
  readonly directories: readonly DirectoryEntry[];
}

const MANIFEST_FILENAMES = [
  'package.json',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
] as const;

const WINDOWS_DRIVE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

async function hasProjectManifest(dirPath: string): Promise<boolean> {
  const checks = await Promise.all(
    MANIFEST_FILENAMES.map(async (filename) => {
      try {
        const info = await stat(path.join(dirPath, filename));
        return info.isFile();
      } catch {
        return false;
      }
    }),
  );
  return checks.some(Boolean);
}

async function listRoots(): Promise<string[]> {
  if (process.platform !== 'win32') {
    const home = os.homedir();
    return home && home !== '/' ? ['/', home] : ['/'];
  }

  const candidates = Array.from(WINDOWS_DRIVE_LETTERS, (letter) => `${letter}:\\`);
  const existing = await Promise.all(
    candidates.map(async (drive) => ((await isDirectory(drive)) ? drive : null)),
  );
  return existing.filter((value): value is string => value !== null);
}

export async function listDirectory(
  rawPath?: string,
  options: { readonly showHidden?: boolean } = {},
): Promise<Result<DirectoryListing, DomainError>> {
  const targetDir = path.resolve(rawPath && rawPath.trim().length > 0 ? rawPath.trim() : os.homedir());
  const showHidden = options.showHidden ?? false;

  const exists = await isDirectory(targetDir);
  if (!exists) {
    return err({
      code: 'IO_ERROR',
      message: `Directory not found or not accessible: ${targetDir}`,
    });
  }

  let subdirCandidates: string[];
  try {
    const entries = await readdir(targetDir, { withFileTypes: true });
    subdirCandidates = entries
      .filter((entry) => entry.isDirectory())
      .filter((entry) => showHidden || !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return err({
      code: 'IO_ERROR',
      message: `Cannot read directory "${targetDir}": ${message}`,
    });
  }

  const directories = await Promise.all(
    subdirCandidates.map(async (name): Promise<DirectoryEntry> => {
      const fullPath = path.join(targetDir, name);
      const hasManifest = await hasProjectManifest(fullPath);
      return {
        name,
        path: fullPath,
        hasManifest,
      };
    }),
  );

  const parsedParent = path.dirname(targetDir);
  const parentDir = parsedParent !== targetDir ? parsedParent : null;
  const roots = await listRoots();

  return ok({
    currentDir: targetDir,
    parentDir,
    roots,
    directories,
  });
}

export async function validateWorkspaceDir(rawPath: string): Promise<Result<string, DomainError>> {
  const resolved = path.resolve(rawPath.trim());
  const exists = await isDirectory(resolved);
  if (!exists) {
    return err({
      code: 'IO_ERROR',
      message: `Directory not found or not accessible: ${resolved}`,
    });
  }
  return ok(resolved);
}
