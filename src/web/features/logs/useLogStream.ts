import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogEntry, ServiceSnapshot } from '../../shared/types';

const MAX_CLIENT_LOGS = 2000;

interface UseLogStreamOptions {
  readonly onServiceState: (snapshot: ServiceSnapshot) => void;
}

export function useLogStream({ onServiceState }: UseLogStreamOptions) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [connected, setConnected] = useState<boolean>(false);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const onStateRef = useRef(onServiceState);
  onStateRef.current = onServiceState;

  useEffect(() => {
    const source = new EventSource('/api/logs/stream');

    source.onopen = () => {
      setConnected(true);
    };

    source.onerror = () => {
      setConnected(false);
    };

    source.addEventListener('log', (event) => {
      if (!(event instanceof MessageEvent)) {
        return;
      }
      try {
        const entry = JSON.parse(String(event.data)) as LogEntry;
        if (seenIdsRef.current.has(entry.id)) {
          return;
        }
        seenIdsRef.current.add(entry.id);
        setLogs((prev) => {
          const next = [...prev, entry];
          if (next.length > MAX_CLIENT_LOGS) {
            return next.slice(next.length - MAX_CLIENT_LOGS);
          }
          return next;
        });
      } catch {
        // Ignore malformed SSE payload.
      }
    });

    source.addEventListener('state', (event) => {
      if (!(event instanceof MessageEvent)) {
        return;
      }
      try {
        const snapshot = JSON.parse(String(event.data)) as ServiceSnapshot;
        onStateRef.current(snapshot);
      } catch {
        // Ignore malformed SSE payload.
      }
    });

    return () => {
      source.close();
      setConnected(false);
    };
  }, []);

  const clearLogs = useCallback(() => {
    seenIdsRef.current.clear();
    setLogs([]);
  }, []);

  return {
    logs,
    connected,
    clearLogs,
  };
}
