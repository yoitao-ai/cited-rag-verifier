import { describe, expect, test, vi } from 'vitest';
import { example } from '../testing';
import { createBundleLoader } from './useBundleLoader';

function deferred() {
  let resolve!: (text: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const tagged = (kbId: string) => JSON.stringify({ ...example, kbId });

function harness() {
  const onBundle = vi.fn();
  const onInvalid = vi.fn();
  const onReadError = vi.fn();
  return { load: createBundleLoader({ onBundle, onInvalid }), onBundle, onInvalid, onReadError };
}

describe('bundle loading order (loadToken)', () => {
  test('a delayed default response or error never replaces an imported file', async () => {
    for (const failDefault of [false, true]) {
      const { load, onBundle, onInvalid, onReadError } = harness();
      const slowDefault = deferred();
      void load('default', () => slowDefault.promise, onReadError);
      await load('custom.json', async () => tagged('custom'), onReadError);
      if (failDefault) slowDefault.reject(new Error('HTTP 500'));
      else slowDefault.resolve(tagged('default'));
      await settle();
      expect(onBundle).toHaveBeenCalledTimes(1);
      expect(onBundle.mock.calls[0]![1]).toBe('custom.json');
      expect(onReadError).not.toHaveBeenCalled();
      expect(onInvalid).not.toHaveBeenCalled();
    }
  });

  test('out-of-order file reads keep the most recent file', async () => {
    const { load, onBundle, onInvalid, onReadError } = harness();
    const first = deferred();
    const second = deferred();
    void load('first.json', () => first.promise, onReadError);
    void load('second.json', () => second.promise, onReadError);
    second.resolve(tagged('second'));
    await settle();
    first.resolve('{ not json');
    await settle();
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
});
