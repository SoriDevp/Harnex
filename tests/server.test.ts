import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppServer, type RunningServer } from '../src/server/api/server.js';
import type { ServiceDefinition } from '../src/server/core/types.js';
import { ProcessManager } from '../src/server/process/process-manager.js';

let runningServer: RunningServer | null = null;
let manager: ProcessManager | null = null;

afterEach(async () => {
  if (manager) {
    await manager.stopAll();
    manager = null;
  }
  if (runningServer) {
    await runningServer.close();
    runningServer = null;
  }
});

describe('HTTP + SSE server', () => {
  it('serves health and discovered services on loopback', async () => {
    const def: ServiceDefinition = {
      id: 'echo-svc',
      name: 'demo:echo',
      kind: 'node',
      sourceFile: 'package.json',
      command: {
        executable: process.execPath,
        args: ['-e', 'console.log("hello-sse"); setInterval(() => {}, 1000);'],
        cwd: process.cwd(),
        display: 'node echo',
      },
    };

    manager = new ProcessManager([def], { stopGraceMs: 1000 });
    runningServer = await createAppServer({
      manager,
      workspaceDir: process.cwd(),
      webRootDir: path.join(process.cwd(), 'dist', 'web'),
      host: '127.0.0.1',
      port: 0,
      healthIntervalMs: 60000,
    });

    const healthRes = await fetch(`${runningServer.url}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; serviceCount: number };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.serviceCount).toBe(1);

    const servicesRes = await fetch(`${runningServer.url}/api/services`);
    expect(servicesRes.status).toBe(200);

    const unknownRes = await fetch(`${runningServer.url}/api/services/unknown-id/start`, {
      method: 'POST',
    });
    expect(unknownRes.status).toBe(404);

    const startRes = await fetch(`${runningServer.url}/api/services/echo-svc/start`, {
      method: 'POST',
    });
    expect(startRes.status).toBe(200);

    await new Promise((resolve) => setTimeout(resolve, 250));

    const controller = new AbortController();
    const sseRes = await fetch(`${runningServer.url}/api/logs/stream`, {
      signal: controller.signal,
      headers: { 'Last-Event-ID': '0' },
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = sseRes.body?.getReader();
    let collected = '';
    if (reader) {
      const chunk = await reader.read();
      collected = new TextDecoder().decode(chunk.value);
      controller.abort();
    }
    expect(collected).toContain('event: log');
    expect(collected).toContain('hello-sse');
  });
});
