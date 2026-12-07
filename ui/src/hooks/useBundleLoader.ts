import { useCallback, useEffect, useRef, useState } from 'react';
import { parseBundle } from '../lib/bundleValidation';
import type { InspectionBundle } from '../types';

export interface LoaderHandlers {
  readonly onBundle: (bundle: InspectionBundle, label: string) => void;
  readonly onInvalid: (error: string, label: string) => void;
}
export type LoadFn = (label: string, readText: () => Promise<string>, onReadError: (error: unknown) => void) => Promise<void>;

/**
 * Serializes bundle loads (the default fetch and every picked or dropped file):
 * each call takes a new token, and only the newest call may report back, so a
 * slow earlier read or error can never replace what the reviewer loaded last.
 */
export function createBundleLoader({ onBundle, onInvalid }: LoaderHandlers): LoadFn {
  let latest = 0;
  return async (label, readText, onReadError) => {
    const token = (latest += 1);
    let text: string;
    try {
      text = await readText();
    } catch (error) {
      if (token === latest) onReadError(error);
      return;
    }
    if (token !== latest) return;
    const result = parseBundle(text);
    if (result.ok) onBundle(result.bundle, label);
    else onInvalid(result.error, label);
  };
}

export const DEFAULT_BUNDLE_LABEL = 'examples/output/inspection-bundle.json';
const DEFAULT_BUNDLE_URL = `${import.meta.env.BASE_URL}${DEFAULT_BUNDLE_LABEL}`;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface BundleState {
  readonly bundle: InspectionBundle | null;
  /** Increments on every accepted bundle, so views can reset their selection. */
  readonly generation: number;
  readonly label: string | null;
  /** An inline error about the latest load; the previous bundle stays on screen. */
  readonly notice: string | null;
  /** Shown instead of the panes when the default bundle could not be fetched. */
  readonly welcome: string | null;
}

/** Loads the example bundle on mount and any file the reviewer picks or drops afterwards. */
export function useBundleLoader() {
  const [state, setState] = useState<BundleState>({ bundle: null, generation: 0, label: null, notice: null, welcome: null });
  const loadRef = useRef<LoadFn | null>(null);
  loadRef.current ??= createBundleLoader({
    onBundle: (bundle, label) =>
      setState((s) => ({ bundle, generation: s.generation + 1, label, notice: null, welcome: null })),
    onInvalid: (error, label) => setState((s) => ({ ...s, notice: `Could not load ${label}. ${error}` })),
  });
  const load = loadRef.current;

  const loadFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      void load(file.name, () => file.text(), (error) =>
        setState((s) => ({ ...s, notice: `Could not read ${file.name}: ${errorText(error)}` })),
      );
    },
    [load],
  );

  const dismissNotice = useCallback(() => setState((s) => ({ ...s, notice: null })), []);

  useEffect(() => {
    void load(
      DEFAULT_BUNDLE_LABEL,
      async () => {
        const response = await fetch(DEFAULT_BUNDLE_URL, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      },
      (error) =>
        setState((s) => ({
          ...s,
          welcome: `The example bundle could not be fetched (${errorText(error)}). Run npm run example:verify in the repository root, or load a bundle JSON file.`,
        })),
    );
  }, [load]);

  return { ...state, loadFile, dismissNotice };
}
