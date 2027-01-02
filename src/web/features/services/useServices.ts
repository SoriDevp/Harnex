import { useCallback, useEffect, useState } from 'react';
import {
  fetchServices,
  freeServicePort,
  runServiceAction,
  selectWorkspace,
} from '../../shared/api';
import type { ServiceSnapshot, WorkspacePayload } from '../../shared/types';

export function useServices(workspaceId?: string) {
  const [workspaceDir, setWorkspaceDir] = useState<string>('');
  const [services, setServices] = useState<ServiceSnapshot[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  const reload = useCallback(async () => {
    try {
      const payload = await fetchServices(workspaceId);
      setWorkspaceDir(payload.workspaceDir);
      setServices(payload.services);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load services');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    setLoading(true);
    void reload();
    const timer = window.setInterval(() => {
      void reload();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const applySnapshot = useCallback((snapshot: ServiceSnapshot) => {
    setServices((prev) => {
      const exists = prev.some((item) => item.id === snapshot.id);
      if (!exists) {
        return [...prev, snapshot];
      }
      return prev.map((item) => (item.id === snapshot.id ? snapshot : item));
    });
  }, []);

  const trigger = useCallback(
    async (serviceId: string, action: 'start' | 'stop' | 'restart') => {
      setPendingIds((prev) => new Set(prev).add(serviceId));
      setError(null);
      try {
        const updated = await runServiceAction(serviceId, action, workspaceId);
        applySnapshot(updated);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Action failed');
      } finally {
        setPendingIds((prev) => {
          const next = new Set(prev);
          next.delete(serviceId);
          return next;
        });
      }
    },
    [applySnapshot, workspaceId],
  );

  const applyWorkspace = useCallback((payload: WorkspacePayload) => {
    setWorkspaceDir(payload.workspaceDir);
    setServices([...payload.services]);
    setError(null);
    setPendingIds(new Set());
  }, []);

  const switchWorkspace = useCallback(
    async (targetPath: string) => {
      const payload = await selectWorkspace(targetPath, workspaceId);
      applyWorkspace(payload);
    },
    [applyWorkspace, workspaceId],
  );

  const freePort = useCallback(
    async (serviceId: string) => {
      setPendingIds((prev) => new Set(prev).add(serviceId));
      setError(null);
      try {
        const result = await freeServicePort(serviceId, workspaceId);
        applySnapshot(result.service);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo liberar el puerto');
      } finally {
        setPendingIds((prev) => {
          const next = new Set(prev);
          next.delete(serviceId);
          return next;
        });
      }
    },
    [applySnapshot, workspaceId],
  );

  return {
    workspaceDir,
    services,
    loading,
    error,
    pendingIds,
    applySnapshot,
    applyWorkspace,
    switchWorkspace,
    trigger,
    freePort,
    reload,
  };
}
