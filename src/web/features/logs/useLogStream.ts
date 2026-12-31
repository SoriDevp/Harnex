import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogEntry, ServiceSnapshot, WorkspacePayload } from '../../shared/types';

const MAX_LOGS_PER_SERVICE = 1000;

export type LogsByService = Record<string, LogEntry[]>;

interface UseLogStreamOptions {
  readonly workspaceId?: string;
  readonly onServiceState: (snapshot: ServiceSnapshot) => void;
  readonly onWorkspaceChange?: (payload: WorkspacePayload) => void;
}

export function useLogStream({
  workspaceId,
  onServiceState,
  onWorkspaceChange,
}: UseLogStreamOptions) {
  const [logsByService, setLogsByService] = useState<LogsByService>({});
  const [connected, setConnected] = useState<boolean>(false);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const onStateRef = useRef(onServiceState);
  onStateRef.current = onServiceState;
  const onWorkspaceRef = useRef(onWorkspaceChange);
  onWorkspaceRef.current = onWorkspaceChange;

  useEffect(() => {
    seenIdsRef.current.clear();
    setLogsByService({});
    const streamUrl = workspaceId
      ? `/api/logs/stream?workspaceId=${encodeURIComponent(workspaceId)}`
      : '/api/logs/stream';
    const source = new EventSource(streamUrl);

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
        setLogsByService((prev) => {
          const current = prev[entry.serviceId] ?? [];
          const next = [...current, entry];
          const trimmed =
            next.length > MAX_LOGS_PER_SERVICE
              ? next.slice(next.length - MAX_LOGS_PER_SERVICE)
              : next;
          return {
            ...prev,
            [entry.serviceId]: trimmed,
          };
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

    source.addEventListener('workspace', (event) => {
      if (!(event instanceof MessageEvent)) {
        return;
      }
      try {
        const payload = JSON.parse(String(event.data)) as WorkspacePayload;
        if (workspaceId && payload.workspaceId && payload.workspaceId !== workspaceId) {
          return;
        }
        seenIdsRef.current.clear();
        setLogsByService({});
        onWorkspaceRef.current?.(payload);
      } catch {
        // Ignore malformed SSE payload.
      }
    });

    return () => {
      source.close();
      setConnected(false);
    };
  }, [workspaceId]);

  const clearLogs = useCallback((serviceId?: string) => {
    if (!serviceId) {
      seenIdsRef.current.clear();
      setLogsByService({});
      return;
    }
    setLogsByService((prev) => {
      const removed = prev[serviceId];
      if (!removed || removed.length === 0) {
        return prev;
      }
      for (const entry of removed) {
        seenIdsRef.current.delete(entry.id);
      }
      const next = { ...prev };
      delete next[serviceId];
      return next;
    });
  }, []);

  return {
    logsByService,
    connected,
    clearLogs,
  };
}
