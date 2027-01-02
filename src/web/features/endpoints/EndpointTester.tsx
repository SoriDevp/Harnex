import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  clearServiceCookies,
  fetchOpenApiSpec,
  sendOpenApiRequest,
} from '../../shared/api';
import type {
  OpenApiEndpointSummary,
  OpenApiSpecSummary,
  ProxyResponsePayload,
  ServiceSnapshot,
} from '../../shared/types';

interface EndpointTesterProps {
  readonly workspaceId?: string;
  readonly service: ServiceSnapshot | null;
  readonly onOpenLogs: () => void;
}

function formatResponseBody(body: string, contentType: string): string {
  if (contentType.includes('json')) {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body;
    }
  }
  return body;
}

function isLoginEndpoint(endpoint: OpenApiEndpointSummary | null): boolean {
  if (!endpoint || endpoint.method !== 'POST') {
    return false;
  }
  const normalized = endpoint.path.toLowerCase().replace(/\/+$/, '');
  return (
    normalized.endsWith('/login') ||
    normalized.endsWith('/signin') ||
    normalized.includes('/auth/login')
  );
}

function extractTokenFromResponse(body: string, contentType: string): string | null {
  if (!contentType.includes('json')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const nested =
      typeof record.data === 'object' && record.data !== null
        ? (record.data as Record<string, unknown>)
        : null;

    const candidates = [
      record.access_token,
      record.accessToken,
      record.token,
      record.jwt,
      nested?.access_token,
      nested?.accessToken,
      nested?.token,
      nested?.jwt,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function EndpointTester({ workspaceId, service, onOpenLogs }: EndpointTesterProps) {
  const [specUrlInput, setSpecUrlInput] = useState<string>('');
  const [spec, setSpec] = useState<OpenApiSpecSummary | null>(null);
  const [specLoading, setSpecLoading] = useState<boolean>(false);
  const [specError, setSpecError] = useState<string | null>(null);

  const [selectedEndpoint, setSelectedEndpoint] = useState<OpenApiEndpointSummary | null>(null);
  const [requestPath, setRequestPath] = useState<string>('');
  const [bearerToken, setBearerToken] = useState<string>('');
  const [loginEmail, setLoginEmail] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [useRawJson, setUseRawJson] = useState<boolean>(false);
  const [tokenCaptured, setTokenCaptured] = useState<boolean>(false);
  const [cookieCount, setCookieCount] = useState<number>(0);
  const [requestBody, setRequestBody] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [response, setResponse] = useState<ProxyResponsePayload | null>(null);

  const loadSpec = useCallback(
    async (serviceId: string, customUrl?: string) => {
      setSpecLoading(true);
      setSpecError(null);
      try {
        const loaded = await fetchOpenApiSpec(serviceId, customUrl, workspaceId);
        setSpec(loaded);
        setSpecUrlInput(loaded.specUrl);
        const first = loaded.endpoints[0] ?? null;
        setSelectedEndpoint(first);
        setRequestPath(first?.path ?? '');
        setResponse(null);
        setRequestError(null);
      } catch (err) {
        setSpec(null);
        setSelectedEndpoint(null);
        setSpecError(err instanceof Error ? err.message : 'No se pudo cargar el esquema OpenAPI');
      } finally {
        setSpecLoading(false);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    setSpec(null);
    setSpecError(null);
    setSelectedEndpoint(null);
    setRequestPath('');
    setResponse(null);
    setRequestError(null);
    if (
      service &&
      service.kind === 'node' &&
      service.status === 'running' &&
      service.detectedPort !== null
    ) {
      void loadSpec(service.id);
    } else if (
      service &&
      service.kind === 'node' &&
      service.detectedPort !== null
    ) {
      setSpecUrlInput(`http://127.0.0.1:${service.detectedPort}/docs-json`);
    } else {
      setSpecUrlInput('');
    }
  }, [service?.id, service?.kind, service?.status, service?.detectedPort, loadSpec]);

  const handleLoadSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!service) {
      return;
    }
    void loadSpec(service.id, specUrlInput.trim() || undefined);
  };

  const handleSelectEndpoint = (endpoint: OpenApiEndpointSummary) => {
    setSelectedEndpoint(endpoint);
    setRequestPath(endpoint.path);
    setRequestError(null);
    setResponse(null);
    setTokenCaptured(false);
    setUseRawJson(false);
    if (endpoint.method !== 'GET' && !isLoginEndpoint(endpoint) && requestBody.trim().length === 0) {
      setRequestBody('{}');
    }
  };

  const showLoginForm = isLoginEndpoint(selectedEndpoint) && !useRawJson;

  const handleSend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!service || !spec || !selectedEndpoint) {
      return;
    }
    setSending(true);
    setRequestError(null);
    setTokenCaptured(false);
    try {
      const headers: Record<string, string> = {};
      if (bearerToken.trim().length > 0) {
        headers['Authorization'] = bearerToken.trim().startsWith('Bearer ')
          ? bearerToken.trim()
          : `Bearer ${bearerToken.trim()}`;
      }
      const bodyToSend = showLoginForm
        ? JSON.stringify({ email: loginEmail.trim(), password: loginPassword })
        : selectedEndpoint.method !== 'GET' && requestBody.trim().length > 0
          ? requestBody
          : undefined;

      if (!showLoginForm && bodyToSend !== undefined) {
        try {
          JSON.parse(bodyToSend);
        } catch {
          setRequestError(
            'El cuerpo no es JSON válido. Asegúrate de usar comillas dobles en claves y valores (por ejemplo {"email": "a@b.com"}).',
          );
          setSending(false);
          return;
        }
      }

      const result = await sendOpenApiRequest(
        service.id,
        {
          baseUrl: spec.baseUrl,
          method: selectedEndpoint.method,
          path: requestPath.trim() || selectedEndpoint.path,
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          ...(bodyToSend !== undefined ? { body: bodyToSend } : {}),
        },
        workspaceId,
      );
      setResponse(result);
      if (typeof result.cookieCount === 'number') {
        setCookieCount(result.cookieCount);
      }
      if (
        isLoginEndpoint(selectedEndpoint) &&
        result.status >= 200 &&
        result.status < 300
      ) {
        const extracted = extractTokenFromResponse(result.body, result.contentType);
        if (extracted) {
          setBearerToken(extracted);
          setTokenCaptured(true);
        }
      }
    } catch (err) {
      setResponse(null);
      setRequestError(err instanceof Error ? err.message : 'Error al enviar la petición');
    } finally {
      setSending(false);
    }
  };

  if (!service) {
    return <div className="empty-state">Selecciona un servicio para inspeccionar sus endpoints.</div>;
  }

  return (
    <div className="endpoints-pane">
      <form className="endpoints-spec-bar" onSubmit={handleLoadSubmit}>
        <input
          type="text"
          className="input endpoints-spec-input"
          value={specUrlInput}
          onChange={(event) => setSpecUrlInput(event.target.value)}
          placeholder="Ruta o URL OpenAPI (p. ej. /docs-json o http://127.0.0.1:3000/openapi.json)"
          aria-label="URL del esquema OpenAPI"
        />
        <button type="submit" className="btn btn-primary" disabled={specLoading}>
          {specLoading ? 'Buscando...' : 'Detectar / Cargar'}
        </button>
      </form>

      {specError ? <div className="error-banner endpoints-error">{specError}</div> : null}

      {spec ? (
        <div className="endpoints-grid">
          <div className="endpoints-list" role="list" aria-label="Endpoints OpenAPI">
            <div className="endpoints-meta">
              <span>{spec.title}</span>
              {spec.version ? <span className="badge">{spec.version}</span> : null}
              <span className="endpoints-count">{spec.endpoints.length}</span>
            </div>
            {spec.endpoints.length === 0 ? (
              <div className="empty-state">El esquema no contiene rutas compatibles.</div>
            ) : (
              spec.endpoints.map((ep) => {
                const isSelected =
                  selectedEndpoint?.method === ep.method && selectedEndpoint?.path === ep.path;
                return (
                  <button
                    key={`${ep.method}:${ep.path}`}
                    type="button"
                    className={`endpoint-item${isSelected ? ' active' : ''}`}
                    onClick={() => handleSelectEndpoint(ep)}
                  >
                    <span className={`method-badge method-${ep.method.toLowerCase()}`}>
                      {ep.method}
                    </span>
                    <span className="endpoint-path" title={ep.path}>
                      {ep.path}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="endpoints-detail">
            {selectedEndpoint ? (
              <>
                <form className="endpoint-request-form" onSubmit={(e) => void handleSend(e)}>
                  <div className="endpoint-request-row">
                    <span className={`method-badge method-${selectedEndpoint.method.toLowerCase()}`}>
                      {selectedEndpoint.method}
                    </span>
                    <input
                      type="text"
                      className="input endpoint-path-input"
                      value={requestPath}
                      onChange={(event) => setRequestPath(event.target.value)}
                      aria-label="Ruta de la petición"
                    />
                    <button type="submit" className="btn btn-primary" disabled={sending}>
                      {sending ? 'Enviando...' : 'Enviar'}
                    </button>
                  </div>

                  {selectedEndpoint.summary ? (
                    <div className="endpoint-summary">{selectedEndpoint.summary}</div>
                  ) : null}

                  <input
                    type="password"
                    className="input"
                    value={bearerToken}
                    onChange={(event) => setBearerToken(event.target.value)}
                    placeholder="Bearer token opcional (Authorization)"
                    aria-label="Token Bearer opcional"
                  />

                  {isLoginEndpoint(selectedEndpoint) ? (
                    <div className="endpoint-login-box">
                      <div className="endpoint-login-header">
                        <span>Credenciales de acceso</span>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => setUseRawJson((prev) => !prev)}
                        >
                          {useRawJson ? 'Usar formulario' : 'Editar JSON'}
                        </button>
                      </div>
                      {!useRawJson ? (
                        <div className="endpoint-login-fields">
                          <input
                            type="email"
                            className="input"
                            value={loginEmail}
                            onChange={(event) => setLoginEmail(event.target.value)}
                            placeholder="email@ejemplo.com"
                            aria-label="Email de login"
                            autoComplete="username"
                          />
                          <div className="endpoint-password-wrap">
                            <input
                              type={showPassword ? 'text' : 'password'}
                              className="input endpoint-password-input"
                              value={loginPassword}
                              onChange={(event) => setLoginPassword(event.target.value)}
                              placeholder="Contraseña"
                              aria-label="Contraseña de login"
                              autoComplete="current-password"
                            />
                            <button
                              type="button"
                              className="btn endpoint-password-toggle"
                              aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                              aria-pressed={showPassword}
                              onClick={() => setShowPassword((prev) => !prev)}
                            >
                              {showPassword ? 'Ocultar' : 'Ver'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <textarea
                          className="input endpoint-body-input"
                          rows={5}
                          value={requestBody}
                          onChange={(event) => setRequestBody(event.target.value)}
                          placeholder='{"email": "", "password": ""}'
                          aria-label="Cuerpo JSON de la petición"
                        />
                      )}
                    </div>
                  ) : selectedEndpoint.method !== 'GET' ? (
                    <textarea
                      className="input endpoint-body-input"
                      rows={5}
                      value={requestBody}
                      onChange={(event) => setRequestBody(event.target.value)}
                      placeholder='{"key": "value"}'
                      aria-label="Cuerpo JSON de la petición"
                    />
                  ) : null}
                </form>

                {cookieCount > 0 ? (
                  <div className="endpoint-token-notice endpoint-session-row">
                    <span>
                      Sesión activa ({cookieCount}{' '}
                      {cookieCount === 1 ? 'cookie' : 'cookies'} en memoria).
                    </span>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        void clearServiceCookies(service.id, workspaceId).then(() => {
                          setCookieCount(0);
                        });
                      }}
                    >
                      Limpiar cookies
                    </button>
                  </div>
                ) : null}

                {tokenCaptured ? (
                  <div className="endpoint-token-notice">
                    Token capturado en memoria para las próximas peticiones.
                  </div>
                ) : null}

                {requestError ? (
                  <div className="error-banner endpoints-error">{requestError}</div>
                ) : null}

                {response ? (
                  <div className="endpoint-response">
                    <div className="endpoint-response-header">
                      <span
                        className={`badge ${
                          response.status >= 200 && response.status < 300
                            ? 'healthy'
                            : response.status >= 400
                              ? 'unhealthy'
                              : ''
                        }`}
                      >
                        {response.status} {response.statusText}
                      </span>
                      <span className="endpoint-response-meta">{response.durationMs} ms</span>
                      <button type="button" className="btn" onClick={onOpenLogs}>
                        Ver logs
                      </button>
                    </div>
                    <pre className="endpoint-response-body">
                      {formatResponseBody(response.body, response.contentType)}
                    </pre>
                    {response.truncated ? (
                      <div className="endpoint-response-meta">Respuesta truncada a 256 KB.</div>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <div className="empty-state">Elige una ruta para probarla.</div>
            )}
          </div>
        </div>
      ) : !specLoading ? (
        <div className="empty-state">
          Pulsa <strong>Detectar / Cargar</strong> cuando el servicio esté activo o indica su ruta OpenAPI.
        </div>
      ) : null}
    </div>
  );
}
