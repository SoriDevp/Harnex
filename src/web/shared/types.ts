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
  readonly workspaceDir: string;
  readonly services: readonly ServiceSnapshot[];
}
