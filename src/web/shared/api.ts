import { z } from 'zod';
import type {
  DirectoryListing,
  HttpMethod,
  OpenApiSpecSummary,
  ProxyResponsePayload,
  RecentWorkspaceEntry,
  ServiceSnapshot,
  WorkspacesListPayload,
} from './types';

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
  workspaceId: z.string().optional(),
  workspaceDir: z.string(),
  services: z.array(ServiceSnapshotSchema),
});

const WorkspaceTabSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  workspaceDir: z.string(),
  serviceCount: z.number(),
  runningCount: z.number(),
});

const WorkspacesListSchema = z.object({
  activeWorkspaceId: z.string(),
  startOnWelcome: z.boolean().optional(),
  workspaces: z.array(WorkspaceTabSummarySchema),
});

const RecentWorkspaceEntrySchema = z.object({
  path: z.string(),
  name: z.string(),
  parentDir: z.string(),
  lastOpenedAt: z.number(),
});

const RecentWorkspacesResponseSchema = z.object({
  recents: z.array(RecentWorkspaceEntrySchema),
});

const OpenWorkspaceResponseSchema = z.object({
  workspace: z.object({
    id: z.string(),
    name: z.string(),
    workspaceDir: z.string(),
    services: z.array(ServiceSnapshotSchema),
  }),
  activeWorkspaceId: z.string(),
  workspaces: z.array(WorkspaceTabSummarySchema),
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
  readonly workspaceId?: string;
  readonly workspaceDir: string;
  readonly services: ServiceSnapshot[];
}

function withWorkspaceQuery(basePath: string, workspaceId?: string): string {
  if (!workspaceId) {
    return basePath;
  }
  const separator = basePath.includes('?') ? '&' : '?';
  return `${basePath}${separator}workspaceId=${encodeURIComponent(workspaceId)}`;
}

export async function fetchWorkspaces(): Promise<WorkspacesListPayload> {
  const response = await fetch('/api/workspaces');
  if (!response.ok) {
    throw new Error(`Failed to fetch workspaces (${response.status})`);
  }
  const raw: unknown = await response.json();
  return WorkspacesListSchema.parse(raw);
}

export async function openWorkspaceTab(targetPath: string) {
  const response = await fetch('/api/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: targetPath }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to open workspace (${response.status})`);
  }
  const raw: unknown = await response.json();
  return OpenWorkspaceResponseSchema.parse(raw);
}

export async function closeWorkspaceTab(workspaceId: string): Promise<WorkspacesListPayload> {
  const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to close workspace (${response.status})`);
  }
  const raw: unknown = await response.json();
  return WorkspacesListSchema.parse(raw);
}

export async function fetchRecentWorkspaces(): Promise<RecentWorkspaceEntry[]> {
  const response = await fetch('/api/workspaces/recent');
  if (!response.ok) {
    throw new Error(`Failed to fetch recent workspaces (${response.status})`);
  }
  const raw: unknown = await response.json();
  return RecentWorkspacesResponseSchema.parse(raw).recents;
}

export async function removeRecentWorkspace(targetPath: string): Promise<RecentWorkspaceEntry[]> {
  const response = await fetch(
    `/api/workspaces/recent?path=${encodeURIComponent(targetPath)}`,
    { method: 'DELETE' },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to remove recent workspace (${response.status})`);
  }
  const raw: unknown = await response.json();
  return RecentWorkspacesResponseSchema.parse(raw).recents;
}

export async function fetchServices(workspaceId?: string): Promise<ServicesPayload> {
  const response = await fetch(withWorkspaceQuery('/api/services', workspaceId));
  if (!response.ok) {
    throw new Error(`Failed to fetch services (${response.status})`);
  }
  const raw: unknown = await response.json();
  return ServicesResponseSchema.parse(raw);
}

export async function freeServicePort(
  serviceId: string,
  workspaceId?: string,
): Promise<{ freedPort: number; killedPid: number; service: ServiceSnapshot }> {
  const response = await fetch(
    withWorkspaceQuery(
      `/api/services/${encodeURIComponent(serviceId)}/free-port`,
      workspaceId,
    ),
    { method: 'POST' },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to free port (${response.status})`);
  }
  const raw = (await response.json()) as {
    freedPort: number;
    killedPid: number;
    service: unknown;
  };
  return {
    freedPort: raw.freedPort,
    killedPid: raw.killedPid,
    service: ServiceSnapshotSchema.parse(raw.service),
  };
}

export async function runServiceAction(
  serviceId: string,
  action: 'start' | 'stop' | 'restart',
  workspaceId?: string,
): Promise<ServiceSnapshot> {
  const response = await fetch(
    withWorkspaceQuery(`/api/services/${encodeURIComponent(serviceId)}/${action}`, workspaceId),
    { method: 'POST' },
  );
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

const OpenApiParameterSchema = z.object({
  name: z.string(),
  in: z.enum(['path', 'query', 'header']),
  required: z.boolean(),
});

const OpenApiEndpointSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string(),
  summary: z.string(),
  parameters: z.array(OpenApiParameterSchema),
});

const OpenApiSpecSchema = z.object({
  specUrl: z.string(),
  baseUrl: z.string(),
  title: z.string(),
  version: z.string(),
  endpoints: z.array(OpenApiEndpointSchema),
});

const ProxyResponseSchema = z.object({
  url: z.string(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  status: z.number(),
  statusText: z.string(),
  durationMs: z.number(),
  contentType: z.string(),
  body: z.string(),
  truncated: z.boolean(),
  cookieCount: z.number().optional(),
});

export async function fetchOpenApiSpec(
  serviceId: string,
  customUrl?: string,
  workspaceId?: string,
): Promise<OpenApiSpecSummary> {
  const params = new URLSearchParams();
  if (customUrl && customUrl.trim().length > 0) {
    params.set('url', customUrl.trim());
  }
  if (workspaceId) {
    params.set('workspaceId', workspaceId);
  }
  const query = params.toString();
  const response = await fetch(
    `/api/services/${encodeURIComponent(serviceId)}/openapi${query ? `?${query}` : ''}`,
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to load OpenAPI spec (${response.status})`);
  }
  const raw: unknown = await response.json();
  return OpenApiSpecSchema.parse(raw);
}

export async function sendOpenApiRequest(
  serviceId: string,
  payload: {
    baseUrl: string;
    method: HttpMethod;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
  workspaceId?: string,
): Promise<ProxyResponsePayload> {
  const response = await fetch(
    withWorkspaceQuery(`/api/services/${encodeURIComponent(serviceId)}/openapi/request`, workspaceId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Request failed (${response.status})`);
  }
  const raw: unknown = await response.json();
  return ProxyResponseSchema.parse(raw);
}

export async function clearServiceCookies(
  serviceId: string,
  workspaceId?: string,
): Promise<void> {
  const response = await fetch(
    withWorkspaceQuery(
      `/api/services/${encodeURIComponent(serviceId)}/openapi/cookies`,
      workspaceId,
    ),
    { method: 'DELETE' },
  );
  if (!response.ok) {
    throw new Error(`Failed to clear cookies (${response.status})`);
  }
}

export async function selectWorkspace(
  targetPath: string,
  workspaceId?: string,
): Promise<ServicesPayload> {
  const response = await fetch(withWorkspaceQuery('/api/workspace', workspaceId), {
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
