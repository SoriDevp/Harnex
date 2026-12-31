import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { LogEntry, ServiceDefinition, ServiceSnapshot } from '../core/types.js';
import { discoverServices } from '../discovery/scanner.js';
import type { ProcessManager } from '../process/process-manager.js';
import { listDirectory, validateWorkspaceDir } from '../workspace/fs-browser.js';
import {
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

export async function createAppServer(options: ServerOptions): Promise<RunningServer> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4321;
  const healthIntervalMs = options.healthIntervalMs ?? 3000;
  const { manager, webRootDir } = options;
  const discover = options.discover ?? discoverServices;
  let currentWorkspaceDir = options.workspaceDir;

  const healthTimer = setInterval(() => {
    void manager.refreshHealth();
  }, healthIntervalMs);
  healthTimer.unref();

  const sseClients = new Set<http.ServerResponse>();

  const broadcastWorkspace = (workspaceDir: string, services: ServiceSnapshot[]): void => {
    for (const client of sseClients) {
      writeSseEvent(client, 'workspace', { workspaceDir, services });
    }
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      const method = req.method ?? 'GET';
      const rawUrl = req.url ?? '/';
      const parsedUrl = new URL(rawUrl, `http://${host}`);
      const pathname = parsedUrl.pathname;

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          workspaceDir: currentWorkspaceDir,
          serviceCount: manager.getSnapshots().length,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/services') {
        sendJson(res, 200, {
          workspaceDir: currentWorkspaceDir,
          services: manager.getSnapshots(),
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
        const target = queryResult.data.path ?? currentWorkspaceDir;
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
        const services = await manager.replaceServices(discovered);
        currentWorkspaceDir = nextDir;
        broadcastWorkspace(currentWorkspaceDir, services);
        sendJson(res, 200, { workspaceDir: currentWorkspaceDir, services });
        return;
      }

      const openapiMatch = /^\/api\/services\/([^/]+)\/openapi$/.exec(pathname);
      if (method === 'GET' && openapiMatch?.[1]) {
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(openapiMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        const snapshotResult = manager.getSnapshot(idResult.data);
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
            const logLines = manager.getLogsSince(0, idResult.data).map((entry) => entry.line);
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

      const openapiReqMatch = /^\/api\/services\/([^/]+)\/openapi\/request$/.exec(pathname);
      if (method === 'POST' && openapiReqMatch?.[1]) {
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(openapiReqMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        const snapshotResult = manager.getSnapshot(idResult.data);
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
        const result = await proxyLoopbackRequest(bodyResult.data);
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

      const actionMatch = /^\/api\/services\/([^/]+)\/(start|stop|restart)$/.exec(pathname);
      if (method === 'POST' && actionMatch?.[1] && actionMatch[2]) {
        const idResult = ServiceIdParamSchema.safeParse(decodeURIComponent(actionMatch[1]));
        if (!idResult.success) {
          sendJson(res, 400, { error: 'Invalid service id' });
          return;
        }
        const serviceId = idResult.data;
        const action = actionMatch[2];

        const result =
          action === 'start'
            ? manager.start(serviceId)
            : action === 'stop'
              ? await manager.stop(serviceId)
              : await manager.restart(serviceId);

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
          serviceId: serviceIdRaw,
          sinceId: parseNonNegativeInt(sinceRaw),
        });

        if (!queryResult.success) {
          sendJson(res, 400, { error: 'Invalid stream query parameters' });
          return;
        }

        const { serviceId, sinceId } = queryResult.data;

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        sseClients.add(res);

        const backlog = manager.getLogsSince(sinceId, serviceId);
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

        manager.on('log', onLog);
        manager.on('state', onState);

        req.once('close', () => {
          clearInterval(keepAlive);
          manager.off('log', onLog);
          manager.off('state', onState);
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
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
