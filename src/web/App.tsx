import { useState } from 'react';
import { LogViewer } from './features/logs/LogViewer';
import { useLogStream } from './features/logs/useLogStream';
import { ServiceList } from './features/services/ServiceList';
import { useServices } from './features/services/useServices';

export function App() {
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const { workspaceDir, services, loading, error, pendingIds, applySnapshot, trigger } =
    useServices();
  const { logs, connected, clearLogs } = useLogStream({
    onServiceState: applySnapshot,
  });

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-brand">
          <h1>harnex</h1>
          <span className="workspace-path" title={workspaceDir}>
            {workspaceDir || 'Loading workspace...'}
          </span>
        </div>
        <span className={`connection-pill ${connected ? 'connected' : 'disconnected'}`}>
          {connected ? 'SSE live' : 'SSE disconnected'}
        </span>
      </header>

      <main className="workspace-grid">
        <ServiceList
          services={services}
          selectedServiceId={selectedServiceId}
          pendingIds={pendingIds}
          loading={loading}
          error={error}
          onSelect={setSelectedServiceId}
          onAction={(id, action) => {
            void trigger(id, action);
          }}
        />
        <LogViewer
          logs={logs}
          services={services}
          selectedServiceId={selectedServiceId}
          onSelectService={setSelectedServiceId}
          onClear={clearLogs}
        />
      </main>
    </div>
  );
}
