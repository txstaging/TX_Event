import { useCallback, useEffect, useState } from 'react';

export function useMediaQuery(query) {
  const get = () => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}

/** Run an async loader: const { data, loading, error, reload } = useAsync(() => api.list(), [deps]). */
export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.resolve().then(fn).then(
      (data) => live && setState({ data, loading: false, error: null }),
      (error) => live && setState({ data: null, loading: false, error }),
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

export function useDisclosure(initial = false) {
  const [open, setOpen] = useState(initial);
  return { open, onOpen: useCallback(() => setOpen(true), []), onClose: useCallback(() => setOpen(false), []), toggle: useCallback(() => setOpen((o) => !o), []) };
}

export function useEscape(handler, active = true) {
  useEffect(() => {
    if (!active) return undefined;
    const on = (e) => e.key === 'Escape' && handler(e);
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, [handler, active]);
}
