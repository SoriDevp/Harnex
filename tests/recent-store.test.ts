import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecentWorkspacesStore } from '../src/server/workspace/recent-store.js';

describe('RecentWorkspacesStore', () => {
  let tempRoot: string;
  let storePath: string;
  let projectA: string;
  let projectB: string;
  let projectC: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'harnex-recent-'));
    storePath = path.join(tempRoot, 'config', 'recent-workspaces.json');
    projectA = path.join(tempRoot, 'project-a');
    projectB = path.join(tempRoot, 'project-b');
    projectC = path.join(tempRoot, 'project-c');
    await mkdir(projectA);
    await mkdir(projectB);
    await mkdir(projectC);
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('records, deduplicates, moves reopened project to front, and enforces maxItems', async () => {
    const store = new RecentWorkspacesStore({ filePath: storePath, maxItems: 2 });

    await store.record(projectA);
    await store.record(projectB);
    const reordered = await store.record(projectA);
    expect(reordered.map((item) => item.name)).toEqual(['project-a', 'project-b']);

    const capped = await store.record(projectC);
    expect(capped.map((item) => item.name)).toEqual(['project-c', 'project-a']);
  });

  it('filters deleted directories when filterExisting is true and removes entries', async () => {
    const store = new RecentWorkspacesStore({ filePath: storePath });

    await store.record(projectA);
    await store.record(projectB);
    await rm(projectA, { recursive: true, force: true });

    const existing = await store.list({ filterExisting: true });
    expect(existing.map((item) => item.name)).toEqual(['project-b']);

    const afterRemove = await store.remove(projectB);
    expect(afterRemove.some((item) => item.name === 'project-b')).toBe(false);
    const finalExisting = await store.list({ filterExisting: true });
    expect(finalExisting).toEqual([]);
  });
});
