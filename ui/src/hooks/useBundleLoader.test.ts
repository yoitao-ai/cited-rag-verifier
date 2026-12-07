import { describe, expect, test, vi } from 'vitest';
import { example } from '../testing';
import { createBundleLoader } from './useBundleLoader';

function deferred() {
  let resolve!: (text: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
const tagged = (kbId: string) => JSON.stringify({ ...example, kbId });

function harness() {
  const onBundle = vi.fn();
  const onInvalid = vi.fn();
  const onReadError = vi.fn();
  return { ...createBundleLoader({ onBundle, onInvalid }), onBundle, onInvalid, onReadError };
}

// Each test awaits the load promises themselves, so no timer decides when a result has landed.
describe('bundle loading order (AbortController)', () => {
  test.each([false, true])('a delayed default response never replaces an imported file (fail=%s)', async (failDefault) => {
    const { load, onBundle, onInvalid, onReadError } = harness();
    const slowDefault = deferred();
    let defaultSignal: AbortSignal | undefined;
    const pendingDefault = load(
      'default',
      (signal) => ((defaultSignal = signal), slowDefault.promise),
      onReadError,
    );
    await load('custom.json', async () => tagged('custom'), onReadError);
    expect(defaultSignal?.aborted).toBe(true);
    if (failDefault) slowDefault.reject(new Error('HTTP 500'));
    else slowDefault.resolve(tagged('default'));
    await pendingDefault;
    expect(onBundle.mock.calls.map(([bundle, label]) => [bundle.kbId, label])).toEqual([['custom', 'custom.json']]);
    expect(onReadError).not.toHaveBeenCalled();
    expect(onInvalid).not.toHaveBeenCalled();
  });

  test('out-of-order file reads keep the most recent file', async () => {
    const { load, onBundle, onInvalid, onReadError } = harness();
    const first = deferred();
    const second = deferred();
    const pendingFirst = load('first.json', () => first.promise, onReadError);
    const pendingSecond = load('second.json', () => second.promise, onReadError);
    second.resolve(tagged('second'));
    await pendingSecond;
    first.resolve('{ not json');
    await pendingFirst;
    expect(onBundle.mock.calls.map(([bundle, label]) => [bundle.kbId, label])).toEqual([['second', 'second.json']]);
    expect(onInvalid).not.toHaveBeenCalled();
  });

  test('the latest request still reports its own errors', async () => {
    const { load, onBundle, onInvalid, onReadError } = harness();
    await load('broken.json', async () => '{', onReadError);
    expect(onInvalid.mock.calls[0]![0]).toMatch(/^Malformed JSON/);
    await load('unreadable.json', () => Promise.reject(new Error('denied')), onReadError);
    expect(onReadError).toHaveBeenCalledTimes(1);
    expect(onBundle).not.toHaveBeenCalled();
  });

  test.each([false, true])('cancel (unmount) aborts the pending load and drops its result (fail=%s)', async (fail) => {
    const { load, cancel, onBundle, onInvalid, onReadError } = harness();
    const slow = deferred();
    let signal: AbortSignal | undefined;
    const pending = load('default', (s) => ((signal = s), slow.promise), onReadError);
    cancel();
    expect(signal?.aborted).toBe(true);
    if (fail) slow.reject(new Error('AbortError'));
    else slow.resolve(tagged('late'));
    await pending;
    expect(onBundle).not.toHaveBeenCalled();
    expect(onInvalid).not.toHaveBeenCalled();
    expect(onReadError).not.toHaveBeenCalled();
  });
});
