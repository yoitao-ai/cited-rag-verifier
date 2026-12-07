import { useCallback, useEffect, useRef, useState } from 'react';
import { parseBundle } from '../lib/bundleValidation';
import type { InspectionBundle } from '../types';

export interface LoaderHandlers {
  readonly onBundle: (bundle: InspectionBundle, label: string) => void;
  readonly onInvalid: (error: string, label: string) => void;
}
export type LoadFn = (
  label: string,
  readText: (signal: AbortSignal) => Promise<string>,
  onReadError: (error: unknown) => void,
) => Promise<void>;
export interface BundleLoader {
  readonly load: LoadFn;
  /** Aborts the pending load and drops its result, e.g. on unmount. */
  readonly cancel: () => void;
}

/**
 * Serializes bundle loads (the default fetch and every picked or dropped file):
 * each call aborts the previous one, and only a call that was never aborted may
 * report back, so a slow earlier read or error can never replace what the
 * reviewer loaded last, and nothing reports after `cancel`.
 */
export function createBundleLoader({ onBundle, onInvalid }: LoaderHandlers): BundleLoader {
  let current: AbortController | null = null;
  const cancel = () => current?.abort();
  const load: LoadFn = async (label, readText, onReadError) => {
    cancel();
    const { signal } = (current = new AbortController());
    let text: string;
    try {
      text = await readText(signal);
    } catch (error) {
      if (!signal.aborted) onReadError(error);
      return;
    }
    if (signal.aborted) return;
    const result = parseBundle(text);
    if (result.ok) onBundle(result.bundle, label);
    else onInvalid(result.error, label);
  };
  return { load, cancel };
}

export const DEFAULT_BUNDLE_LABEL = 'examples/output/inspection-bundle.json';
const DEFAULT_BUNDLE_URL = `${import.meta.env.BASE_URL}${DEFAULT_BUNDLE_LABEL}`;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const NO_BUNDLE =
  'No bundle is loaded. Run npm run example:verify in the repository root, or load a bundle JSON file.';

export interface BundleState {
  readonly bundle: InspectionBundle | null;
  /** Increments on every accepted bundle, so views can reset their selection. */
  readonly generation: number;
  readonly label: string | null;
  /** An inline error about the latest load; the previous bundle stays on screen. */
  readonly notice: string | null;
  /** Shown instead of the panes once a load has ended without any bundle; null while the first load runs. */
  readonly welcome: string | null;
}

/** Loads the example bundle on mount and any file the reviewer picks or drops afterwards. */
export function useBundleLoader() {
  const [state, setState] = useState<BundleState>({ bundle: null, generation: 0, label: null, notice: null, welcome: null });
  // A failed load keeps the last good bundle; without one, the page leaves its loading state.
  const fail = (notice: string) =>
    setState((s) => ({ ...s, notice, welcome: s.bundle ? null : (s.welcome ?? NO_BUNDLE) }));
  const loaderRef = useRef<BundleLoader | null>(null);
  loaderRef.current ??= createBundleLoader({
    onBundle: (bundle, label) =>
      setState((s) => ({ bundle, generation: s.generation + 1, label, notice: null, welcome: null })),
    onInvalid: (error, label) => fail(`Could not load ${label}. ${error}`),
  });
  const loader = loaderRef.current;

  const loadFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      void loader.load(file.name, () => file.text(), (error) => fail(`Could not read ${file.name}: ${errorText(error)}`));
    },
    // `fail` only calls the stable setState, so `loader` is the one real dependency.
    [loader],
  );

  const dismissNotice = useCallback(() => setState((s) => ({ ...s, notice: null })), []);

  useEffect(() => {
    void loader.load(
      DEFAULT_BUNDLE_LABEL,
      async (signal) => {
        const response = await fetch(DEFAULT_BUNDLE_URL, { cache: 'no-store', signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      },
      (error) =>
        setState((s) => ({
          ...s,
          welcome: `The example bundle could not be fetched (${errorText(error)}). Run npm run example:verify in the repository root, or load a bundle JSON file.`,
        })),
    );
    return loader.cancel;
  }, [loader]);

  return { ...state, loadFile, dismissNotice };
}
