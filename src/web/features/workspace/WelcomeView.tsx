import type { RecentWorkspaceEntry } from '../../shared/types';

interface WelcomeViewProps {
  readonly recents: readonly RecentWorkspaceEntry[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onOpenFolderPicker: () => void;
  readonly onOpenRecent: (targetPath: string) => void;
  readonly onRemoveRecent: (targetPath: string) => void;
}

export function WelcomeView({
  recents,
  loading,
  error,
  onOpenFolderPicker,
  onOpenRecent,
  onRemoveRecent,
}: WelcomeViewProps) {
  return (
    <main className="welcome-view">
      <div className="welcome-container">
        <div className="welcome-header">
          <img
            src="/harnex-logo.svg"
            alt=""
            width={40}
            height={40}
            className="welcome-logo"
          />
          <div>
            <h2>Harnex</h2>
            <p className="welcome-subtitle">
              Orquestador local sin configuración para proyectos multiservicio.
            </p>
          </div>
        </div>

        {error ? <div className="error-banner welcome-error">{error}</div> : null}

        <div className="welcome-sections">
          <section className="welcome-section">
            <h3>Inicio</h3>
            <button
              type="button"
              className="welcome-action-btn"
              onClick={onOpenFolderPicker}
            >
              <span className="welcome-action-icon" aria-hidden="true">+</span>
              <span>Abrir carpeta...</span>
            </button>
          </section>

          <section className="welcome-section">
            <h3>Recientes</h3>
            {loading ? (
              <p className="welcome-empty">Cargando recientes...</p>
            ) : recents.length === 0 ? (
              <p className="welcome-empty">
                Todavía no hay proyectos recientes. Abre una carpeta para empezar.
              </p>
            ) : (
              <ul className="recent-list">
                {recents.map((item) => (
                  <li key={item.path} className="recent-row">
                    <button
                      type="button"
                      className="recent-item"
                      title={item.path}
                      onClick={() => onOpenRecent(item.path)}
                    >
                      <span className="recent-name">{item.name}</span>
                      <span className="recent-parent">{item.parentDir}</span>
                    </button>
                    <button
                      type="button"
                      className="recent-remove"
                      title={`Quitar ${item.name} de recientes`}
                      aria-label={`Quitar ${item.name} de recientes`}
                      onClick={() => onRemoveRecent(item.path)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
