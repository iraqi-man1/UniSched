import { useCallback, useEffect, useRef, useState } from "react";

/** Load data, keep the previous value while reloading, expose reload(). */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const token = useRef(0);
  const reload = useCallback(async () => {
    const my = ++token.current;
    setLoading(true);
    try {
      const v = await fnRef.current();
      if (my === token.current) {
        setData(v);
        setError(null);
      }
      return v;
    } catch (e) {
      if (my === token.current) setError(e as Error);
    } finally {
      if (my === token.current) setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);
  return { data, error, loading, reload, setData };
}

/** Re-run when something anywhere changes data (fired after every mutation). */
const bus = new EventTarget();
export const dataChanged = () => bus.dispatchEvent(new Event("change"));
export function useDataChanged(fn: () => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = () => ref.current();
    bus.addEventListener("change", on);
    return () => bus.removeEventListener("change", on);
  }, []);
}
