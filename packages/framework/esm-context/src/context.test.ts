import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextStore, getContext, registerContext, subscribeToContext, unregisterContext } from './context';

afterEach(() => {
  unregisterContext('patient');
  unregisterContext('visit');
});

describe('unregisterContext', () => {
  it('notifies subscribers of the removed namespace', () => {
    registerContext('patient', { name: 'A' });
    const callback = vi.fn();
    subscribeToContext('patient', callback);
    callback.mockClear();

    unregisterContext('patient');

    expect(callback).toHaveBeenCalledExactlyOnceWith(null);
    expect(getContext('patient')).toBeNull();
  });

  it('keeps other namespaces unchanged', () => {
    const visit = { uuid: 'v1' };
    registerContext('patient', { name: 'A' });
    registerContext('visit', visit);
    const visitCallback = vi.fn();
    subscribeToContext('visit', visitCallback);
    visitCallback.mockClear();

    unregisterContext('patient');

    expect(contextStore.getState().visit).toBe(visit);
    expect(Object.keys(contextStore.getState())).toEqual(['visit']);
    expect(visitCallback.mock.calls.every(([value]) => value?.uuid === 'v1')).toBe(true);
  });

  it('does not notify anyone when the namespace is not registered', () => {
    const listener = vi.fn();
    const unsubscribe = contextStore.subscribe(listener);

    unregisterContext('patient');

    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('allows the namespace to be registered again', () => {
    registerContext('patient', { name: 'A' });
    unregisterContext('patient');

    registerContext('patient', { name: 'B' });

    expect(getContext('patient')).toEqual({ name: 'B' });
  });
});
