import { err, ok, type Result } from '../core/result.js';
import type { DomainError } from '../core/types.js';

export const OPENAPI_CANDIDATE_PATHS = [
  '/openapi.json',
  '/docs-json',
  '/api-json',
  '/api/docs-json',
  '/api/openapi.json',
  '/api/api-json',
  '/api/v1/docs-json',
  '/api/v1/openapi.json',
  '/swagger-json',
  '/api/swagger-json',
  '/v3/api-docs',
  '/swagger/v1/swagger.json',
] as const;

const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof ALLOWED_METHODS)[number];

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const DISCOVER_TIMEOUT_MS = 2500;
const PROXY_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 256 * 1024;

export interface OpenApiParameterSummary {
  readonly name: string;
  readonly in: 'path' | 'query' | 'header';
  readonly required: boolean;
}

export interface OpenApiEndpointSummary {
  readonly method: HttpMethod;
  readonly path: string;
  readonly summary: string;
  readonly parameters: readonly OpenApiParameterSummary[];
}

export interface OpenApiSpecSummary {
  readonly specUrl: string;
  readonly baseUrl: string;
  readonly title: string;
  readonly version: string;
  readonly endpoints: readonly OpenApiEndpointSummary[];
}

export interface ProxyRequestInput {
  readonly baseUrl: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface ProxyResponsePayload {
  readonly url: string;
  readonly method: HttpMethod;
  readonly status: number;
  readonly statusText: string;
  readonly durationMs: number;
  readonly contentType: string;
  readonly body: string;
  readonly truncated: boolean;
}

function isLoopbackUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:') {
      return null;
    }
    if (!ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function resolveCandidateUrl(
  port: number | null,
  customSpecUrl?: string,
): Result<string, DomainError> {
  if (customSpecUrl && customSpecUrl.trim().length > 0) {
    const trimmed = customSpecUrl.trim();
    if (trimmed.startsWith('/')) {
      if (port === null) {
        return err({
          code: 'INVALID_MANIFEST',
          message: 'El servicio no tiene un puerto detectado; indica una URL http://127.0.0.1:<puerto>/...',
        });
      }
      const url = `http://127.0.0.1:${port}${trimmed}`;
      return isLoopbackUrl(url)
        ? ok(url)
        : err({ code: 'INVALID_MANIFEST', message: 'La ruta del esquema OpenAPI no es válida' });
    }
    const parsed = isLoopbackUrl(trimmed);
    if (!parsed) {
      return err({
        code: 'INVALID_MANIFEST',
        message: 'Solo se permiten URLs http:// en loopback (127.0.0.1 / localhost)',
      });
    }
    return ok(parsed.toString());
  }

  return err({
    code: 'INVALID_MANIFEST',
    message: 'No se encontró ningún esquema OpenAPI en las rutas estándar',
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseOpenApiDocument(
  rawDoc: unknown,
  specUrl: string,
): Result<OpenApiSpecSummary, DomainError> {
  if (!isRecord(rawDoc)) {
    return err({ code: 'INVALID_MANIFEST', message: 'La respuesta no es un documento JSON válido' });
  }

  const hasVersion =
    typeof rawDoc.openapi === 'string' || typeof rawDoc.swagger === 'string';
  const rawPaths = rawDoc.paths;
  if (!hasVersion || !isRecord(rawPaths)) {
    return err({
      code: 'INVALID_MANIFEST',
      message: 'El JSON recibido no parece un esquema OpenAPI / Swagger válido',
    });
  }

  const info = isRecord(rawDoc.info) ? rawDoc.info : {};
  const title = typeof info.title === 'string' && info.title.trim() ? info.title.trim() : 'API';
  const version = typeof info.version === 'string' ? info.version.trim() : '';

  const specOrigin = new URL(specUrl).origin;
  const endpoints: OpenApiEndpointSummary[] = [];

  for (const [routePath, pathItem] of Object.entries(rawPaths)) {
    if (!isRecord(pathItem)) {
      continue;
    }
    const sharedParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

    for (const methodLower of ALLOWED_METHODS.map((m) => m.toLowerCase())) {
      const operation = pathItem[methodLower];
      if (!isRecord(operation)) {
        continue;
      }
      const method = methodLower.toUpperCase() as HttpMethod;
      const summary =
        typeof operation.summary === 'string' && operation.summary.trim()
          ? operation.summary.trim()
          : typeof operation.operationId === 'string'
            ? operation.operationId.trim()
            : '';

      const opParams = Array.isArray(operation.parameters) ? operation.parameters : [];
      const parameters: OpenApiParameterSummary[] = [];
      const seenParams = new Set<string>();

      for (const candidate of [...sharedParams, ...opParams]) {
        if (!isRecord(candidate)) {
          continue;
        }
        const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
        const location = candidate.in;
        if (
          !name ||
          (location !== 'path' && location !== 'query' && location !== 'header')
        ) {
          continue;
        }
        const key = `${location}:${name}`;
        if (seenParams.has(key)) {
          continue;
        }
        seenParams.add(key);
        parameters.push({
          name,
          in: location,
          required: candidate.required === true || location === 'path',
        });
      }

      endpoints.push({ method, path: routePath, summary, parameters });
    }
  }

  endpoints.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

  return ok({
    specUrl,
    baseUrl: specOrigin,
    title,
    version,
    endpoints,
  });
}

async function fetchJsonWithTimeout(url: string): Promise<unknown> {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(DISCOVER_TIMEOUT_MS),
    redirect: 'manual',
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return await response.json();
}

const NEST_MAPPED_ROUTE_PATTERN = /Mapped \{([^,\s}]+),\s*(GET|POST|PUT|PATCH|DELETE)\}\s+route/i;

export function extractEndpointsFromLogs(
  port: number | null,
  lines: readonly string[],
): OpenApiSpecSummary | null {
  if (port === null) {
    return null;
  }

  const seen = new Set<string>();
  const endpoints: OpenApiEndpointSummary[] = [];

  for (const line of lines) {
    const match = NEST_MAPPED_ROUTE_PATTERN.exec(line);
    if (!match?.[1] || !match[2]) {
      continue;
    }
    const routePath = match[1].startsWith('/') ? match[1] : `/${match[1]}`;
    const method = match[2].toUpperCase() as HttpMethod;
    const key = `${method}:${routePath}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    const parameters: OpenApiParameterSummary[] = [];
    for (const paramMatch of routePath.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g)) {
      if (paramMatch[1]) {
        parameters.push({ name: paramMatch[1], in: 'path', required: true });
      }
    }

    endpoints.push({
      method,
      path: routePath,
      summary: 'Detectada en logs de arranque',
      parameters,
    });
  }

  if (endpoints.length === 0) {
    return null;
  }

  endpoints.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

  return {
    specUrl: `logs://127.0.0.1:${port}`,
    baseUrl: `http://127.0.0.1:${port}`,
    title: 'Rutas detectadas (logs)',
    version: '',
    endpoints,
  };
}

export async function discoverOpenApiSpec(
  port: number | null,
  customSpecUrl?: string,
): Promise<Result<OpenApiSpecSummary, DomainError>> {
  if (customSpecUrl && customSpecUrl.trim().length > 0) {
    const resolved = resolveCandidateUrl(port, customSpecUrl);
    if (!resolved.ok) {
      return resolved;
    }
    try {
      const json = await fetchJsonWithTimeout(resolved.value);
      return parseOpenApiDocument(json, resolved.value);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return err({
        code: 'IO_ERROR',
        message: `No se pudo leer el esquema en ${resolved.value}: ${message}`,
      });
    }
  }

  if (port === null) {
    return err({
      code: 'INVALID_MANIFEST',
      message: 'El servicio no tiene un puerto detectado. Introduce la URL del esquema OpenAPI manualmente.',
    });
  }

  const attempts = await Promise.all(
    OPENAPI_CANDIDATE_PATHS.map(async (candidatePath) => {
      const url = `http://127.0.0.1:${port}${candidatePath}`;
      try {
        const json = await fetchJsonWithTimeout(url);
        const parsed = parseOpenApiDocument(json, url);
        return parsed.ok ? parsed : null;
      } catch {
        return null;
      }
    }),
  );

  const firstMatch = attempts.find((item) => item !== null);
  if (firstMatch) {
    return firstMatch;
  }

  return err({
    code: 'IO_ERROR',
    message: `No se encontró OpenAPI en http://127.0.0.1:${port} (${OPENAPI_CANDIDATE_PATHS.join(', ')}). Puedes indicar una ruta o URL manual.`,
  });
}

export async function proxyLoopbackRequest(
  input: ProxyRequestInput,
): Promise<Result<ProxyResponsePayload, DomainError>> {
  const base = isLoopbackUrl(input.baseUrl);
  if (!base) {
    return err({
      code: 'INVALID_MANIFEST',
      message: 'Solo se permiten peticiones hacia http://127.0.0.1 o localhost',
    });
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(input.path, base.origin);
  } catch {
    return err({ code: 'INVALID_MANIFEST', message: 'La ruta de destino no es válida' });
  }

  if (targetUrl.protocol !== 'http:' || !ALLOWED_LOOPBACK_HOSTS.has(targetUrl.hostname.toLowerCase())) {
    return err({
      code: 'INVALID_MANIFEST',
      message: 'La petición resuelta sale de loopback y ha sido bloqueada',
    });
  }

  const headers: Record<string, string> = {};
  if (input.headers) {
    for (const [key, value] of Object.entries(input.headers)) {
      const trimmedKey = key.trim();
      if (trimmedKey && trimmedKey.toLowerCase() !== 'host') {
        headers[trimmedKey] = value;
      }
    }
  }

  const canHaveBody = input.method !== 'GET' && input.body !== undefined && input.body.length > 0;
  if (canHaveBody && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(targetUrl, {
      method: input.method,
      headers,
      ...(canHaveBody ? { body: input.body } : {}),
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
      redirect: 'manual',
    });
    const durationMs = Date.now() - startedAt;
    const contentType = response.headers.get('content-type') ?? '';
    const buffer = Buffer.from(await response.arrayBuffer());
    const truncated = buffer.byteLength > MAX_RESPONSE_BYTES;
    const slice = truncated ? buffer.subarray(0, MAX_RESPONSE_BYTES) : buffer;

    return ok({
      url: targetUrl.toString(),
      method: input.method,
      status: response.status,
      statusText: response.statusText,
      durationMs,
      contentType,
      body: slice.toString('utf8'),
      truncated,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return err({
      code: 'IO_ERROR',
      message: `Error al contactar ${targetUrl.toString()}: ${message}`,
    });
  }
}
