import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextStore, getContext, registerContext, subscribeToContext, unregisterContext } from './context';

const unsubscribers: Array<() => void> = [];

afterEach(() => {
  unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe());
  unregisterContext('patient');
  unregisterContext('visit');
});

describe('unregisterContext', () => {
  it('notifies subscribers of the removed namespace', () => {
    registerContext('patient', { name: 'A' });
    const callback = vi.fn();
    unsubscribers.push(subscribeToContext('patient', callback));
    callback.mockClear();

    unregisterContext('patient');

    expect(callback).toHaveBeenCalledExactlyOnceWith(null);
    expect(getContext('patient')).toBeNull();
  });

  it('keeps other namespaces unchanged', () => {
    const visit = { uuid: 'v1' };
    registerContext('patient', { name: 'A' });
    registerContext('visit', visit);

    unregisterContext('patient');

    expect(contextStore.getState()).not.toHaveProperty('patient');
    expect(contextStore.getState().visit).toBe(visit);
  });

  it('does not notify anyone when the namespace is not registered', () => {
    const listener = vi.fn();
    unsubscribers.push(contextStore.subscribe(listener));

    unregisterContext('patient');

    expect(listener).not.toHaveBeenCalled();
  });

  it('allows the namespace to be registered again', () => {
    registerContext('patient', { name: 'A' });
    unregisterContext('patient');

    registerContext('patient', { name: 'B' });

    expect(getContext('patient')).toEqual({ name: 'B' });
  });
});
