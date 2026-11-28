import React from 'react';
import { Loader2 } from 'lucide-react';
import { useAsyncAction } from '../lib/useAsyncAction';

export interface LoadingButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  /** May be async. The button shows a spinner and ignores extra clicks until it settles. */
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => unknown;
  /** Text shown next to the spinner while pending, for example "Saving…". */
  loadingText?: React.ReactNode;
  /** Use when the parent already tracks the pending state (for example isSavingUser). */
  loading?: boolean;
  spinnerSize?: number;
}

/**
 * A button for anything that saves or loads. It disables itself and shows a spinner the instant it
 * is clicked, blocks double submits, and comes back on its own when the action finishes or fails.
 * It does not change what the action does or how errors are reported.
 */
const LoadingButton: React.FC<LoadingButtonProps> = ({
  onClick,
  loadingText,
  loading = false,
  spinnerSize = 16,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  const { run, pending } = useAsyncAction((event: React.MouseEvent<HTMLButtonElement>) => onClick?.(event));
  const busy = pending || loading;

  return (
    <button
      {...rest}
      type={type}
      onClick={(event) => { if (!busy) void run(event); }}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`${className} ${busy ? 'cursor-wait' : ''}`}
    >
      {busy ? (
        <>
          <Loader2 size={spinnerSize} className="animate-spin flex-shrink-0" aria-hidden="true" />
          {loadingText ?? children}
        </>
      ) : children}
    </button>
  );
};

export default LoadingButton;
