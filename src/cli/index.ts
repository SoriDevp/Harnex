#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliArgsSchema } from '../server/api/schemas.js';
import { createAppServer } from '../server/api/server.js';
import { discoverServices } from '../server/discovery/scanner.js';
import { ProcessManager } from '../server/process/process-manager.js';
import { RecentWorkspacesStore } from '../server/workspace/recent-store.js';

function printHelp(): void {
  const lines = [
    'harnex - zero-config local dev orchestrator and live log observer',
    '',
    'Usage:',
    '  harnex [path] [options]',
    '',
    'Options:',
    '  --port <number>   Port to bind on 127.0.0.1 (default: 4321)',
    '  --no-open         Do not open the browser automatically',
    '  --help            Show this help message',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function parseArgs(argv: readonly string[]): {
  targetDir: string;
  hasExplicitPath: boolean;
  port: number;
  openBrowser: boolean;
} {
  let targetDir = process.cwd();
  let hasExplicitPath = false;
  let port = 4321;
  let openBrowser = true;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) {
      continue;
    }
    if (token === '--help' || token === '-h') {
      printHelp();
      process.exit(0);
    }
    if (token === '--no-open') {
      openBrowser = false;
      continue;
    }
    if (token === '--port' || token === '-p') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('Missing value for --port');
      }
      port = Number.parseInt(value, 10);
      i += 1;
      continue;
    }
    if (token.startsWith('--port=')) {
      port = Number.parseInt(token.slice('--port='.length), 10);
      continue;
    }
    if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    }
    targetDir = path.resolve(token);
    hasExplicitPath = true;
  }

  return { ...CliArgsSchema.parse({ targetDir, port, openBrowser }), hasExplicitPath };
}

function openInBrowser(url: string): void {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    return;
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(cmd, [url], { stdio: 'ignore', detached: true }).unref();
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const dirInfo = await stat(args.targetDir).catch(() => null);
  if (!dirInfo || !dirInfo.isDirectory()) {
    throw new Error(`Directory not found: ${args.targetDir}`);
  }

  const services = args.hasExplicitPath ? await discoverServices(args.targetDir) : [];
  const manager = new ProcessManager(services);
  const recentStore = new RecentWorkspacesStore();
  if (args.hasExplicitPath) {
    await recentStore.record(args.targetDir);
  }

  const currentFile = fileURLToPath(import.meta.url);
  const webRootDir = path.resolve(path.dirname(currentFile), '..', 'web');

  const app = await createAppServer({
    manager,
    workspaceDir: args.targetDir,
    webRootDir,
    host: '127.0.0.1',
    port: args.port,
    recentStore,
    startOnWelcome: !args.hasExplicitPath,
  });

  process.stdout.write(`harnex listening at ${app.url}\n`);
  process.stdout.write(`workspace: ${args.targetDir}\n`);
  process.stdout.write(`discovered services: ${services.length}\n`);

  if (args.openBrowser) {
    openInBrowser(app.url);
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    process.stdout.write(`\nReceived ${signal}, stopping managed processes...\n`);
    await manager.stopAll();
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`harnex error: ${message}\n`);
  process.exit(1);
});
