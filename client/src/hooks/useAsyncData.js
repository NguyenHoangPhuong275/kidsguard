import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatApiError } from '../api/client.js';

export function useAsyncData(
  fetcher,
  deps = [],
  { enabled = true, fallbackError = '', initialData = null } = {}
) {
  const [data, setDataState] = useState(initialData);
  const [fetching, setFetching] = useState(Boolean(enabled));
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState('');

  const controllerRef = useRef(null);
  const seqRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  const fallbackRef = useRef(fallbackError);
  const enabledRef = useRef(enabled);
  const hasLoadedRef = useRef(false);
  const errorRef = useRef(error);

  useLayoutEffect(() => {
    fetcherRef.current = fetcher;
    fallbackRef.current = fallbackError;
    enabledRef.current = enabled;
    errorRef.current = error;
  });

  const setData = useCallback((next) => {
    seqRef.current += 1;
    setDataState(next);
  }, []);

  const reload = useCallback(async (options) => {
    const silent = Boolean(options && options.silent === true);

    controllerRef.current?.abort();
    if (!enabledRef.current) {
      controllerRef.current = null;
      setFetching(false);
      return undefined;
    }

    const requestSeq = (seqRef.current += 1);
    const controller = new AbortController();
    controllerRef.current = controller;
    if (silent && hasLoadedRef.current) {
      setFetching(false);
    } else {
      setFetching(true);
    }
    setError('');

    try {
      const result = await fetcherRef.current(controller.signal);
      if (controller.signal.aborted || requestSeq !== seqRef.current) {
        return undefined;
      }
      if (result !== undefined) {
        setDataState(result);
        hasLoadedRef.current = true;
        setHasLoaded(true);
      }
      return result;
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted || requestSeq !== seqRef.current) {
        return undefined;
      }
      setError(formatApiError(err, fallbackRef.current || undefined));
      return undefined;
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        if (!controller.signal.aborted) {
          setFetching(false);
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setFetching(false);
      return undefined;
    }
    reload();
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, reload, ...deps]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOnline = () => {
      if (enabledRef.current && errorRef.current) {
        reload({ silent: false });
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [reload]);

  return {
    data,
    setData,
    loading: fetching && !hasLoaded,
    refreshing: fetching && hasLoaded,
    error,
    setError,
    reload,
  };
}
