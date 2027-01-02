import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';
import { err, ok, type Result } from '../core/result.js';
import { RingBuffer } from '../core/ring-buffer.js';
import {
  HEALTH_STATUS,
  LOG_STREAM,
  SERVICE_STATUS,
  type DomainError,
  type HealthStatus,
  type LogEntry,
  type LogStream,
  type ServiceDefinition,
  type ServiceRuntimeState,
  type ServiceSnapshot,
} from '../core/types.js';
import { evaluateServiceHealth } from '../probe/health-probe.js';
import { getRunningComposeServices, stopComposeService } from '../probe/compose-probe.js';
import { findListeningPortsForProcessTrees } from '../probe/process-port-probe.js';
import { killProcessTree } from './tree-killer.js';

export interface ProcessManagerOptions {
  readonly logCapacityPerService?: number;
  readonly stopGraceMs?: number;
}

interface ManagedService {
  readonly definition: ServiceDefinition;
  readonly logs: RingBuffer<LogEntry>;
  state: ServiceRuntimeState;
  health: HealthStatus;
  child: ChildProcess | null;
  externalRunning: boolean;
  detectedPort: number | null;
}

const DEFAULT_LOG_CAPACITY = 2000;
const DEFAULT_STOP_GRACE_MS = 2500;
const ANSI_ESCAPE_PATTERN = /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-?]*[ -/]*[@-~])/g;
const LOG_URL_PORT_PATTERN = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})\b/i;
const LOG_LISTEN_PORT_PATTERN =
  /\b(?:listening|running|started|ready|serving)\s+(?:on|at)\s+(?:https?:\/\/[^\s:]+:|port\s+|:\s*)(\d{2,5})\b/i;
const LOG_EADDRINUSE_PATTERN = /\bEADDRINUSE\b.*?(?::|port\s*[:=]?\s*)(\d{2,5})\b/i;

function stripAnsi(input: string): string {
  return input.replace(ANSI_ESCAPE_PATTERN, '');
}

export function extractPortConflictFromLogLine(line: string): number | undefined {
  const match = LOG_EADDRINUSE_PATTERN.exec(line);
  const raw = match?.[1];
  if (!raw) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 80 && parsed <= 65535 ? parsed : undefined;
}

export function extractPortFromLogLine(line: string): number | undefined {
  const urlMatch = LOG_URL_PORT_PATTERN.exec(line);
  const listenMatch = urlMatch ?? LOG_LISTEN_PORT_PATTERN.exec(line);
  const raw = listenMatch?.[1];
  if (!raw) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 80 && parsed <= 65535 ? parsed : undefined;
}

export class ProcessManager extends EventEmitter {
  private readonly services = new Map<string, ManagedService>();
  private readonly logCapacity: number;
  private readonly stopGraceMs: number;
  private nextLogId = 1;

  constructor(
    definitions: readonly ServiceDefinition[],
    options: ProcessManagerOptions = {},
  ) {
    super();
    this.logCapacity = options.logCapacityPerService ?? DEFAULT_LOG_CAPACITY;
    this.stopGraceMs = options.stopGraceMs ?? DEFAULT_STOP_GRACE_MS;

    for (const definition of definitions) {
      this.services.set(definition.id, {
        definition,
        logs: new RingBuffer<LogEntry>(this.logCapacity),
        state: { status: SERVICE_STATUS.STOPPED, exitCode: null },
        health: HEALTH_STATUS.UNKNOWN,
        child: null,
        externalRunning: false,
        detectedPort: definition.detectedPort ?? null,
      });
    }
  }

  getSnapshots(): ServiceSnapshot[] {
    return Array.from(this.services.values(), (entry) => this.toSnapshot(entry));
  }

  getSnapshot(id: string): Result<ServiceSnapshot, DomainError> {
    const entry = this.services.get(id);
    if (!entry) {
      return err({ code: 'SERVICE_NOT_FOUND', message: `Service not found: ${id}` });
    }
    return ok(this.toSnapshot(entry));
  }

  getLogsSince(sinceId: number, serviceId?: string): LogEntry[] {
    if (serviceId !== undefined) {
      const entry = this.services.get(serviceId);
      return entry ? entry.logs.getSince(sinceId) : [];
    }
    const merged: LogEntry[] = [];
    for (const entry of this.services.values()) {
      merged.push(...entry.logs.getSince(sinceId));
    }
    return merged.sort((a, b) => a.id - b.id);
  }

  async refreshHealth(): Promise<void> {
    const composeGroups = new Map<string, { cwd: string; sourceFile: string; entries: ManagedService[] }>();
    for (const entry of this.services.values()) {
      if (entry.definition.kind === 'compose') {
        const key = `${entry.definition.command.cwd}::${entry.definition.sourceFile}`;
        const existing = composeGroups.get(key);
        if (existing) {
          existing.entries.push(entry);
        } else {
          composeGroups.set(key, {
            cwd: entry.definition.command.cwd,
            sourceFile: entry.definition.sourceFile,
            entries: [entry],
          });
        }
      }
    }

    await Promise.all(
      Array.from(composeGroups.values(), async (group) => {
        const runningSet = await getRunningComposeServices(group.cwd, group.sourceFile);
        for (const entry of group.entries) {
          const composeServiceName = entry.definition.command.args[entry.definition.command.args.length - 1];
          const isRunningExternally =
            entry.child === null &&
            composeServiceName !== undefined &&
            runningSet.has(composeServiceName);
          if (entry.externalRunning !== isRunningExternally) {
            entry.externalRunning = isRunningExternally;
            this.emitStateChange(entry);
          }
        }
      }),
    );

    const pendingPortEntries = Array.from(this.services.values()).filter(
      (entry) =>
        entry.definition.kind === 'node' &&
        entry.detectedPort === null &&
        entry.child?.pid !== undefined,
    );
    if (pendingPortEntries.length > 0) {
      const rootPids = pendingPortEntries
        .map((entry) => entry.child?.pid)
        .filter((pid): pid is number => pid !== undefined);
      const portsByPid = await findListeningPortsForProcessTrees(rootPids);
      for (const entry of pendingPortEntries) {
        const pid = entry.child?.pid;
        if (pid === undefined) {
          continue;
        }
        const foundPort = portsByPid.get(pid);
        if (foundPort !== undefined && entry.detectedPort === null) {
          entry.detectedPort = foundPort;
          this.emitStateChange(entry);
        }
      }
    }

    await Promise.all(
      Array.from(this.services.values(), async (entry) => {
        const effectiveStatus = entry.externalRunning
          ? SERVICE_STATUS.RUNNING
          : entry.state.status;
        const effectiveDef =
          entry.detectedPort !== null && entry.definition.detectedPort === undefined
            ? { ...entry.definition, detectedPort: entry.detectedPort }
            : entry.definition;
        const nextHealth = await evaluateServiceHealth(effectiveDef, effectiveStatus);
        if (entry.health !== nextHealth) {
          entry.health = nextHealth;
          this.emitStateChange(entry);
        }
      }),
    );
  }

  start(id: string): Result<ServiceSnapshot, DomainError> {
    const entry = this.services.get(id);
    if (!entry) {
      return err({ code: 'SERVICE_NOT_FOUND', message: `Service not found: ${id}` });
    }
    if (entry.child !== null) {
      return err({ code: 'ALREADY_RUNNING', message: `Service already running: ${entry.definition.name}` });
    }

    const { executable, args, cwd, display } = entry.definition.command;
    const useShell =
      process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);

    let child: ChildProcess;
    try {
      child = spawn(executable, [...args], {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
        shell: useShell,
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      entry.state = { status: SERVICE_STATUS.ERRORED, exitCode: null, message };
      this.appendLog(entry, LOG_STREAM.SYSTEM, `Failed to start "${display}": ${message}`);
      this.emitStateChange(entry);
      return err({ code: 'SPAWN_FAILED', message });
    }

    const pid = child.pid;
    if (pid === undefined) {
      const message = `Process spawned without PID for ${entry.definition.name}`;
      entry.state = { status: SERVICE_STATUS.ERRORED, exitCode: null, message };
      this.appendLog(entry, LOG_STREAM.SYSTEM, message);
      this.emitStateChange(entry);
      return err({ code: 'SPAWN_FAILED', message });
    }

    const startedAt = Date.now();
    entry.child = child;
    entry.state = { status: SERVICE_STATUS.RUNNING, pid, startedAt };
    this.appendLog(entry, LOG_STREAM.SYSTEM, `Started "${display}" (pid ${pid})`);
    this.emitStateChange(entry);

    this.attachStream(entry, child.stdout, LOG_STREAM.STDOUT);
    this.attachStream(entry, child.stderr, LOG_STREAM.STDERR);

    child.once('error', (error) => {
      entry.child = null;
      entry.state = {
        status: SERVICE_STATUS.ERRORED,
        exitCode: null,
        message: error.message,
      };
      this.appendLog(entry, LOG_STREAM.SYSTEM, `Process error: ${error.message}`);
      this.emitStateChange(entry);
    });

    child.once('close', (code) => {
      const wasStopping = entry.state.status === SERVICE_STATUS.STOPPING;
      entry.child = null;
      if (wasStopping || code === 0 || code === null) {
        entry.state = { status: SERVICE_STATUS.STOPPED, exitCode: code };
        this.appendLog(
          entry,
          LOG_STREAM.SYSTEM,
          `Stopped (exit code ${code === null ? 'signal' : code})`,
        );
      } else {
        entry.state = {
          status: SERVICE_STATUS.ERRORED,
          exitCode: code,
          message: `Exited with code ${code}`,
        };
        this.appendLog(entry, LOG_STREAM.SYSTEM, `Exited with error code ${code}`);
      }
      entry.health = HEALTH_STATUS.UNKNOWN;
      this.emitStateChange(entry);
    });

    return ok(this.toSnapshot(entry));
  }

  async stop(id: string): Promise<Result<ServiceSnapshot, DomainError>> {
    const entry = this.services.get(id);
    if (!entry) {
      return err({ code: 'SERVICE_NOT_FOUND', message: `Service not found: ${id}` });
    }
    const child = entry.child;
    if (child === null || child.pid === undefined) {
      if (entry.definition.kind === 'compose' && entry.externalRunning) {
        const composeServiceName =
          entry.definition.command.args[entry.definition.command.args.length - 1];
        if (composeServiceName) {
          this.appendLog(
            entry,
            LOG_STREAM.SYSTEM,
            `Stopping external compose service "${composeServiceName}"...`,
          );
          const stopped = await stopComposeService(
            entry.definition.command.cwd,
            entry.definition.sourceFile,
            composeServiceName,
          );
          if (!stopped) {
            return err({
              code: 'STOP_FAILED',
              message: `Failed to stop compose service: ${composeServiceName}`,
            });
          }
          entry.externalRunning = false;
          entry.health = HEALTH_STATUS.UNKNOWN;
          this.appendLog(entry, LOG_STREAM.SYSTEM, `Stopped external compose service`);
          this.emitStateChange(entry);
          return ok(this.toSnapshot(entry));
        }
      }
      return err({ code: 'NOT_RUNNING', message: `Service is not running: ${entry.definition.name}` });
    }

    const startedAt =
      entry.state.status === SERVICE_STATUS.RUNNING || entry.state.status === SERVICE_STATUS.STARTING
        ? entry.state.startedAt
        : Date.now();
    entry.state = { status: SERVICE_STATUS.STOPPING, pid: child.pid, startedAt };
    this.appendLog(entry, LOG_STREAM.SYSTEM, `Stopping pid ${child.pid}...`);
    this.emitStateChange(entry);

    await killProcessTree(child.pid, this.stopGraceMs);

    if (entry.child === child) {
      entry.child = null;
      entry.state = { status: SERVICE_STATUS.STOPPED, exitCode: child.exitCode };
      entry.health = HEALTH_STATUS.UNKNOWN;
      this.emitStateChange(entry);
    }

    return ok(this.toSnapshot(entry));
  }

  async restart(id: string): Promise<Result<ServiceSnapshot, DomainError>> {
    const entry = this.services.get(id);
    if (!entry) {
      return err({ code: 'SERVICE_NOT_FOUND', message: `Service not found: ${id}` });
    }
    if (entry.child !== null) {
      await this.stop(id);
    }
    return this.start(id);
  }

  async stopAll(): Promise<void> {
    const activeIds = Array.from(this.services.values())
      .filter((entry) => entry.child !== null)
      .map((entry) => entry.definition.id);

    await Promise.all(activeIds.map((id) => this.stop(id)));
  }

  async replaceServices(definitions: readonly ServiceDefinition[]): Promise<ServiceSnapshot[]> {
    await this.stopAll();
    this.services.clear();
    for (const definition of definitions) {
      this.services.set(definition.id, {
        definition,
        logs: new RingBuffer<LogEntry>(this.logCapacity),
        state: { status: SERVICE_STATUS.STOPPED, exitCode: null },
        health: HEALTH_STATUS.UNKNOWN,
        child: null,
        externalRunning: false,
        detectedPort: definition.detectedPort ?? null,
      });
    }
    return this.getSnapshots();
  }

  private attachStream(
    entry: ManagedService,
    stream: NodeJS.ReadableStream | null,
    channel: LogStream,
  ): void {
    if (!stream) {
      return;
    }
    const rl = readline.createInterface({ input: stream });
    rl.on('line', (line) => {
      this.appendLog(entry, channel, stripAnsi(line));
    });
  }

  private appendLog(entry: ManagedService, stream: LogStream, line: string): void {
    const logEntry: LogEntry = {
      id: this.nextLogId++,
      serviceId: entry.definition.id,
      serviceName: entry.definition.name,
      stream,
      line,
      timestamp: Date.now(),
    };
    entry.logs.push(logEntry);
    this.emit('log', logEntry);

    if (stream === LOG_STREAM.STDOUT || stream === LOG_STREAM.STDERR) {
      const conflictPort = extractPortConflictFromLogLine(line);
      if (conflictPort !== undefined) {
        entry.detectedPort = conflictPort;
        entry.health = HEALTH_STATUS.PORT_CONFLICT;
        this.emitStateChange(entry);
        return;
      }
      if (entry.detectedPort === null) {
        const detected = extractPortFromLogLine(line);
        if (detected !== undefined) {
          entry.detectedPort = detected;
          this.emitStateChange(entry);
        }
      }
    }
  }

  logSystem(id: string, message: string): void {
    const entry = this.services.get(id);
    if (!entry) {
      return;
    }
    this.appendLog(entry, LOG_STREAM.SYSTEM, message);
  }

  private emitStateChange(entry: ManagedService): void {
    this.emit('state', this.toSnapshot(entry));
  }

  private toSnapshot(entry: ManagedService): ServiceSnapshot {
    const { definition, state, health, externalRunning } = entry;
    const isExternal = externalRunning && entry.child === null;
    return {
      id: definition.id,
      name: definition.name,
      kind: definition.kind,
      sourceFile: definition.sourceFile,
      commandDisplay: definition.command.display,
      status: isExternal ? SERVICE_STATUS.RUNNING : state.status,
      ...(isExternal ? { external: true } : {}),
      pid:
        state.status === SERVICE_STATUS.RUNNING ||
        state.status === SERVICE_STATUS.STARTING ||
        state.status === SERVICE_STATUS.STOPPING
          ? state.pid
          : null,
      startedAt:
        state.status === SERVICE_STATUS.RUNNING ||
        state.status === SERVICE_STATUS.STARTING ||
        state.status === SERVICE_STATUS.STOPPING
          ? state.startedAt
          : null,
      exitCode:
        state.status === SERVICE_STATUS.STOPPED || state.status === SERVICE_STATUS.ERRORED
          ? state.exitCode
          : null,
      errorMessage: state.status === SERVICE_STATUS.ERRORED ? state.message : null,
      detectedPort: entry.detectedPort,
      healthUrl: definition.healthUrl ?? null,
      health,
    };
  }
}
