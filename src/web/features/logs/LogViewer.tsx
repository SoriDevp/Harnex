import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogEntry, LogStream, ServiceSnapshot } from '../../shared/types';

interface LogViewerProps {
  readonly logs: readonly LogEntry[];
  readonly services: readonly ServiceSnapshot[];
  readonly selectedServiceId: string;
  readonly onSelectService: (serviceId: string) => void;
  readonly onClear: () => void;
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString('en-GB', { hour12: false });
}

export function LogViewer({
  logs,
  services,
  selectedServiceId,
  onSelectService,
  onClear,
}: LogViewerProps) {
  const [streamFilter, setStreamFilter] = useState<'all' | LogStream>('all');
  const [query, setQuery] = useState<string>('');
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const viewerRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (selectedServiceId && entry.serviceId !== selectedServiceId) {
        return false;
      }
      if (streamFilter !== 'all' && entry.stream !== streamFilter) {
        return false;
      }
      if (normalized && !entry.line.toLowerCase().includes(normalized)) {
        return false;
      }
      return true;
    });
  }, [logs, selectedServiceId, streamFilter, query]);

  useEffect(() => {
    if (autoScroll && viewerRef.current) {
      viewerRef.current.scrollTop = viewerRef.current.scrollHeight;
    }
  }, [filteredLogs, autoScroll]);

  return (
    <section className="logs-pane">
      <div className="logs-toolbar">
        <select
          className="select"
          aria-label="Filter by service"
          value={selectedServiceId}
          onChange={(event) => onSelectService(event.target.value)}
        >
          <option value="">All services</option>
          {services.map((service) => (
            <option key={service.id} value={service.id}>
              {service.name}
            </option>
          ))}
        </select>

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

        <button type="button" className="btn" onClick={onClear}>
          Clear
        </button>
      </div>

      <div ref={viewerRef} className="logs-viewer">
        {filteredLogs.length === 0 ? (
          <div className="empty-state">No log lines match the current filters.</div>
        ) : (
          filteredLogs.map((entry) => (
            <div key={entry.id} className="log-line">
              <span className="log-time">{formatTime(entry.timestamp)}</span>
              <span className="log-service" title={entry.serviceName}>
                {entry.serviceName}
              </span>
              <span className={`log-stream log-stream-${entry.stream}`}>
                {entry.stream}
              </span>
              <span className="log-text">{entry.line}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
