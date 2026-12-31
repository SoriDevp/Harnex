import { describe, expect, it } from 'vitest';
import type { ServiceDefinition } from '../src/server/core/types.js';
import { ProcessManager } from '../src/server/process/process-manager.js';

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
});
