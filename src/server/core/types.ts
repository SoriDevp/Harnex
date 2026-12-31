export const SERVICE_KIND = {
  NODE: 'node',
  COMPOSE: 'compose',
} as const;

export type ServiceKind = (typeof SERVICE_KIND)[keyof typeof SERVICE_KIND];

export const SERVICE_STATUS = {
  STOPPED: 'stopped',
  STARTING: 'starting',
  RUNNING: 'running',
  STOPPING: 'stopping',
  ERRORED: 'errored',
} as const;

export type ServiceStatus = (typeof SERVICE_STATUS)[keyof typeof SERVICE_STATUS];

export const LOG_STREAM = {
  STDOUT: 'stdout',
  STDERR: 'stderr',
  SYSTEM: 'system',
} as const;

export type LogStream = (typeof LOG_STREAM)[keyof typeof LOG_STREAM];

export const HEALTH_STATUS = {
  UNKNOWN: 'unknown',
  HEALTHY: 'healthy',
  UNHEALTHY: 'unhealthy',
  PORT_CONFLICT: 'port_conflict',
} as const;

export type HealthStatus = (typeof HEALTH_STATUS)[keyof typeof HEALTH_STATUS];

export interface ServiceCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly display: string;
}

export interface ServiceDefinition {
  readonly id: string;
  readonly name: string;
  readonly kind: ServiceKind;
  readonly sourceFile: string;
  readonly command: ServiceCommand;
  readonly detectedPort?: number;
  readonly healthUrl?: string;
}

export type ServiceRuntimeState =
  | { readonly status: 'stopped'; readonly exitCode: number | null }
  | { readonly status: 'starting'; readonly pid: number; readonly startedAt: number }
  | { readonly status: 'running'; readonly pid: number; readonly startedAt: number }
  | { readonly status: 'stopping'; readonly pid: number; readonly startedAt: number }
  | { readonly status: 'errored'; readonly exitCode: number | null; readonly message: string };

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

export interface DomainError {
  readonly code:
    | 'SERVICE_NOT_FOUND'
    | 'ALREADY_RUNNING'
    | 'NOT_RUNNING'
    | 'INVALID_MANIFEST'
    | 'SPAWN_FAILED'
    | 'STOP_FAILED'
    | 'IO_ERROR';
  readonly message: string;
}
