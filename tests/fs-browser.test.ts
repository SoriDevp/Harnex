import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppServer, type RunningServer } from '../src/server/api/server.js';
import { ProcessManager } from '../src/server/process/process-manager.js';
import { listDirectory, validateWorkspaceDir } from '../src/server/workspace/fs-browser.js';

describe('fs-browser', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'harnex-fs-'));
    await mkdir(path.join(tempRoot, 'alpha'));
    await mkdir(path.join(tempRoot, 'beta-project'));
    await writeFile(
      path.join(tempRoot, 'beta-project', 'package.json'),
      JSON.stringify({ name: 'beta', scripts: { dev: 'node index.js' } }),
    );
    await mkdir(path.join(tempRoot, '.hidden'));
    await writeFile(path.join(tempRoot, 'plain-file.txt'), 'hello');
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('lists subdirectories, hides dotfiles by default, and flags manifests', async () => {
    const result = await listDirectory(tempRoot);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.value.currentDir).toBe(path.resolve(tempRoot));
    expect(result.value.directories.map((d) => ({ name: d.name, hasManifest: d.hasManifest }))).toEqual([
      { name: 'alpha', hasManifest: false },
      { name: 'beta-project', hasManifest: true },
    ]);
    expect(result.value.roots.length).toBeGreaterThan(0);
  });

  it('includes hidden folders when showHidden is true', async () => {
    const result = await listDirectory(tempRoot, { showHidden: true });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.value.directories.some((d) => d.name === '.hidden')).toBe(true);
  });

  it('returns error for nonexistent directory', async () => {
    const missing = path.join(tempRoot, 'does-not-exist');
    const result = await listDirectory(missing);
    expect(result.ok).toBe(false);
    const validated = await validateWorkspaceDir(missing);
    expect(validated.ok).toBe(false);
  });
});

describe('workspace HTTP endpoints', () => {
  let tempRoot: string;
  let nextDir: string;
  let running: RunningServer | null = null;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'harnex-ws-'));
    nextDir = path.join(tempRoot, 'next-app');
    await mkdir(nextDir);
    await writeFile(
      path.join(nextDir, 'package.json'),
      JSON.stringify({ name: 'next-app', scripts: { dev: 'node -e "setInterval(() => {}, 1000)"' } }),
    );
    const manager = new ProcessManager([]);
    running = await createAppServer({
      manager,
      workspaceDir: tempRoot,
      webRootDir: tempRoot,
      port: 0,
    });
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('lists directories via GET /api/fs/list', async () => {
    const response = await fetch(
      `${running!.url}/api/fs/list?path=${encodeURIComponent(tempRoot)}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      currentDir: string;
      directories: Array<{ name: string; path: string; hasManifest: boolean }>;
    };
    expect(body.currentDir).toBe(path.resolve(tempRoot));
    expect(body.directories).toEqual([
      { name: 'next-app', path: path.resolve(nextDir), hasManifest: true },
    ]);
  });

  it('switches workspace via POST /api/workspace', async () => {
    const response = await fetch(`${running!.url}/api/workspace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: nextDir }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      workspaceDir: string;
      services: Array<{ name: string }>;
    };
    expect(body.workspaceDir).toBe(path.resolve(nextDir));
    expect(body.services.length).toBe(1);

    const servicesRes = await fetch(`${running!.url}/api/services`);
    const servicesBody = (await servicesRes.json()) as { workspaceDir: string };
    expect(servicesBody.workspaceDir).toBe(path.resolve(nextDir));
  });

  it('rejects invalid workspace path with 400 or 404', async () => {
    const badBody = await fetch(`${running!.url}/api/workspace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '' }),
    });
    expect(badBody.status).toBe(400);

    const missing = await fetch(`${running!.url}/api/workspace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: path.join(tempRoot, 'missing') }),
    });
    expect(missing.status).toBe(404);
  });
});
