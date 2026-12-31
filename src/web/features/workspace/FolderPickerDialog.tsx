import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useFolderBrowser } from './useFolderBrowser';

interface FolderPickerDialogProps {
  readonly open: boolean;
  readonly currentWorkspaceDir: string;
  readonly runningCount: number;
  readonly onClose: () => void;
  readonly onSelect: (path: string) => Promise<void>;
}

export function FolderPickerDialog({
  open,
  currentWorkspaceDir,
  runningCount,
  onClose,
  onSelect,
}: FolderPickerDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const wasOpenRef = useRef<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const {
    listing,
    pathInput,
    setPathInput,
    showHidden,
    loading,
    error,
    load,
    toggleHidden,
  } = useFolderBrowser();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setSubmitError(null);
      if (!dialog.open) {
        dialog.showModal();
      }
      void load(currentWorkspaceDir || undefined, showHidden);
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [open, currentWorkspaceDir, load, showHidden]);

  const handlePathSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void load(pathInput, showHidden);
  };

  const handleConfirm = async () => {
    const target = listing?.currentDir ?? pathInput.trim();
    if (!target) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSelect(target);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'No se pudo cambiar de carpeta');
    } finally {
      setSubmitting(false);
    }
  };

  const activeError = submitError ?? error;

  return (
    <dialog
      ref={dialogRef}
      className="folder-dialog"
      aria-labelledby="folder-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onClose();
        }
      }}
    >
      <div className="folder-dialog-body">
        <div className="folder-dialog-header">
          <h2 id="folder-dialog-title">Seleccionar carpeta</h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Cerrar selector">
            Cerrar
          </button>
        </div>

        <form className="folder-path-form" onSubmit={handlePathSubmit}>
          <input
            type="text"
            className="input folder-path-input"
            value={pathInput}
            onChange={(event) => setPathInput(event.target.value)}
            placeholder="Ruta absoluta de la carpeta"
            aria-label="Ruta de la carpeta"
          />
          <button type="submit" className="btn" disabled={loading}>
            Ir
          </button>
        </form>

        <div className="folder-nav-row">
          <button
            type="button"
            className="btn"
            disabled={loading || !listing?.parentDir}
            onClick={() => {
              if (listing?.parentDir) {
                void load(listing.parentDir, showHidden);
              }
            }}
          >
            ↑ Subir
          </button>

          <div className="folder-roots">
            {listing?.roots.map((root) => (
              <button
                key={root}
                type="button"
                className={`btn folder-root-btn ${listing.currentDir === root ? 'active' : ''}`}
                onClick={() => {
                  void load(root, showHidden);
                }}
              >
                {root}
              </button>
            ))}
          </div>

          <label className="folder-hidden-toggle">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(event) => {
                void toggleHidden(event.target.checked);
              }}
            />
            Ocultas
          </label>
        </div>

        {activeError ? <div className="error-banner folder-error">{activeError}</div> : null}

        <div className="folder-list" role="list" aria-label="Subcarpetas disponibles">
          {loading ? (
            <div className="empty-state">Cargando carpetas...</div>
          ) : listing && listing.directories.length > 0 ? (
            listing.directories.map((dir) => (
              <button
                key={dir.path}
                type="button"
                className="folder-item"
                onClick={() => {
                  void load(dir.path, showHidden);
                }}
              >
                <span className="folder-item-name">{dir.name}</span>
                {dir.hasManifest ? <span className="badge healthy">proyecto</span> : null}
              </button>
            ))
          ) : (
            <div className="empty-state">Sin subcarpetas en esta ruta.</div>
          )}
        </div>

        {runningCount > 0 ? (
          <div className="folder-warning">
            Hay {runningCount} servicio(s) en ejecución. Al cambiar de carpeta se detendrán.
          </div>
        ) : null}

        <div className="folder-dialog-footer">
          <span className="folder-selected-hint" title={listing?.currentDir ?? pathInput}>
            {listing?.currentDir ?? pathInput}
          </span>
          <div className="folder-dialog-actions">
            <button type="button" className="btn" onClick={onClose} disabled={submitting}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void handleConfirm();
              }}
              disabled={submitting || (!listing?.currentDir && pathInput.trim().length === 0)}
            >
              {submitting ? 'Cambiando...' : 'Abrir esta carpeta'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
