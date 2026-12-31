import { useCallback, useState } from 'react';
import { fetchDirectory } from '../../shared/api';
import type { DirectoryListing } from '../../shared/types';

export function useFolderBrowser() {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [pathInput, setPathInput] = useState<string>('');
  const [showHidden, setShowHidden] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (targetPath?: string, includeHidden?: boolean) => {
    const effectiveHidden = includeHidden ?? false;
    setLoading(true);
    setError(null);
    try {
      const next = await fetchDirectory(targetPath, effectiveHidden);
      setListing(next);
      setPathInput(next.currentDir);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer la carpeta');
    } finally {
      setLoading(false);
    }
  }, []);

  const toggleHidden = useCallback(
    async (checked: boolean) => {
      setShowHidden(checked);
      await load(listing?.currentDir ?? pathInput, checked);
    },
    [listing?.currentDir, load, pathInput],
  );

  return {
    listing,
    pathInput,
    setPathInput,
    showHidden,
    loading,
    error,
    load,
    toggleHidden,
  };
}
