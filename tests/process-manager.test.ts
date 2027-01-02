import { describe, expect, it } from 'vitest';
import type { ServiceDefinition } from '../src/server/core/types.js';
import {
  ProcessManager,
  extractPortConflictFromLogLine,
  extractPortFromLogLine,
} from '../src/server/process/process-manager.js';

function createNodeEchoService(id: string, script: string): ServiceDefinition {
  return {
    id,
    name: `test:${id}`,
    kind: 'node',
    sourceFile: 'inline',
    command: {
      executable: process.execPath,
      args: ['-e', script],
      cwd: process.cwd(),
      display: `node -e "${script}"`,
    },
  };
}

describe('ProcessManager', () => {
  it('returns SERVICE_NOT_FOUND for unknown ids', () => {
    const manager = new ProcessManager([]);
    const result = manager.start('missing');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('SERVICE_NOT_FOUND');
    }
  });

  it('starts a process, captures stdout logs, and stops cleanly', async () => {
    const service = createNodeEchoService(
      'ticker',
      'console.log("booted"); const t = setInterval(() => console.log("tick"), 100);',
    );
    const manager = new ProcessManager([service], { stopGraceMs: 1000 });

    const started = manager.start(service.id);
    expect(started.ok).toBe(true);
    if (!started.ok) {
      return;
    }
    expect(started.value.status).toBe('running');
    expect(started.value.pid).toBeTypeOf('number');

    await new Promise((resolve) => setTimeout(resolve, 350));
    const logs = manager.getLogsSince(0, service.id);
    expect(logs.some((entry) => entry.line.includes('booted'))).toBe(true);

    const stopped = await manager.stop(service.id);
    expect(stopped.ok).toBe(true);
    if (stopped.ok) {
      expect(stopped.value.status).toBe('stopped');
    }
  });

  it('rejects double start for the same running service', async () => {
    const service = createNodeEchoService('sleeper', 'setInterval(() => {}, 1000);');
    const manager = new ProcessManager([service], { stopGraceMs: 1000 });

    const first = manager.start(service.id);
    expect(first.ok).toBe(true);

    const second = manager.start(service.id);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error.code).toBe('ALREADY_RUNNING');
    }

    await manager.stopAll();
  });

  it('strips ANSI escape sequences from process output', async () => {
    const service = createNodeEchoService(
      'ansi',
      'console.log("\\x1b[32m[Nest]\\x1b[39m \\x1b[38;5;3m+0ms\\x1b[39m");',
    );
    const manager = new ProcessManager([service], { stopGraceMs: 1000 });

    const started = manager.start(service.id);
    expect(started.ok).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 350));
    const logs = manager.getLogsSince(0, service.id);
    expect(logs.some((entry) => entry.line === '[Nest] +0ms')).toBe(true);
    expect(logs.every((entry) => !entry.line.includes('\u001b'))).toBe(true);

    await manager.stopAll();
  });

  it('detects runtime port from stdout logs without false positives on DB lines', async () => {
    expect(extractPortFromLogLine('Application is running on: http://localhost:4105')).toBe(4105);
    expect(extractPortFromLogLine('Server listening on port 3000')).toBe(3000);
    expect(extractPortFromLogLine('Connected to mysql on port 3306')).toBeUndefined();
    expect(
      extractPortConflictFromLogLine('Error: listen EADDRINUSE: address already in use :::3001'),
    ).toBe(3001);
    expect(extractPortConflictFromLogLine('port: 3001')).toBeUndefined();

    const service = createNodeEchoService(
      'autoport',
      'console.log("API ready at http://127.0.0.1:4199");',
    );
    const manager = new ProcessManager([service], { stopGraceMs: 1000 });
    const started = manager.start(service.id);
    expect(started.ok).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 350));
    const snapshot = manager.getSnapshot(service.id);
    expect(snapshot.ok).toBe(true);
    if (snapshot.ok) {
      expect(snapshot.value.detectedPort).toBe(4199);
    }

    await manager.stopAll();
  });
});
