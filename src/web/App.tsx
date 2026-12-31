import { useCallback, useEffect, useState } from 'react';
import { LogViewer } from './features/logs/LogViewer';
import { useLogStream } from './features/logs/useLogStream';
import { ServiceList } from './features/services/ServiceList';
import { useServices } from './features/services/useServices';
import { FolderPickerDialog } from './features/workspace/FolderPickerDialog';
import { closeWorkspaceTab, fetchWorkspaces, openWorkspaceTab } from './shared/api';
import type { WorkspacePayload, WorkspaceTabSummary } from './shared/types';

export function App() {
  const [workspaces, setWorkspaces] = useState<readonly WorkspaceTabSummary[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [pickerMode, setPickerMode] = useState<'replace' | 'new-tab' | null>(null);

  const loadWorkspaceTabs = useCallback(async () => {
    try {
      const payload = await fetchWorkspaces();
      setWorkspaces(payload.workspaces);
      setActiveWorkspaceId((prev) =>
        prev && payload.workspaces.some((item) => item.id === prev)
          ? prev
          : payload.activeWorkspaceId,
      );
    } catch {
      // Ignore transient poll error; useServices surfaces API issues.
    }
  }, []);

  useEffect(() => {
    void loadWorkspaceTabs();
    const timer = window.setInterval(() => {
      void loadWorkspaceTabs();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadWorkspaceTabs]);

  const {
    workspaceDir,
    services,
    loading,
    error,
    pendingIds,
    applySnapshot,
    applyWorkspace,
    switchWorkspace,
    trigger,
  } = useServices(activeWorkspaceId || undefined);

  const handleWorkspaceChange = useCallback(
    (payload: WorkspacePayload) => {
      setSelectedServiceId('');
      applyWorkspace(payload);
      void loadWorkspaceTabs();
    },
    [applyWorkspace, loadWorkspaceTabs],
  );

  const { logsByService, connected, clearLogs } = useLogStream({
    workspaceId: activeWorkspaceId || undefined,
    onServiceState: applySnapshot,
    onWorkspaceChange: handleWorkspaceChange,
  });

  const activeServiceId =
    services.some((service) => service.id === selectedServiceId)
      ? selectedServiceId
      : (services[0]?.id ?? '');

  const runningCount = services.filter(
    (service) => service.status === 'running' || service.status === 'starting',
  ).length;

  const handleSelectWorkspace = async (targetPath: string) => {
    if (pickerMode === 'new-tab') {
      const opened = await openWorkspaceTab(targetPath);
      setWorkspaces(opened.workspaces);
      setActiveWorkspaceId(opened.workspace.id);
      setSelectedServiceId('');
      applyWorkspace({
        workspaceId: opened.workspace.id,
        workspaceDir: opened.workspace.workspaceDir,
        services: opened.workspace.services,
      });
      return;
    }
    await switchWorkspace(targetPath);
    setSelectedServiceId('');
    clearLogs();
    void loadWorkspaceTabs();
  };

  const handleSwitchTab = (workspaceId: string) => {
    if (workspaceId === activeWorkspaceId) {
      return;
    }
    setActiveWorkspaceId(workspaceId);
    setSelectedServiceId('');
  };

  const handleCloseTab = async (workspaceId: string) => {
    if (workspaces.length <= 1) {
      return;
    }
    const updated = await closeWorkspaceTab(workspaceId);
    setWorkspaces(updated.workspaces);
    if (activeWorkspaceId === workspaceId) {
      setActiveWorkspaceId(updated.activeWorkspaceId);
      setSelectedServiceId('');
    }
  };

  return (
    <div className="app-shell">
      <div className="top-chrome">
        <div className="workspace-tabs" role="tablist" aria-label="Proyectos abiertos">
          <div className="workspace-tabs-brand">
            <img
              src="/harnex-logo.svg"
              alt=""
              className="brand-logo"
              width={18}
              height={18}
            />
            <span>Harnex</span>
          </div>

          <div className="workspace-tabs-list">
            {workspaces.map((ws) => {
              const isActive = ws.id === activeWorkspaceId;
              return (
                <div
                  key={ws.id}
                  className={`workspace-tab${isActive ? ' active' : ''}`}
                  role="tab"
                  aria-selected={isActive}
                  title={ws.workspaceDir}
                >
                  <button
                    type="button"
                    className="workspace-tab-main"
                    onClick={() => handleSwitchTab(ws.id)}
                  >
                    <span
                      className={`log-tab-dot${ws.runningCount > 0 ? ' running' : ''}`}
                      aria-hidden="true"
                    />
                    <span className="workspace-tab-name">{ws.name}</span>
                  </button>
                  {workspaces.length > 1 ? (
                    <button
                      type="button"
                      className="workspace-tab-close"
                      aria-label={`Cerrar ${ws.name}`}
                      onClick={() => void handleCloseTab(ws.id)}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              );
            })}
            <button
              type="button"
              className="workspace-tab-add"
              title="Abrir carpeta en nueva pestaña"
              aria-label="Abrir carpeta en nueva pestaña"
              onClick={() => setPickerMode('new-tab')}
            >
              +
            </button>
          </div>

          <span className={`connection-pill ${connected ? 'connected' : 'disconnected'}`}>
            {connected ? 'SSE live' : 'SSE disconnected'}
          </span>
        </div>

        <header className="topbar">
          <div className="topbar-brand">
            <button
              type="button"
              className="workspace-picker-btn"
              title={workspaceDir ? `Cambiar carpeta (${workspaceDir})` : 'Seleccionar carpeta'}
              onClick={() => setPickerMode('replace')}
            >
              <span className="workspace-path">
                {workspaceDir || 'Loading workspace...'}
              </span>
              <span className="workspace-picker-label">Cambiar</span>
            </button>
          </div>
        </header>
      </div>

      <main className="workspace-grid">
        <ServiceList
          services={services}
          selectedServiceId={activeServiceId}
          pendingIds={pendingIds}
          loading={loading}
          error={error}
          onSelect={setSelectedServiceId}
          onAction={(id, action) => {
            void trigger(id, action);
          }}
        />
        <LogViewer
          workspaceId={activeWorkspaceId || undefined}
          logsByService={logsByService}
          services={services}
          selectedServiceId={activeServiceId}
          onSelectService={setSelectedServiceId}
          onClear={clearLogs}
        />
      </main>

      <FolderPickerDialog
        open={pickerMode !== null}
        currentWorkspaceDir={workspaceDir}
        runningCount={pickerMode === 'replace' ? runningCount : 0}
        onClose={() => setPickerMode(null)}
        onSelect={handleSelectWorkspace}
      />
    </div>
  );
}
