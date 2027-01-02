import { useCallback, useEffect, useRef, useState } from 'react';
import { LogViewer } from './features/logs/LogViewer';
import { useLogStream } from './features/logs/useLogStream';
import { ServiceList } from './features/services/ServiceList';
import { useServices } from './features/services/useServices';
import { FolderPickerDialog } from './features/workspace/FolderPickerDialog';
import { WelcomeView } from './features/workspace/WelcomeView';
import {
  closeWorkspaceTab,
  fetchRecentWorkspaces,
  fetchWorkspaces,
  openWorkspaceTab,
  removeRecentWorkspace,
} from './shared/api';
import type {
  RecentWorkspaceEntry,
  WorkspacePayload,
  WorkspaceTabSummary,
} from './shared/types';

const ACTIVE_WORKSPACE_STORAGE_KEY = 'harnex.activeWorkspaceId';

function readStoredWorkspaceId(): string {
  try {
    return window.sessionStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeStoredWorkspaceId(workspaceId: string): void {
  try {
    if (workspaceId) {
      window.sessionStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, workspaceId);
    } else {
      window.sessionStorage.removeItem(ACTIVE_WORKSPACE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or restricted context errors.
  }
}

export function App() {
  const [workspaces, setWorkspaces] = useState<readonly WorkspaceTabSummary[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => readStoredWorkspaceId());
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [pickerMode, setPickerMode] = useState<'replace' | 'new-tab' | null>(null);
  const [welcomeActive, setWelcomeActive] = useState<boolean>(false);
  const [recents, setRecents] = useState<RecentWorkspaceEntry[]>([]);
  const [recentsLoading, setRecentsLoading] = useState<boolean>(false);
  const [recentsError, setRecentsError] = useState<string | null>(null);
  const initializedRef = useRef<boolean>(false);

  const loadRecents = useCallback(async () => {
    setRecentsLoading(true);
    setRecentsError(null);
    try {
      const items = await fetchRecentWorkspaces();
      setRecents(items);
    } catch (err) {
      setRecentsError(err instanceof Error ? err.message : 'No se pudieron leer los recientes');
    } finally {
      setRecentsLoading(false);
    }
  }, []);

  const loadWorkspaceTabs = useCallback(async () => {
    try {
      const payload = await fetchWorkspaces();
      setWorkspaces(payload.workspaces);
      setActiveWorkspaceId((prev) => {
        const stored = readStoredWorkspaceId();
        const candidate = prev || stored;
        const resolved =
          candidate && payload.workspaces.some((item) => item.id === candidate)
            ? candidate
            : payload.activeWorkspaceId;
        writeStoredWorkspaceId(resolved);
        return resolved;
      });
      if (!initializedRef.current) {
        initializedRef.current = true;
        if (payload.startOnWelcome) {
          setWelcomeActive(true);
          void loadRecents();
        }
      }
    } catch {
      // Ignore transient poll error; useServices surfaces API issues.
    }
  }, [loadRecents]);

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
    freePort,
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

  const activeRunningServices = services.filter(
    (service) =>
      service.status === 'running' ||
      service.status === 'starting' ||
      service.status === 'stopping',
  );
  const activeServiceId = activeRunningServices.some((service) => service.id === selectedServiceId)
    ? selectedServiceId
    : (activeRunningServices[0]?.id ?? '');

  const runningCount = services.filter(
    (service) => service.status === 'running' || service.status === 'starting',
  ).length;

  const openPathInTab = async (targetPath: string, mode: 'replace' | 'new-tab') => {
    if (mode === 'new-tab') {
      const opened = await openWorkspaceTab(targetPath);
      setWorkspaces(opened.workspaces);
      setActiveWorkspaceId(opened.workspace.id);
      setSelectedServiceId('');
      setWelcomeActive(false);
      applyWorkspace({
        workspaceId: opened.workspace.id,
        workspaceDir: opened.workspace.workspaceDir,
        services: opened.workspace.services,
      });
      void loadRecents();
      return;
    }
    await switchWorkspace(targetPath);
    setSelectedServiceId('');
    setWelcomeActive(false);
    clearLogs();
    void loadWorkspaceTabs();
    void loadRecents();
  };

  const handleSelectWorkspace = async (targetPath: string) => {
    await openPathInTab(targetPath, pickerMode ?? 'new-tab');
  };

  const handleOpenWelcome = () => {
    setWelcomeActive(true);
    void loadRecents();
  };

  const handleOpenRecent = async (targetPath: string) => {
    setRecentsError(null);
    try {
      const isInitialEmptyPlaceholder =
        workspaces.length === 1 && workspaces[0]?.serviceCount === 0 && welcomeActive;
      await openPathInTab(targetPath, isInitialEmptyPlaceholder ? 'replace' : 'new-tab');
    } catch (err) {
      setRecentsError(err instanceof Error ? err.message : 'No se pudo abrir la carpeta');
    }
  };

  const handleRemoveRecent = async (targetPath: string) => {
    try {
      const updated = await removeRecentWorkspace(targetPath);
      setRecents(updated);
    } catch (err) {
      setRecentsError(err instanceof Error ? err.message : 'No se pudo quitar de recientes');
    }
  };

  useEffect(() => {
    if (activeWorkspaceId) {
      writeStoredWorkspaceId(activeWorkspaceId);
    }
  }, [activeWorkspaceId]);

  const handleSwitchTab = (workspaceId: string) => {
    setWelcomeActive(false);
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
              const isActive = !welcomeActive && ws.id === activeWorkspaceId;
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
              className={`workspace-tab-add${welcomeActive ? ' active' : ''}`}
              title="Inicio y recientes"
              aria-label="Abrir inicio y recientes"
              onClick={handleOpenWelcome}
            >
              +
            </button>
          </div>

          <span className={`connection-pill ${connected ? 'connected' : 'disconnected'}`}>
            {connected ? 'SSE live' : 'SSE disconnected'}
          </span>
        </div>

        {!welcomeActive ? (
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
        ) : null}
      </div>

      {welcomeActive ? (
        <WelcomeView
          recents={recents}
          loading={recentsLoading}
          error={recentsError}
          onOpenFolderPicker={() => {
            const isInitialEmptyPlaceholder =
              workspaces.length === 1 && workspaces[0]?.serviceCount === 0;
            setPickerMode(isInitialEmptyPlaceholder ? 'replace' : 'new-tab');
          }}
          onOpenRecent={(targetPath) => void handleOpenRecent(targetPath)}
          onRemoveRecent={(targetPath) => void handleRemoveRecent(targetPath)}
        />
      ) : (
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
            onFreePort={(id, port) => {
              if (window.confirm(`¿Detener el proceso que ocupa el puerto :${port}?`)) {
                void freePort(id);
              }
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
      )}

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
