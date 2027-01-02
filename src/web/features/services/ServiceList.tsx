import type { ServiceSnapshot } from '../../shared/types';

interface ServiceListProps {
  readonly services: readonly ServiceSnapshot[];
  readonly selectedServiceId: string;
  readonly pendingIds: ReadonlySet<string>;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onSelect: (serviceId: string) => void;
  readonly onAction: (serviceId: string, action: 'start' | 'stop' | 'restart') => void;
  readonly onFreePort?: (serviceId: string, port: number) => void;
}

export function ServiceList({
  services,
  selectedServiceId,
  pendingIds,
  loading,
  error,
  onSelect,
  onAction,
  onFreePort,
}: ServiceListProps) {
  return (
    <aside className="services-pane">
      <div className="pane-header">
        <span>Services</span>
        <span>{services.length}</span>
      </div>

      {error ? <div className="error-banner">{error}</div> : null}

      <div className="services-list">
        {loading ? <div className="empty-state">Scanning workspace...</div> : null}
        {!loading && services.length === 0 ? (
          <div className="empty-state">
            No runnable package.json scripts or docker-compose services found.
          </div>
        ) : null}

        {services.map((service) => {
          const isRunning =
            service.status === 'running' ||
            service.status === 'starting' ||
            service.status === 'stopping';
          const isBusy = pendingIds.has(service.id);
          const isSelected = selectedServiceId === service.id;

          return (
            <article
              key={service.id}
              className={`service-card${isSelected ? ' selected' : ''}`}
            >
              <div className="service-card-top">
                <button
                  type="button"
                  className="service-name-btn"
                  onClick={() => onSelect(service.id)}
                >
                  {service.name}
                </button>
                <span className={`badge ${service.status}`}>
                  {service.external ? 'running (external)' : service.status}
                </span>
              </div>

              <div className="service-meta">
                <span>{service.kind}</span>
                <span>{service.sourceFile}</span>
                {service.pid !== null ? <span>pid {service.pid}</span> : null}
                {service.detectedPort !== null ? (
                  <a
                    className="service-port-link"
                    href={`http://127.0.0.1:${service.detectedPort}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    :{service.detectedPort}
                  </a>
                ) : null}
                {service.health !== 'unknown' ? (
                  <span className={`badge ${service.health}`}>
                    {service.health.replace('_', ' ')}
                  </span>
                ) : null}
              </div>

              <div className="service-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isRunning || isBusy}
                  onClick={() => onAction(service.id, 'start')}
                >
                  Start
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={!isRunning || isBusy}
                  onClick={() => onAction(service.id, 'stop')}
                >
                  Stop
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!isRunning || isBusy}
                  onClick={() => onAction(service.id, 'restart')}
                >
                  Restart
                </button>
                {service.health === 'port_conflict' &&
                service.detectedPort !== null &&
                onFreePort ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={isBusy}
                    title={`Detener el proceso que ocupa el puerto :${service.detectedPort}`}
                    onClick={() => onFreePort(service.id, service.detectedPort!)}
                  >
                    Liberar :{service.detectedPort}
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </aside>
  );
}
