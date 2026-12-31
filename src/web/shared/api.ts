import { z } from 'zod';
import type { ServiceSnapshot } from './types';

const ServiceSnapshotSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['node', 'compose']),
  sourceFile: z.string(),
  commandDisplay: z.string(),
  status: z.enum(['stopped', 'starting', 'running', 'stopping', 'errored']),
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
