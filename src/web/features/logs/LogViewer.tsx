import { useEffect, useMemo, useRef, useState } from 'react';
import { EndpointTester } from '../endpoints/EndpointTester';
import type { LogEntry, LogStream, ServiceSnapshot } from '../../shared/types';
import type { LogsByService } from './useLogStream';

interface LogViewerProps {
  readonly workspaceId?: string;
  readonly logsByService: LogsByService;
  readonly services: readonly ServiceSnapshot[];
  readonly selectedServiceId: string;
  readonly onSelectService: (serviceId: string) => void;
  readonly onClear: (serviceId: string) => void;
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString('en-GB', { hour12: false });
}

export function LogViewer({
  workspaceId,
  logsByService,
  services,
  selectedServiceId,
  onSelectService,
  onClear,
}: LogViewerProps) {
  const [streamFilter, setStreamFilter] = useState<'all' | LogStream>('all');
  const [query, setQuery] = useState<string>('');
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<'logs' | 'endpoints'>('logs');
  const viewerRef = useRef<HTMLDivElement | null>(null);

  const activeServices = useMemo(
    () =>
      services.filter(
        (service) =>
          service.status === 'running' ||
          service.status === 'starting' ||
          service.status === 'stopping',
      ),
    [services],
  );

  const activeServiceId = activeServices.some((service) => service.id === selectedServiceId)
    ? selectedServiceId
    : (activeServices[0]?.id ?? '');
  const activeService = useMemo(
    () => activeServices.find((service) => service.id === activeServiceId) ?? null,
    [activeServices, activeServiceId],
  );
  const activeLogs: readonly LogEntry[] = activeServiceId
    ? (logsByService[activeServiceId] ?? [])
    : [];

  const filteredLogs = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return activeLogs.filter((entry) => {
      if (streamFilter !== 'all' && entry.stream !== streamFilter) {
        return false;
      }
      if (normalized && !entry.line.toLowerCase().includes(normalized)) {
        return false;
      }
      return true;
    });
  }, [activeLogs, streamFilter, query]);

  useEffect(() => {
    if (autoScroll && viewerRef.current) {
      viewerRef.current.scrollTop = viewerRef.current.scrollHeight;
    }
  }, [filteredLogs, autoScroll, activeServiceId]);

  return (
    <section className="logs-pane">
      <div className="logs-tabs" role="tablist" aria-label="Service logs">
        {activeServices.length === 0 ? (
          <span className="logs-tabs-empty">Sin servicios activos</span>
        ) : (
          activeServices.map((service) => {
            const isActive = service.id === activeServiceId;
            const count = logsByService[service.id]?.length ?? 0;
            return (
              <button
                key={service.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`log-tab${isActive ? ' active' : ''}`}
                title={service.name}
                onClick={() => onSelectService(service.id)}
              >
                <span className={`log-tab-dot ${service.status}`} aria-hidden="true" />
                <span className="log-tab-name">{service.name}</span>
                {count > 0 ? <span className="log-tab-count">{count}</span> : null}
              </button>
            );
          })
        )}
      </div>

      <div className="logs-toolbar">
        <div className="view-mode-toggle" role="group" aria-label="Vista del servicio">
          <button
            type="button"
            className={`btn${viewMode === 'logs' ? ' btn-primary' : ''}`}
            onClick={() => setViewMode('logs')}
          >
            Logs
          </button>
          <button
            type="button"
            className={`btn${viewMode === 'endpoints' ? ' btn-primary' : ''}`}
            onClick={() => setViewMode('endpoints')}
          >
            Endpoints
          </button>
        </div>

        {viewMode === 'logs' ? (
          <>
            <select
              className="select"
              aria-label="Filter by stream"
              value={streamFilter}
              onChange={(event) => setStreamFilter(event.target.value as 'all' | LogStream)}
            >
              <option value="all">All streams</option>
              <option value="stdout">stdout</option>
              <option value="stderr">stderr</option>
              <option value="system">system</option>
            </select>

            <input
              type="search"
              className="input input-search"
              placeholder="Filter logs..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />

            <button
              type="button"
              className={`btn${autoScroll ? ' btn-primary' : ''}`}
              onClick={() => setAutoScroll((prev) => !prev)}
            >
              Auto-scroll
            </button>

            <button
              type="button"
              className="btn"
              disabled={!activeServiceId || activeLogs.length === 0}
              onClick={() => onClear(activeServiceId)}
            >
              Clear
            </button>
          </>
        ) : null}
      </div>

      {viewMode === 'endpoints' ? (
        <EndpointTester
          workspaceId={workspaceId}
          service={activeService}
          onOpenLogs={() => setViewMode('logs')}
        />
      ) : (
        <div ref={viewerRef} className="logs-viewer" role="tabpanel">
          {!activeServiceId ? (
            <div className="empty-state">Arranca un servicio para ver sus logs.</div>
          ) : filteredLogs.length === 0 ? (
            <div className="empty-state">No log lines match the current filters.</div>
          ) : (
            filteredLogs.map((entry) => (
              <div key={entry.id} className="log-line">
                <span className="log-time">{formatTime(entry.timestamp)}</span>
                <span className={`log-stream log-stream-${entry.stream}`}>
                  {entry.stream}
                </span>
                <span className="log-text">{entry.line}</span>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
