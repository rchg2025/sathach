import { useEffect, useRef } from 'react';

interface UseSmartPollingOptions {
  enabled?: boolean;
  intervalMs: number;
  fetchOnMount?: boolean;
  fetchOnFocus?: boolean;
}

/**
 * Visibility-aware polling hook with an in-flight guard so background tabs
 * do not keep hammering the VPS and slow requests never stack up.
 */
export function useSmartPolling(
  callback: () => Promise<void> | void,
  options: UseSmartPollingOptions
) {
  const {
    enabled = true,
    intervalMs,
    fetchOnMount = true,
    fetchOnFocus = true,
  } = options;

  const callbackRef = useRef(callback);
  const inFlightRef = useRef(false);

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return;

    const run = async () => {
      if (document.hidden || inFlightRef.current) return;
      inFlightRef.current = true;
      try {
        await callbackRef.current();
      } finally {
        inFlightRef.current = false;
      }
    };

    if (fetchOnMount) {
      run();
    }

    const timer = setInterval(run, intervalMs);

    const handleVisibilityChange = () => {
      if (!document.hidden && fetchOnFocus) {
        run();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, intervalMs, fetchOnMount, fetchOnFocus]);
}
