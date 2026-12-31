import { useCallback, useState } from 'react';
import { LogViewer } from './features/logs/LogViewer';
import { useLogStream } from './features/logs/useLogStream';
import { ServiceList } from './features/services/ServiceList';
import { useServices } from './features/services/useServices';
import { FolderPickerDialog } from './features/workspace/FolderPickerDialog';
import type { WorkspacePayload } from './shared/types';

export function App() {
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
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
  } = useServices();

  const handleWorkspaceChange = useCallback(
    (payload: WorkspacePayload) => {
      setSelectedServiceId('');
      applyWorkspace(payload);
    },
    [applyWorkspace],
  );

  const { logsByService, connected, clearLogs } = useLogStream({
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
    await switchWorkspace(targetPath);
    setSelectedServiceId('');
    clearLogs();
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-brand">
          <img
            src="/harnex-logo.svg"
            alt=""
            className="brand-logo"
            width={20}
            height={20}
          />
          <h1>Harnex</h1>
          <button
            type="button"
            className="workspace-picker-btn"
            title={workspaceDir ? `Cambiar carpeta (${workspaceDir})` : 'Seleccionar carpeta'}
            onClick={() => setPickerOpen(true)}
          >
            <span className="workspace-path">
              {workspaceDir || 'Loading workspace...'}
            </span>
            <span className="workspace-picker-label">Cambiar</span>
          </button>
        </div>
        <span className={`connection-pill ${connected ? 'connected' : 'disconnected'}`}>
          {connected ? 'SSE live' : 'SSE disconnected'}
        </span>
      </header>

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
          logsByService={logsByService}
          services={services}
          selectedServiceId={activeServiceId}
          onSelectService={setSelectedServiceId}
          onClear={clearLogs}
        />
      </main>

      <FolderPickerDialog
        open={pickerOpen}
        currentWorkspaceDir={workspaceDir}
        runningCount={runningCount}
        onClose={() => setPickerOpen(false)}
        onSelect={handleSelectWorkspace}
      />
    </div>
  );
}
