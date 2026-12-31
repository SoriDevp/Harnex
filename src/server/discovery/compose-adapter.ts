import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { SERVICE_KIND, type ServiceDefinition } from '../core/types.js';
import type { ServiceAdapter } from './adapter.js';

const ComposePortEntrySchema = z.union([
  z.string(),
  z.number(),
  z
    .object({
      published: z.union([z.string(), z.number()]).optional(),
      target: z.number().optional(),
    })
    .passthrough(),
]);

type ComposePortEntry = z.infer<typeof ComposePortEntrySchema>;

const ComposeServiceSchema = z
  .object({
    image: z.string().optional(),
    build: z.unknown().optional(),
    ports: z.array(ComposePortEntrySchema).optional(),
  })
  .passthrough();

const ComposeFileSchema = z
  .object({
    services: z.record(z.string(), ComposeServiceSchema).optional(),
  })
  .passthrough();

const COMPOSE_FILENAMES = [
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
] as const;

function parsePortValue(rawValue: string | number | undefined): number | undefined {
  if (rawValue === undefined) {
    return undefined;
  }
  const text = String(rawValue).trim();
  const envDefaultMatch = /^\$\{[^}:]+:?-(\d{2,5})\}$/.exec(text);
  const candidate = envDefaultMatch?.[1] ?? text;
  if (!/^\d{2,5}$/.test(candidate)) {
    return undefined;
  }
  const parsed = Number.parseInt(candidate, 10);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : undefined;
}

export function extractComposeHostPort(
  ports: readonly ComposePortEntry[] | undefined,
): number | undefined {
  if (!ports || ports.length === 0) {
    return undefined;
  }
  for (const entry of ports) {
    if (typeof entry === 'object' && entry !== null) {
      const fromLong = parsePortValue(entry.published);
      if (fromLong !== undefined) {
        return fromLong;
      }
      continue;
    }
    const raw = String(entry).trim();
    const withoutProto = raw.split('/')[0] ?? raw;
    const segments = withoutProto.split(':');
    const hostCandidate =
      segments.length >= 2 ? segments.slice(0, -1).join(':') : segments[0];
    if (hostCandidate) {
      const lastPart = hostCandidate.split('}').pop() === ''
        ? hostCandidate
        : (hostCandidate.includes('${') ? hostCandidate : hostCandidate.split(':').pop());
      const parsed = parsePortValue(lastPart);
      if (parsed !== undefined) {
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

function toSafeId(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9-_]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
}

export class ComposeAdapter implements ServiceAdapter {
  readonly name = 'docker-compose';

  async discover(rootDir: string): Promise<ServiceDefinition[]> {
    const resolvedRoot = path.resolve(rootDir);

    let composeFile: string | null = null;
    for (const candidate of COMPOSE_FILENAMES) {
      const fullPath = path.join(resolvedRoot, candidate);
      if (await fileExists(fullPath)) {
        composeFile = candidate;
        break;
      }
    }

    if (composeFile === null) {
      return [];
    }

    const raw = await readFile(path.join(resolvedRoot, composeFile), 'utf8').catch(() => null);
    if (raw === null) {
      return [];
    }

    let doc: unknown;
    try {
      doc = parseYaml(raw);
    } catch {
      return [];
    }

    const parsed = ComposeFileSchema.safeParse(doc);
    if (!parsed.success || !parsed.data.services) {
      return [];
    }

    const services: ServiceDefinition[] = [];
    for (const [serviceName, serviceDef] of Object.entries(parsed.data.services)) {
      const detectedPort = extractComposeHostPort(serviceDef.ports);
      services.push({
        id: toSafeId(`compose-${serviceName}`),
        name: `compose:${serviceName}`,
        kind: SERVICE_KIND.COMPOSE,
        sourceFile: composeFile,
        command: {
          executable: 'docker',
          args: ['compose', '-f', composeFile, 'up', serviceName],
          cwd: resolvedRoot,
          display: `docker compose -f ${composeFile} up ${serviceName}`,
        },
        ...(detectedPort !== undefined ? { detectedPort } : {}),
      });
    }

    return services;
  }
}
