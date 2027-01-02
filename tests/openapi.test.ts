import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearSessionCookies,
  discoverOpenApiSpec,
  extractEndpointsFromLogs,
  parseOpenApiDocument,
  proxyLoopbackRequest,
} from '../src/server/openapi/openapi-client.js';

let mockServer: http.Server | null = null;

afterEach(async () => {
  if (mockServer) {
    await new Promise<void>((resolve) => mockServer?.close(() => resolve()));
    mockServer = null;
  }
});

describe('openapi-client', () => {
  it('parses OpenAPI 3 documents and skips unsupported methods', () => {
    const result = parseOpenApiDocument(
      {
        openapi: '3.1.0',
        info: { title: 'Demo API', version: '1.2.0' },
        paths: {
          '/users/{id}': {
            parameters: [{ name: 'id', in: 'path', required: true }],
            get: { summary: 'Get user' },
            options: { summary: 'Ignored' },
          },
          '/users': {
            post: { summary: 'Create user' },
          },
        },
      },
      'http://127.0.0.1:4100/docs-json',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.title).toBe('Demo API');
    expect(result.value.version).toBe('1.2.0');
    expect(result.value.baseUrl).toBe('http://127.0.0.1:4100');
    expect(result.value.endpoints).toEqual([
      { method: 'POST', path: '/users', summary: 'Create user', parameters: [] },
      {
        method: 'GET',
        path: '/users/{id}',
        summary: 'Get user',
        parameters: [{ name: 'id', in: 'path', required: true }],
      },
    ]);
  });

  it('auto-discovers /docs-json and supports custom relative spec path', async () => {
    mockServer = http.createServer((req, res) => {
      if (req.url === '/docs-json' || req.url === '/custom/openapi.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            openapi: '3.0.3',
            info: { title: 'Local Service', version: '0.1.0' },
            paths: {
              '/ping': { get: { summary: 'Ping' } },
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => mockServer!.listen(0, '127.0.0.1', resolve));
    const address = mockServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP address');
    }

    const auto = await discoverOpenApiSpec(address.port);
    expect(auto.ok).toBe(true);
    if (auto.ok) {
      expect(auto.value.specUrl).toBe(`http://127.0.0.1:${address.port}/docs-json`);
      expect(auto.value.endpoints).toHaveLength(1);
    }

    const custom = await discoverOpenApiSpec(address.port, '/custom/openapi.json');
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.value.specUrl).toBe(`http://127.0.0.1:${address.port}/custom/openapi.json`);
    }
  });

  it('proxies loopback requests and rejects external hosts', async () => {
    mockServer = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, method: req.method, path: req.url }));
    });
    await new Promise<void>((resolve) => mockServer!.listen(0, '127.0.0.1', resolve));
    const address = mockServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP address');
    }

    const allowed = await proxyLoopbackRequest({
      baseUrl: `http://127.0.0.1:${address.port}`,
      method: 'GET',
      path: '/ping?check=1',
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.value.status).toBe(200);
      expect(JSON.parse(allowed.value.body)).toEqual({
        ok: true,
        method: 'GET',
        path: '/ping?check=1',
      });
    }

    const blocked = await proxyLoopbackRequest({
      baseUrl: 'http://example.com',
      method: 'GET',
      path: '/',
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.code).toBe('INVALID_MANIFEST');
    }
  });

  it('extracts NestJS mapped routes from logs as a fallback', () => {
    const spec = extractEndpointsFromLogs(3001, [
      '[Nest] 29688 - 31/12/2026 [RouterExplorer] Mapped {/admin/users, GET} route +0ms',
      '[Nest] 29688 - 31/12/2026 [RouterExplorer] Mapped {/admin/users/:id, PATCH} route +1ms',
      '[Nest] 29688 - 31/12/2026 [RouterExplorer] Mapped {/admin/users, GET} route +0ms',
    ]);
    expect(spec).not.toBeNull();
    expect(spec?.baseUrl).toBe('http://127.0.0.1:3001');
    expect(spec?.endpoints).toEqual([
      {
        method: 'GET',
        path: '/admin/users',
        summary: 'Detectada en logs de arranque',
        parameters: [],
      },
      {
        method: 'PATCH',
        path: '/admin/users/:id',
        summary: 'Detectada en logs de arranque',
        parameters: [{ name: 'id', in: 'path', required: true }],
      },
    ]);
  });

  it('stores Set-Cookie per session, forwards Cookie header, and clears on logout or reset', async () => {
    mockServer = http.createServer((req, res) => {
      if (req.url === '/login') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': ['sid=abc123; HttpOnly; Path=/'],
        });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === '/me') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ cookie: req.headers.cookie ?? null }));
        return;
      }
      if (req.url === '/logout') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': ['sid=; Max-Age=0; Path=/'],
        });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockServer!.listen(0, '127.0.0.1', resolve));
    const address = mockServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP address');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const sessionKey = 'ws-test:api';
    clearSessionCookies(sessionKey);

    const loginRes = await proxyLoopbackRequest({
      baseUrl,
      method: 'POST',
      path: '/login',
      sessionKey,
    });
    expect(loginRes.ok).toBe(true);
    if (loginRes.ok) {
      expect(loginRes.value.cookieCount).toBe(1);
    }

    const meRes = await proxyLoopbackRequest({
      baseUrl,
      method: 'GET',
      path: '/me',
      sessionKey,
    });
    expect(meRes.ok).toBe(true);
    if (meRes.ok) {
      expect(JSON.parse(meRes.value.body)).toEqual({ cookie: 'sid=abc123' });
    }

    const logoutRes = await proxyLoopbackRequest({
      baseUrl,
      method: 'POST',
      path: '/logout',
      sessionKey,
    });
    expect(logoutRes.ok).toBe(true);
    if (logoutRes.ok) {
      expect(logoutRes.value.cookieCount).toBe(0);
    }

    const meAfterLogout = await proxyLoopbackRequest({
      baseUrl,
      method: 'GET',
      path: '/me',
      sessionKey,
    });
    expect(meAfterLogout.ok).toBe(true);
    if (meAfterLogout.ok) {
      expect(JSON.parse(meAfterLogout.value.body)).toEqual({ cookie: null });
    }
  });
});
