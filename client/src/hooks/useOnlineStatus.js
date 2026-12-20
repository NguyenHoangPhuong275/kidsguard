import { useEffect, useLayoutEffect, useRef, useState } from 'react';

function readNavigatorOnline() {
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') {
    return true;
  }
  return navigator.onLine;
}

export function useOnlineStatus(onReconnect) {
  const [isOnline, setIsOnline] = useState(readNavigatorOnline);
  const onReconnectRef = useRef(onReconnect);

  useLayoutEffect(() => {
    onReconnectRef.current = onReconnect;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const handleOnline = () => {
      setIsOnline(true);
      onReconnectRef.current?.();
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    setIsOnline(readNavigatorOnline());
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
