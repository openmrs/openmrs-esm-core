/** @module @category Store */
import type {} from '@openmrs/esm-globals';
import { shallowEqual } from '@openmrs/esm-utils';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { StoreApi } from 'zustand/vanilla';
import { createStore } from 'zustand/vanilla';
import { isTestEnvironment } from './utils';

export type { StoreApi } from 'zustand/vanilla';

interface StoreEntity {
  value: StoreApi<unknown>;
  active: boolean;
}

const availableStores: Record<string, StoreEntity> = {};

/**
 * Each copy of this module owns a separate `availableStores`, so a page running more than one copy
 * has stores, config and extension state that cannot see each other. Nothing fails outright, which
 * is what makes it expensive: the symptoms are missing state and "store already exists" errors far
 * from the cause. The count lives on a global registry key rather than in module scope, since a
 * second copy would not share module scope — that is the whole problem being detected.
 *
 * A hot reload re-evaluates this module and so also trips this, which is the honest answer: after a
 * hot reload the page really is running two copies.
 */
const instanceCountKey = Symbol.for('openmrs.esm-state.instanceCount');
const globalCounters = globalThis as unknown as Record<symbol, number | undefined>;
const instanceCount = (globalCounters[instanceCountKey] ?? 0) + 1;
globalCounters[instanceCountKey] = instanceCount;

if (instanceCount > 1 && !isTestEnvironment()) {
  console.error(
    `Detected ${instanceCount} copies of @openmrs/esm-framework running on this page. Each copy keeps ` +
      'its own store registry, so stores, configuration and extension state are not shared between ' +
      'them. This usually means a frontend module loaded its own bundled framework instead of the one ' +
      'the app shell provides.',
  );
}

// spaEnv isn't available immediately. Wait a bit before making stores available
// on window in development mode.
globalThis.setTimeout?.(() => {
  if (typeof window !== 'undefined' && window.spaEnv === 'development') {
    window['stores'] = availableStores;
  }
}, 1000);

type StorageType = 'none' | 'sessionStorage' | 'localStorage';

/**
 * Creates a Zustand store.
 *
 * @param name A name by which the store can be looked up later.
 *    Must be unique across the entire application.
 * @param storageType The type of storage to use for persisting the store's state: 'none', 'sessionStorage' or
 *    'localStorage'. Defaults to 'none'.
 * @param initialState An object which will be the initial state of the store.
 * @returns The newly created store.
 */
export function createGlobalStore<T>(name: string, initialState: T, storageType: StorageType = 'none'): StoreApi<T> {
  const available = availableStores[name];

  if (available) {
    if (available.active) {
      if (!isTestEnvironment()) {
        console.error(`Attempted to override the existing store ${name}. Make sure that stores are only created once.`);
      }
    } else {
      available.value.setState(initialState, true);
    }

    available.active = true;
    return available.value as StoreApi<T>;
  } else {
    const store = createStoreHelper(name, initialState, storageType);

    availableStores[name] = {
      value: store,
      active: true,
    };

    return store;
  }
}

/**
 * Creates a Zustand store that is NOT registered in the global store registry.
 *
 * Unlike {@link createGlobalStore}, this store has no name and is never added to `availableStores`,
 * so it does not appear on `window.stores`, cannot collide with another store's name, and is
 * garbage-collected once no longer referenced. Use this for per-instance/component-local state that
 * must be isolated from every other instance (for example, one store per rendered component), where
 * a named global store would either collide across instances or leak.
 *
 * @param initialState An object which will be the initial state of the store.
 * @returns The newly created store.
 */
export function createLocalStore<T>(initialState: T): StoreApi<T> {
  return createStore<T>()(() => initialState);
}

/**
 * Registers an existing Zustand store.
 *
 * @param name A name by which the store can be looked up later.
 *    Must be unique across the entire application.
 * @param store The Zustand store to use for this.
 * @returns The newly registered store.
 */
export function registerGlobalStore<T>(name: string, store: StoreApi<T>): StoreApi<T> {
  const available = availableStores[name];

  if (available) {
    if (available.active) {
      if (!isTestEnvironment()) {
        console.error(`Attempted to override the existing store ${name}. Make sure that stores are only created once.`);
      }
    } else {
      available.value = store;
    }

    available.active = true;
    return available.value as StoreApi<T>;
  } else {
    availableStores[name] = {
      value: store,
      active: true,
    };

    return store;
  }
}

/**
 * Returns the existing store named `name`,
 * or creates a new store named `name` if none exists.
 *
 * @param name The name of the store to look up.
 * @param fallbackState The initial value of the new store if no store named `name` exists.
 * @param fallbackStorageType The type of storage to use for the new store if no store named `name` exists:
 *    'none', 'sessionStorage' or 'localStorage'. Defaults to 'none'.
 * @returns The found or newly created store.
 */
export function getGlobalStore<T>(
  name: string,
  fallbackState?: T,
  fallbackStorageType: StorageType = 'none',
): StoreApi<T> {
  const available = availableStores[name];

  if (!available) {
    const store = createStoreHelper(name, fallbackState ?? ({} as unknown as T), fallbackStorageType);
    availableStores[name] = {
      value: store,
      active: false,
    };
    return store;
  }

  return available.value as StoreApi<T>;
}

type SubscribeToArgs<T, U> = [StoreApi<T>, (state: T) => void] | [StoreApi<T>, (state: T) => U, (state: U) => void];

/**
 * Subscribes to a store and invokes a callback when the state changes.
 * The callback is also immediately invoked with the current state upon subscription.
 * Uses shallow equality comparison to determine if the state has changed.
 *
 * This function has two overloads:
 * 1. Subscribe to the entire store state
 * 2. Subscribe to a selected portion of the state using a selector function
 *
 * @param store The store to subscribe to.
 * @param handle A callback function that receives the state (or selected state) when it changes.
 * @returns An unsubscribe function to stop listening for changes.
 *
 */
export function subscribeTo<T, U = T>(store: StoreApi<T>, handle: (state: T) => void): () => void;
export function subscribeTo<T, U>(
  store: StoreApi<T>,
  select: (state: T) => U,
  handle: (subState: U) => void,
): () => void;
export function subscribeTo<T, U>(...args: SubscribeToArgs<T, U>): () => void {
  const [store, select, handle] = args;
  const handler = typeof handle === 'undefined' ? (select as unknown as (state: U) => void) : handle;
  const selector = typeof handle === 'undefined' ? (state: T) => state as unknown as U : (select as (state: T) => U);

  let previous = selector(store.getState());
  handler(previous);
  return store.subscribe((state) => {
    const current = selector(state);

    if (!shallowEqual(previous, current)) {
      previous = current;
      handler(current);
    }
  });
}

/**
 * @internal
 */
function createStoreHelper<T>(name: string, initialState: T, storageType: StorageType) {
  let store: StoreApi<T>;
  if (storageType === 'sessionStorage' || storageType === 'localStorage') {
    const storage = storageType === 'sessionStorage' ? sessionStorage : localStorage;
    store = createStore<T>()(persist(() => initialState, { name, storage: createJSONStorage(() => storage) }));
  } else {
    store = createStore<T>()(() => initialState);
  }
  return store;
}
