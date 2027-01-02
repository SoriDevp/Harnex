import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { LogEntry, ServiceDefinition, ServiceSnapshot } from '../core/types.js';
import { discoverServices } from '../discovery/scanner.js';
import { ProcessManager } from '../process/process-manager.js';
import { findPidByListeningPort } from '../probe/process-port-probe.js';
import { killProcessTree } from '../process/tree-killer.js';
import { listDirectory, validateWorkspaceDir } from '../workspace/fs-browser.js';
import { RecentWorkspacesStore } from '../workspace/recent-store.js';
import {
  clearSessionCookies,
  discoverOpenApiSpec,
  extractEndpointsFromLogs,
  proxyLoopbackRequest,
} from '../openapi/openapi-client.js';
import {
  FsListQuerySchema,
  LogStreamQuerySchema,
  OpenApiProxyRequestSchema,
  OpenApiSpecQuerySchema,
  ServiceIdParamSchema,
  WorkspaceIdParamSchema,
  WorkspaceSelectSchema,
} from './schemas.js';

export interface ServerOptions {
  readonly manager: ProcessManager;
  readonly workspaceDir: string;
  readonly webRootDir: string;
  readonly host?: string;
  readonly port?: number;
  readonly healthIntervalMs?: number;
  readonly discover?: (dir: string) => Promise<ServiceDefinition[]>;
  readonly recentStore?: RecentWorkspacesStore;
  readonly startOnWelcome?: boolean;
}

export interface RunningServer {
  readonly server: http.Server;
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function writeSseEvent(
  res: http.ServerResponse,
  event: string,
  data: unknown,
  id?: number,
): void {
  if (id !== undefined) {
    res.write(`id: ${id}\n`);
  }
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function parseNonNegativeInt(raw: string | null | undefined): number {
  if (!raw) {
    return 0;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return parsed;
}

const MAX_JSON_BODY_BYTES = 16 * 1024;

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new Error('Request body too large');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (raw.length === 0) {
    return null;
  }
  return JSON.parse(raw) as unknown;
}

function errorCodeToHttpStatus(code: string): number {
  switch (code) {
    case 'SERVICE_NOT_FOUND':
      return 404;
    case 'ALREADY_RUNNING':
    case 'NOT_RUNNING':
      return 409;
    default:
      return 500;
  }
}

async function serveStatic(
  res: http.ServerResponse,
  webRootDir: string,
  pathname: string,
): Promise<void> {
  const resolvedRoot = path.resolve(webRootDir);
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = path.resolve(resolvedRoot, relativePath);

  if (!candidate.startsWith(resolvedRoot)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  let filePath = candidate;
  const exists = await stat(filePath)
    .then((s) => s.isFile())
    .catch(() => false);

  if (!exists) {
    if (path.extname(relativePath) !== '') {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    filePath = path.join(resolvedRoot, 'index.html');
  }

  const data = await readFile(filePath).catch(() => null);
  if (data === null) {
    sendJson(res, 404, { error: 'Web UI build not found. Run pnpm run build:web.' });
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
  });
  res.end(data);
}

interface WorkspaceEntry {
  readonly id: string;
  name: string;
  workspaceDir: string;
  readonly manager: ProcessManager;
  readonly owned: boolean;
}

function summarizeWorkspace(entry: WorkspaceEntry) {
  const snapshots = entry.manager.getSnapshots();
  const runningCount = snapshots.filter(
    (item) => item.status === 'running' || item.status === 'starting',
  ).length;
  return {
    id: entry.id,
    name: entry.name,
    workspaceDir: entry.workspaceDir,
    serviceCount: snapshots.length,
    runningCount,
  };
}

export async function createAppServer(options: ServerOptions): Promise<RunningServer> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4321;
  const healthIntervalMs = options.healthIntervalMs ?? 3000;
  const { webRootDir } = options;
  const discover = options.discover ?? discoverServices;
  const recentStore = options.recentStore ?? new RecentWorkspacesStore();
  let startOnWelcome = options.startOnWelcome ?? false;

  let nextWorkspaceSeq = 1;
  const initialId = `ws-${nextWorkspaceSeq++}`;
  const workspaces = new Map<string, WorkspaceEntry>([
    [
      initialId,
      {
        id: initialId,
        name: path.basename(options.workspaceDir) || options.workspaceDir,
        workspaceDir: options.workspaceDir,
        manager: options.manager,
        owned: false,
      },
    ],
  ]);
  let activeWorkspaceId = initialId;

  const resolveWorkspace = (rawId: string | null | undefined): WorkspaceEntry | null => {
    if (!rawId) {
      return workspaces.get(activeWorkspaceId) ?? null;
    }
    const parsed = WorkspaceIdParamSchema.safeParse(rawId);
    if (!parsed.success) {
      return null;
    }
    return workspaces.get(parsed.data) ?? null;
  };

  const listWorkspacesPayload = () => ({
    activeWorkspaceId,
    startOnWelcome,
    workspaces: Array.from(workspaces.values(), summarizeWorkspace),
  });

  const healthTimer = setInterval(() => {
    for (const entry of workspaces.values()) {
      void entry.manager.refreshHealth();
    }
  }, healthIntervalMs);
  healthTimer.unref();

  const sseClients = new Set<http.ServerResponse>();

  const broadcastWorkspace = (
    workspaceId: string,
    workspaceDir: string,
    services: ServiceSnapshot[],
  ): void => {
    for (const client of sseClients) {
      writeSseEvent(client, 'workspace', { workspaceId, workspaceDir, services });
    }
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const method = req.method ?? 'GET';
      const rawUrl = req.url ?? '/';
      const parsedUrl = new URL(rawUrl, `http://${host}`);
      const pathname = parsedUrl.pathname;
      const requestedWorkspaceId = parsedUrl.searchParams.get('workspaceId');

      if (method === 'GET' && pathname === '/api/health') {
        const ws = resolveWorkspace(requestedWorkspaceId);
        sendJson(res, 200, {
          ok: true,
          workspaceId: ws?.id ?? activeWorkspaceId,
          workspaceDir: ws?.workspaceDir ?? options.workspaceDir,
          serviceCount: ws ? ws.manager.getSnapshots().length : 0,
          workspaceCount: workspaces.size,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/workspaces/recent') {
        const recents = await recentStore.list({ filterExisting: true });
        sendJson(res, 200, { recents });
        return;
      }

      if (method === 'DELETE' && pathname === '/api/workspaces/recent') {
        const rawPath = parsedUrl.searchParams.get('path');
        if (!rawPath || rawPath.trim().length === 0) {
          sendJson(res, 400, { error: 'Missing path query parameter' });
          return;
        }
        const recents = await recentStore.remove(rawPath);
        sendJson(res, 200, { recents });
        return;
      }

      if (method === 'GET' && pathname === '/api/workspaces') {
        sendJson(res, 200, listWorkspacesPayload());
        return;
      }

      if (method === 'POST' && pathname === '/api/workspaces') {
        let rawBody: unknown;
        try {
          rawBody = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: 'Invalid JSON request body' });
          return;
        }
        const bodyResult = WorkspaceSelectSchema.safeParse(rawBody);
        if (!bodyResult.success) {
          sendJson(res, 400, { error: 'Invalid workspace path' });
          return;
        }
        const validated = await validateWorkspaceDir(bodyResult.data.path);
        if (!validated.ok) {
          sendJson(res, 404, { error: validated.error.message, code: validated.error.code });
          return;
        }
        const nextDir = validated.value;
        const existing = Array.from(workspaces.values()).find(
          (item) => item.workspaceDir.toLowerCase() === nextDir.toLowerCase(),
        );
        if (existing) {
          activeWorkspaceId = existing.id;
          startOnWelcome = false;
          await recentStore.record(existing.workspaceDir);
          sendJson(res, 200, {
            workspace: {
              id: existing.id,
              name: existing.name,
              workspaceDir: existing.workspaceDir,
              services: existing.manager.getSnapshots(),
            },
            ...listWorkspacesPayload(),
          });
          return;
        }
        const discovered = await discover(nextDir);
        const wsManager = new ProcessManager(discovered);
        const id = `ws-${nextWorkspaceSeq++}`;
        const entry: WorkspaceEntry = {
          id,
          name: path.basename(nextDir) || nextDir,
          workspaceDir: nextDir,
          manager: wsManager,
          owned: true,
        };
        workspaces.set(id, entry);
        activeWorkspaceId = id;
        startOnWelcome = false;
        await recentStore.record(nextDir);
        sendJson(res, 201, {
          workspace: {
            id: entry.id,
            name: entry.name,
            workspaceDir: entry.workspaceDir,
            services: wsManager.getSnapshots(),
          },
          ...listWorkspacesPayload(),
        });
        return;
      }

      const wsDeleteMatch = /^\/api\/workspaces\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && wsDeleteMatch?.[1]) {
        const idResult = WorkspaceIdParamSchema.safeParse(decodeURIComponent(wsDeleteMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid workspace id' });
          return;
        }
        const entry = workspaces.get(idResult.data);
        if (!entry) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        if (workspaces.size <= 1) {
          sendJson(res, 400, { error: 'Cannot close the last open workspace' });
          return;
        }
        await entry.manager.stopAll();
        workspaces.delete(entry.id);
        if (activeWorkspaceId === entry.id) {
          activeWorkspaceId = workspaces.keys().next().value ?? activeWorkspaceId;
        }
        sendJson(res, 200, listWorkspacesPayload());
        return;
      }

      if (method === 'GET' && pathname === '/api/services') {
        const ws = resolveWorkspace(requestedWorkspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        sendJson(res, 200, {
          workspaceId: ws.id,
          workspaceDir: ws.workspaceDir,
          services: ws.manager.getSnapshots(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/fs/list') {
        const queryResult = FsListQuerySchema.safeParse({
          path: parsedUrl.searchParams.get('path') ?? undefined,
          showHidden: parsedUrl.searchParams.get('showHidden') ?? undefined,
        });
        if (!queryResult.success) {
          sendJson(res, 400, { error: 'Invalid directory query parameters' });
          return;
        }
        const ws = resolveWorkspace(requestedWorkspaceId);
        const target = queryResult.data.path ?? ws?.workspaceDir ?? options.workspaceDir;
        const result = await listDirectory(target, {
          showHidden: queryResult.data.showHidden,
        });
        if (!result.ok) {
          sendJson(res, 404, { error: result.error.message, code: result.error.code });
          return;
        }
        sendJson(res, 200, result.value);
        return;
      }

      if (method === 'POST' && pathname === '/api/workspace') {
        const ws = resolveWorkspace(requestedWorkspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        let rawBody: unknown;
        try {
          rawBody = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: 'Invalid JSON request body' });
          return;
        }
        const bodyResult = WorkspaceSelectSchema.safeParse(rawBody);
        if (!bodyResult.success) {
          sendJson(res, 400, { error: 'Invalid workspace path' });
          return;
        }
        const validated = await validateWorkspaceDir(bodyResult.data.path);
        if (!validated.ok) {
          sendJson(res, 404, { error: validated.error.message, code: validated.error.code });
          return;
        }
        const nextDir = validated.value;
        const discovered = await discover(nextDir);
        const services = await ws.manager.replaceServices(discovered);
        ws.workspaceDir = nextDir;
        ws.name = path.basename(nextDir) || nextDir;
        activeWorkspaceId = ws.id;
        startOnWelcome = false;
        await recentStore.record(nextDir);
        broadcastWorkspace(ws.id, ws.workspaceDir, services);
        sendJson(res, 200, { workspaceId: ws.id, workspaceDir: ws.workspaceDir, services });
        return;
      }

      const openapiMatch = /^\/api\/services\/([^/]+)\/openapi$/.exec(pathname);
      if (method === 'GET' && openapiMatch?.[1]) {
        const ws = resolveWorkspace(requestedWorkspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(openapiMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        const snapshotResult = ws.manager.getSnapshot(idResult.data);
        if (!snapshotResult.ok) {
          sendJson(res, 404, { error: snapshotResult.error.message, code: snapshotResult.error.code });
          return;
        }
        const queryResult = OpenApiSpecQuerySchema.safeParse({
          url: parsedUrl.searchParams.get('url') ?? undefined,
        });
        if (!queryResult.success) {
          sendJson(res, 400, { error: 'Invalid OpenAPI query parameters' });
          return;
        }
        const result = await discoverOpenApiSpec(
          snapshotResult.value.detectedPort,
          queryResult.data.url,
        );
        if (!result.ok) {
          if (!queryResult.data.url) {
            const logLines = ws.manager.getLogsSince(0, idResult.data).map((entry) => entry.line);
            const fallback = extractEndpointsFromLogs(snapshotResult.value.detectedPort, logLines);
            if (fallback) {
              sendJson(res, 200, fallback);
              return;
            }
          }
          sendJson(res, result.error.code === 'INVALID_MANIFEST' ? 400 : 404, {
            error: result.error.message,
            code: result.error.code,
          });
          return;
        }
        sendJson(res, 200, result.value);
        return;
      }

      const openapiCookiesMatch = /^\/api\/services\/([^/]+)\/openapi\/cookies$/.exec(pathname);
      if (method === 'DELETE' && openapiCookiesMatch?.[1]) {
        const ws = resolveWorkspace(requestedWorkspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(openapiCookiesMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        clearSessionCookies(`${ws.id}:${idResult.data}`);
        sendJson(res, 200, { cookieCount: 0 });
        return;
      }

      const openapiReqMatch = /^\/api\/services\/([^/]+)\/openapi\/request$/.exec(pathname);
      if (method === 'POST' && openapiReqMatch?.[1]) {
        const ws = resolveWorkspace(requestedWorkspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(openapiReqMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        const snapshotResult = ws.manager.getSnapshot(idResult.data);
        if (!snapshotResult.ok) {
          sendJson(res, 404, { error: snapshotResult.error.message, code: snapshotResult.error.code });
          return;
        }
        let rawBody: unknown;
        try {
          rawBody = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: 'Invalid JSON request body' });
          return;
        }
        const bodyResult = OpenApiProxyRequestSchema.safeParse(rawBody);
        if (!bodyResult.success) {
          sendJson(res, 400, { error: 'Invalid proxy request payload' });
          return;
        }
        const result = await proxyLoopbackRequest({
          ...bodyResult.data,
          sessionKey: `${ws.id}:${idResult.data}`,
        });
        if (!result.ok) {
          sendJson(res, result.error.code === 'INVALID_MANIFEST' ? 400 : 502, {
            error: result.error.message,
            code: result.error.code,
          });
          return;
        }
        sendJson(res, 200, result.value);
        return;
      }

      const freePortMatch = /^\/api\/services\/([^/]+)\/free-port$/.exec(pathname);
      if (method === 'POST' && freePortMatch?.[1]) {
        const ws = resolveWorkspace(requestedWorkspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(freePortMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        const snapshotResult = ws.manager.getSnapshot(idResult.data);
        if (!snapshotResult.ok) {
          sendJson(res, 404, { error: snapshotResult.error.message, code: snapshotResult.error.code });
          return;
        }
        const targetPort = snapshotResult.value.detectedPort;
        if (targetPort === null) {
          sendJson(res, 400, { error: 'El servicio no tiene un puerto detectado' });
          return;
        }
        const ownerPid = await findPidByListeningPort(targetPort);
        if (ownerPid === null) {
          sendJson(res, 404, { error: `No se encontró ningún proceso escuchando en el puerto :${targetPort}` });
          return;
        }
        if (ownerPid === process.pid) {
          sendJson(res, 409, { error: 'No se puede detener el propio proceso de Harnex' });
          return;
        }
        await killProcessTree(ownerPid, 2000);
        ws.manager.logSystem(idResult.data, `Freed port :${targetPort} (stopped pid ${ownerPid})`);
        await ws.manager.refreshHealth();
        const updated = ws.manager.getSnapshot(idResult.data);
        sendJson(res, 200, {
          freedPort: targetPort,
          killedPid: ownerPid,
          service: updated.ok ? updated.value : snapshotResult.value,
        });
        return;
      }

      const actionMatch = /^\/api\/services\/([^/]+)\/(start|stop|restart)$/.exec(pathname);
      if (method === 'POST' && actionMatch?.[1] && actionMatch[2]) {
        const ws = resolveWorkspace(requestedWorkspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(actionMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        const serviceId = idResult.data;
        const action = actionMatch[2];

        const result =
          action === 'start'
            ? ws.manager.start(serviceId)
            : action === 'stop'
              ? await ws.manager.stop(serviceId)
              : await ws.manager.restart(serviceId);

        if (!result.ok) {
          sendJson(res, errorCodeToHttpStatus(result.error.code), {
            error: result.error.message,
            code: result.error.code,
          });
          return;
        }

        sendJson(res, 200, { service: result.value });
        return;
      }

      if (method === 'GET' && pathname === '/api/logs/stream') {
        const lastEventHeader = req.headers['last-event-id'];
        const headerId = Array.isArray(lastEventHeader) ? lastEventHeader[0] : lastEventHeader;
        const sinceRaw = headerId ?? parsedUrl.searchParams.get('sinceId');
        const serviceIdRaw = parsedUrl.searchParams.get('serviceId') ?? undefined;

        const queryResult = LogStreamQuerySchema.safeParse({
          workspaceId: requestedWorkspaceId ?? undefined,
          serviceId: serviceIdRaw,
          sinceId: parseNonNegativeInt(sinceRaw),
        });

        if (!queryResult.success) {
          sendJson(res, 400, { error: 'Invalid stream query parameters' });
          return;
        }

        const { workspaceId, serviceId, sinceId } = queryResult.data;
        const ws = resolveWorkspace(workspaceId);
        if (!ws) {
          sendJson(res, 404, { error: 'Workspace not found' });
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        sseClients.add(res);

        const backlog = ws.manager.getLogsSince(sinceId, serviceId);
        for (const entry of backlog) {
          writeSseEvent(res, 'log', entry, entry.id);
        }

        const onLog = (entry: LogEntry): void => {
          if (serviceId !== undefined && entry.serviceId !== serviceId) {
            return;
          }
          writeSseEvent(res, 'log', entry, entry.id);
        };

        const onState = (snapshot: ServiceSnapshot): void => {
          if (serviceId !== undefined && snapshot.id !== serviceId) {
            return;
          }
          writeSseEvent(res, 'state', snapshot);
        };

        const keepAlive = setInterval(() => {
          res.write(': keep-alive\n\n');
        }, 15000);
        keepAlive.unref();

        ws.manager.on('log', onLog);
        ws.manager.on('state', onState);

        req.once('close', () => {
          clearInterval(keepAlive);
          ws.manager.off('log', onLog);
          ws.manager.off('state', onState);
          sseClients.delete(res);
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'API route not found' });
        return;
      }

      if (method === 'GET') {
        await serveStatic(res, webRootDir, pathname);
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed' });
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Internal server error';
      if (!res.headersSent) {
        sendJson(res, 500, { error: message });
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : requestedPort;
  const url = `http://${host}:${port}`;

  return {
    server,
    url,
    port,
    close: async (): Promise<void> => {
      clearInterval(healthTimer);
      for (const client of sseClients) {
        client.end();
      }
      sseClients.clear();
      const ownedStops = Array.from(workspaces.values())
        .filter((entry) => entry.owned)
        .map((entry) => entry.manager.stopAll());
      await Promise.all(ownedStops);
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
