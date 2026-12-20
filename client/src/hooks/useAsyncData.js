import { useCallback, useEffect, useRef, useState } from 'react';
import { formatApiError } from '../api/client.js';

export function useAsyncData(
  fetcher,
  deps = [],
  { enabled = true, fallbackError = '', initialData = null } = {}
) {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(Boolean(enabled));
  const [error, setError] = useState('');

  const controllerRef = useRef(null);
  const fetcherRef = useRef(fetcher);
  const fallbackRef = useRef(fallbackError);
  const enabledRef = useRef(enabled);

  fetcherRef.current = fetcher;
  fallbackRef.current = fallbackError;
  enabledRef.current = enabled;

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    if (!enabledRef.current) {
      controllerRef.current = null;
      setLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError('');

    try {
      const result = await fetcherRef.current(controller.signal);
      if (controller.signal.aborted) return undefined;
      if (result !== undefined) {
        setData(result);
      }
      return result;
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return undefined;
      }
      setError(formatApiError(err, fallbackRef.current || undefined));
      return undefined;
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setLoading(false);
      return undefined;
    }
    reload();
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, reload, ...deps]);

  return { data, setData, loading, error, setError, reload };
}
