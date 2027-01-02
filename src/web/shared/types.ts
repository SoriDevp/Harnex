export type ServiceKind = 'node' | 'compose';
export type ServiceStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'errored';
export type LogStream = 'stdout' | 'stderr' | 'system';
export type HealthStatus = 'unknown' | 'healthy' | 'unhealthy' | 'port_conflict';

export interface ServiceSnapshot {
  readonly id: string;
  readonly name: string;
  readonly kind: ServiceKind;
  readonly sourceFile: string;
  readonly commandDisplay: string;
  readonly status: ServiceStatus;
  readonly external?: boolean;
  readonly pid: number | null;
  readonly startedAt: number | null;
  readonly exitCode: number | null;
  readonly errorMessage: string | null;
  readonly detectedPort: number | null;
  readonly healthUrl: string | null;
  readonly health: HealthStatus;
}

export interface LogEntry {
  readonly id: number;
  readonly serviceId: string;
  readonly serviceName: string;
  readonly stream: LogStream;
  readonly line: string;
  readonly timestamp: number;
}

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

export interface WorkspacePayload {
  readonly workspaceId?: string;
  readonly workspaceDir: string;
  readonly services: readonly ServiceSnapshot[];
}

export interface WorkspaceTabSummary {
  readonly id: string;
  readonly name: string;
  readonly workspaceDir: string;
  readonly serviceCount: number;
  readonly runningCount: number;
}

export interface WorkspacesListPayload {
  readonly activeWorkspaceId: string;
  readonly startOnWelcome?: boolean;
  readonly workspaces: readonly WorkspaceTabSummary[];
}

export interface RecentWorkspaceEntry {
  readonly path: string;
  readonly name: string;
  readonly parentDir: string;
  readonly lastOpenedAt: number;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface OpenApiParameterSummary {
  readonly name: string;
  readonly in: 'path' | 'query' | 'header';
  readonly required: boolean;
}

export interface OpenApiEndpointSummary {
  readonly method: HttpMethod;
  readonly path: string;
  readonly summary: string;
  readonly parameters: readonly OpenApiParameterSummary[];
}

export interface OpenApiSpecSummary {
  readonly specUrl: string;
  readonly baseUrl: string;
  readonly title: string;
  readonly version: string;
  readonly endpoints: readonly OpenApiEndpointSummary[];
}

export interface ProxyResponsePayload {
  readonly url: string;
  readonly method: HttpMethod;
  readonly status: number;
  readonly statusText: string;
  readonly durationMs: number;
  readonly contentType: string;
  readonly body: string;
  readonly truncated: boolean;
  readonly cookieCount?: number;
}
