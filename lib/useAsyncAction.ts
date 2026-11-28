import { useCallback, useEffect, useRef, useState } from 'react';
import { runSingleFlight } from './asyncAction';

/**
 * Wraps a save/load action with an immediate `pending` flag and a double-submit guard.
 * `pending` flips on in the same tick as the click, and always flips back off when the
 * action settles (success or error), so a button can't get stuck disabled.
 */
export function useAsyncAction<A extends unknown[]>(action: (...args: A) => unknown) {
  const [pending, setPending] = useState(false);
  const state = useRef({ inFlight: false });
  const mounted = useRef(true);
  const actionRef = useRef(action);
  actionRef.current = action;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const run = useCallback((...args: A) => runSingleFlight(state.current, () => actionRef.current(...args), {
    onStart: () => { if (mounted.current) setPending(true); },
    onEnd: () => { if (mounted.current) setPending(false); },
  }), []);

  return { run, pending };
}
