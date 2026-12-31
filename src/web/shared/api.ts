import { z } from 'zod';
import type { DirectoryListing, ServiceSnapshot } from './types';

const ServiceSnapshotSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['node', 'compose']),
  sourceFile: z.string(),
  commandDisplay: z.string(),
  status: z.enum(['stopped', 'starting', 'running', 'stopping', 'errored']),
  external: z.boolean().optional(),
  pid: z.number().nullable(),
  startedAt: z.number().nullable(),
  exitCode: z.number().nullable(),
  errorMessage: z.string().nullable(),
  detectedPort: z.number().nullable(),
  healthUrl: z.string().nullable(),
  health: z.enum(['unknown', 'healthy', 'unhealthy', 'port_conflict']),
});

const ServicesResponseSchema = z.object({
  workspaceDir: z.string(),
  services: z.array(ServiceSnapshotSchema),
});

const ServiceActionResponseSchema = z.object({
  service: ServiceSnapshotSchema,
});

const DirectoryEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  hasManifest: z.boolean(),
});

const DirectoryListingSchema = z.object({
  currentDir: z.string(),
  parentDir: z.string().nullable(),
  roots: z.array(z.string()),
  directories: z.array(DirectoryEntrySchema),
});

export interface ServicesPayload {
  readonly workspaceDir: string;
  readonly services: ServiceSnapshot[];
}

export async function fetchServices(): Promise<ServicesPayload> {
  const response = await fetch('/api/services');
  if (!response.ok) {
    throw new Error(`Failed to fetch services (${response.status})`);
  }
  const raw: unknown = await response.json();
  return ServicesResponseSchema.parse(raw);
}

export async function runServiceAction(
  serviceId: string,
  action: 'start' | 'stop' | 'restart',
): Promise<ServiceSnapshot> {
  const response = await fetch(`/api/services/${encodeURIComponent(serviceId)}/${action}`, {
    method: 'POST',
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Action ${action} failed (${response.status})`);
  }
  const raw: unknown = await response.json();
  return ServiceActionResponseSchema.parse(raw).service;
}

export async function fetchDirectory(
  targetPath?: string,
  showHidden = false,
): Promise<DirectoryListing> {
  const params = new URLSearchParams();
  if (targetPath && targetPath.trim().length > 0) {
    params.set('path', targetPath.trim());
  }
  if (showHidden) {
    params.set('showHidden', 'true');
  }
  const query = params.toString();
  const response = await fetch(`/api/fs/list${query ? `?${query}` : ''}`);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to list directory (${response.status})`);
  }
  const raw: unknown = await response.json();
  return DirectoryListingSchema.parse(raw);
}

export async function selectWorkspace(targetPath: string): Promise<ServicesPayload> {
  const response = await fetch('/api/workspace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: targetPath }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to switch workspace (${response.status})`);
  }
  const raw: unknown = await response.json();
  return ServicesResponseSchema.parse(raw);
}
