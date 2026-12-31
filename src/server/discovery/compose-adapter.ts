import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { SERVICE_KIND, type ServiceDefinition } from '../core/types.js';
import type { ServiceAdapter } from './adapter.js';

const ComposeServiceSchema = z
  .object({
    image: z.string().optional(),
    build: z.unknown().optional(),
    ports: z.array(z.union([z.string(), z.number()])).optional(),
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

export function extractComposeHostPort(ports: readonly (string | number)[] | undefined): number | undefined {
  if (!ports || ports.length === 0) {
    return undefined;
  }
  for (const entry of ports) {
    const raw = String(entry).trim();
    const withoutProto = raw.split('/')[0] ?? raw;
    const segments = withoutProto.split(':');
    const hostCandidate =
      segments.length >= 2 ? segments[segments.length - 2] : segments[0];
    if (hostCandidate) {
      const parsed = Number.parseInt(hostCandidate, 10);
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
