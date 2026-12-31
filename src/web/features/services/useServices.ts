import { useCallback, useEffect, useState } from 'react';
import { fetchServices, runServiceAction } from '../../shared/api';
import type { ServiceSnapshot } from '../../shared/types';

export function useServices() {
  const [workspaceDir, setWorkspaceDir] = useState<string>('');
  const [services, setServices] = useState<ServiceSnapshot[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  const reload = useCallback(async () => {
    try {
      const payload = await fetchServices();
      setWorkspaceDir(payload.workspaceDir);
      setServices(payload.services);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load services');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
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
        const updated = await runServiceAction(serviceId, action);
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
    [applySnapshot],
  );

  return {
    workspaceDir,
    services,
    loading,
    error,
    pendingIds,
    applySnapshot,
    trigger,
    reload,
  };
}
