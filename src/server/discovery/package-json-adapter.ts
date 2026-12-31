import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { SERVICE_KIND, type ServiceDefinition } from '../core/types.js';
import type { ServiceAdapter } from './adapter.js';

const PackageJsonSchema = z.object({
  name: z.string().min(1).optional(),
  scripts: z.record(z.string(), z.string()).optional(),
});

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.agents',
  'docs',
  'tests',
]);

const LONG_RUNNING_EXACT = new Set([
  'dev',
  'start',
  'serve',
  'watch',
  'preview',
]);

const LONG_RUNNING_PREFIXES = ['dev:', 'start:', 'serve:', 'watch:'];

const AGGREGATE_COMMAND_PATTERN =
  /\b(?:concurrently|npm-run-all|run-p|turbo)\b|\bpnpm\b.*\s(?:-r|--recursive|--parallel)\b/i;

export function isLongRunningScript(scriptName: string): boolean {
  const normalized = scriptName.trim().toLowerCase();
  if (LONG_RUNNING_EXACT.has(normalized)) {
    return true;
  }
  return LONG_RUNNING_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function isAggregateScript(
  scriptName: string,
  scriptBody: string,
  allScriptNames: readonly string[],
): boolean {
  const normalized = scriptName.trim().toLowerCase();
  if (!LONG_RUNNING_EXACT.has(normalized)) {
    return false;
  }
  const prefix = `${normalized}:`;
  const hasScopedSiblings = allScriptNames.some(
    (other) => other.trim().toLowerCase().startsWith(prefix),
  );
  if (!hasScopedSiblings) {
    return false;
  }
  if (AGGREGATE_COMMAND_PATTERN.test(scriptBody)) {
    return true;
  }
  return scriptBody.toLowerCase().includes(prefix);
}

export function extractPortHint(scriptBody: string): number | undefined {
  const patterns = [
    /(?:--port|-p)\s+(\d{2,5})\b/i,
    /PORT=(\d{2,5})\b/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(scriptBody);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        return parsed;
      }
    }
  }
  return undefined;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function detectPackageManager(dir: string, rootDir: string): Promise<'pnpm' | 'npm'> {
  if (await fileExists(path.join(dir, 'pnpm-lock.yaml'))) {
    return 'pnpm';
  }
  if (dir !== rootDir && (await fileExists(path.join(rootDir, 'pnpm-lock.yaml')))) {
    return 'pnpm';
  }
  return 'npm';
}

function toSafeId(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9-_]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
}

export class PackageJsonAdapter implements ServiceAdapter {
  readonly name = 'package-json';

  async discover(rootDir: string): Promise<ServiceDefinition[]> {
    const resolvedRoot = path.resolve(rootDir);
    const candidateDirs: string[] = [resolvedRoot];

    const entries = await readdir(resolvedRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_DIRS.has(entry.name)) {
        candidateDirs.push(path.join(resolvedRoot, entry.name));
      }
    }

    const services: ServiceDefinition[] = [];

    for (const dir of candidateDirs) {
      const pkgPath = path.join(dir, 'package.json');
      if (!(await fileExists(pkgPath))) {
        continue;
      }

      const raw = await readFile(pkgPath, 'utf8').catch(() => null);
      if (raw === null) {
        continue;
      }

      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        continue;
      }

      const parsed = PackageJsonSchema.safeParse(json);
      if (!parsed.success || !parsed.data.scripts) {
        continue;
      }

      const pm = await detectPackageManager(dir, resolvedRoot);
      const relDir = path.relative(resolvedRoot, dir);
      const baseName = parsed.data.name ?? (relDir || path.basename(resolvedRoot));
      const sourceFile = relDir ? `${relDir.replaceAll('\\', '/')}/package.json` : 'package.json';
      const executable = process.platform === 'win32' ? `${pm}.cmd` : pm;

      const scriptNames = Object.keys(parsed.data.scripts);
      for (const [scriptName, scriptBody] of Object.entries(parsed.data.scripts)) {
        if (!isLongRunningScript(scriptName)) {
          continue;
        }
        if (isAggregateScript(scriptName, scriptBody, scriptNames)) {
          continue;
        }

        const displayName = relDir ? `${baseName}:${scriptName}` : `${baseName}:${scriptName}`;
        const id = toSafeId(`node-${relDir || 'root'}-${scriptName}`);
        const detectedPort = extractPortHint(scriptBody);

        services.push({
          id,
          name: displayName,
          kind: SERVICE_KIND.NODE,
          sourceFile,
          command: {
            executable,
            args: ['run', scriptName],
            cwd: dir,
            display: `${pm} run ${scriptName}`,
          },
          ...(detectedPort !== undefined ? { detectedPort } : {}),
        });
      }
    }

    return services;
  }
}
