/**
 * Runs an async action at most once at a time. Extra calls while it is running are ignored,
 * which is what stops a double-click from saving twice. The in-flight flag is always cleared,
 * even when the action throws, so a button can never get stuck. Errors are handed to `onError`
 * (or logged) and never rethrown: the action keeps its own error handling, such as alert().
 */
export async function runSingleFlight(
  state: { inFlight: boolean },
  action: () => unknown,
  hooks: { onStart?: () => void; onEnd?: () => void; onError?: (error: unknown) => void } = {},
): Promise<boolean> {
  if (state.inFlight) return false;
  state.inFlight = true;
  hooks.onStart?.();
  try {
    await action();
  } catch (error) {
    if (hooks.onError) hooks.onError(error);
    else console.error('Action failed:', error);
  } finally {
    state.inFlight = false;
    hooks.onEnd?.();
  }
  return true;
}
