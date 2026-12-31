import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractPortHint,
  isAggregateScript,
  isLongRunningScript,
} from '../src/server/discovery/package-json-adapter.js';
import { extractComposeHostPort } from '../src/server/discovery/compose-adapter.js';
import { discoverServices } from '../src/server/discovery/scanner.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'harnex-discovery-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('discovery helpers', () => {
  it('classifies long-running scripts and filters one-shot tasks', () => {
    expect(isLongRunningScript('dev')).toBe(true);
    expect(isLongRunningScript('start:dev')).toBe(true);
    expect(isLongRunningScript('watch:api')).toBe(true);
    expect(isLongRunningScript('build')).toBe(false);
    expect(isLongRunningScript('test')).toBe(false);
    expect(isLongRunningScript('lint')).toBe(false);
  });

  it('extracts port hints from common script flags and env vars', () => {
    expect(extractPortHint('vite --port 5173')).toBe(5173);
    expect(extractPortHint('PORT=3001 node server.js')).toBe(3001);
    expect(extractPortHint('next dev -p 4000')).toBe(4000);
    expect(extractPortHint('node worker.js')).toBeUndefined();
  });

  it('extracts host port from docker compose port entries', () => {
    expect(extractComposeHostPort(['6379:6379'])).toBe(6379);
    expect(extractComposeHostPort(['127.0.0.1:5433:5432/tcp'])).toBe(5433);
    expect(extractComposeHostPort(['${MYSQL_PORT:-3306}:3306'])).toBe(3306);
    expect(extractComposeHostPort([{ target: 3306, published: 3307 }])).toBe(3307);
    expect(extractComposeHostPort(undefined)).toBeUndefined();
  });

  it('detects aggregate scripts only when scoped siblings and aggregator commands exist', () => {
    const monorepoScripts = ['dev', 'dev:api', 'dev:web'];
    expect(
      isAggregateScript('dev', 'concurrently "pnpm dev:api" "pnpm dev:web"', monorepoScripts),
    ).toBe(true);
    expect(
      isAggregateScript('dev', 'pnpm run dev:api & pnpm run dev:web', monorepoScripts),
    ).toBe(true);
    expect(isAggregateScript('dev', 'turbo run dev', monorepoScripts)).toBe(true);
    expect(isAggregateScript('dev', 'pnpm -r --parallel dev', monorepoScripts)).toBe(true);
    expect(isAggregateScript('dev', 'node server.js', monorepoScripts)).toBe(false);
    expect(isAggregateScript('dev', 'vite', ['dev', 'build'])).toBe(false);
    expect(isAggregateScript('dev:api', 'concurrently "a" "b"', monorepoScripts)).toBe(false);
  });
});

describe('discoverServices', () => {
  it('discovers pnpm package scripts and docker-compose services', async () => {
    const root = await makeTempDir();
    await writeFile(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');

    const apiDir = path.join(root, 'api');
    await mkdir(apiDir);
    await writeFile(
      path.join(apiDir, 'package.json'),
      JSON.stringify({
        name: 'demo-api',
        scripts: {
          dev: 'PORT=3333 node index.js',
          build: 'tsc',
          test: 'vitest',
        },
      }),
      'utf8',
    );

    await writeFile(
      path.join(root, 'docker-compose.yml'),
      [
        'services:',
        '  redis:',
        '    image: redis:7-alpine',
        '    ports:',
        '      - "6379:6379"',
      ].join('\n'),
      'utf8',
    );

    const found = await discoverServices(root);
    expect(found).toHaveLength(2);

    const composeService = found.find((s) => s.kind === 'compose');
    const nodeService = found.find((s) => s.kind === 'node');

    expect(composeService?.name).toBe('compose:redis');
    expect(composeService?.detectedPort).toBe(6379);
    expect(nodeService?.name).toBe('demo-api:dev');
    expect(nodeService?.command.display).toBe('pnpm run dev');
    expect(nodeService?.detectedPort).toBe(3333);
  });
});
