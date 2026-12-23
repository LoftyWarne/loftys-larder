import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  __resetOfflineQueueStoreForTests,
  createIndexedDBQueueStore,
  createInMemoryQueueStore,
  entryKey,
  getOfflineQueueStore,
  restoreToggles,
  toMutationInput,
} from './offline-queue.ts';

beforeEach(() => {
  __resetOfflineQueueStoreForTests(null);
});

describe('toMutationInput with a mark', () => {
  it('carries the mark, and leaves it out of an entry without one', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({
      planId: 1,
      ingredientId: 10,
      isChecked: true,
      isMarked: true,
    });
    await store.enqueue({ planId: 1, ingredientId: 11, isChecked: true });
    expect((await store.list()).map(toMutationInput)).toEqual([
      { planId: 1, ingredientId: 10, isChecked: true, isMarked: true },
      { planId: 1, ingredientId: 11, isChecked: true },
    ]);
  });
});

describe('createInMemoryQueueStore', () => {
  it('enqueues distinct entries and lists them in queuedAt order', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({
      planId: 1,
      ingredientId: 10,
      isChecked: true,
      queuedAt: 200,
    });
    await store.enqueue({
      planId: 1,
      ingredientId: 11,
      isChecked: true,
      queuedAt: 100,
    });

    const entries = await store.list();
    expect(entries.map((e) => e.ingredientId)).toEqual([11, 10]);
  });

  it('collapses on (planId, ingredientId): later enqueue replaces state and queuedAt', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({
      planId: 2,
      ingredientId: 5,
      isChecked: true,
      queuedAt: 100,
    });
    await store.enqueue({
      planId: 2,
      ingredientId: 5,
      isChecked: false,
      queuedAt: 250,
    });

    const entries = await store.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      planId: 2,
      ingredientId: 5,
      isChecked: false,
      queuedAt: 250,
    });
  });

  it('treats same ingredientId across plans as separate entries', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({ planId: 1, ingredientId: 5, isChecked: true });
    await store.enqueue({ planId: 2, ingredientId: 5, isChecked: false });

    const entries = await store.list();
    expect(entries).toHaveLength(2);
  });

  it('remove deletes only the targeted entry', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({
      planId: 1,
      ingredientId: 10,
      isChecked: true,
      queuedAt: 100,
    });
    await store.enqueue({
      planId: 1,
      ingredientId: 11,
      isChecked: true,
      queuedAt: 200,
    });

    await store.remove(1, 10);

    const entries = await store.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.ingredientId).toBe(11);
  });

  it('subscribe fires on enqueue and remove and stops after unsubscribe', async () => {
    const store = createInMemoryQueueStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    await store.enqueue({ planId: 1, ingredientId: 10, isChecked: true });
    expect(listener).toHaveBeenCalledTimes(1);

    await store.remove(1, 10);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    await store.enqueue({ planId: 1, ingredientId: 11, isChecked: true });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('remove on a missing entry does not notify subscribers', async () => {
    const store = createInMemoryQueueStore();
    const listener = vi.fn();
    store.subscribe(listener);

    await store.remove(1, 999);
    expect(listener).not.toHaveBeenCalled();
  });

  it('defaults queuedAt to Date.now() when omitted', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-06-21T10:00:00Z'));
      const store = createInMemoryQueueStore();
      await store.enqueue({ planId: 1, ingredientId: 10, isChecked: true });
      const [entry] = await store.list();
      expect(entry?.queuedAt).toBe(Date.now());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('taps on one line', () => {
  const line = { planId: 1, ingredientId: 10 };

  it('removes only the tap it was given, not a newer one', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({ ...line, isChecked: true });
    const [first] = await store.list();
    if (!first) throw new Error('expected an entry');
    expect(store.isLatest(first)).toBe(true);

    await store.enqueue({ ...line, isChecked: false });
    expect(store.isLatest(first)).toBe(false);
    await store.remove(1, 10, first.queuedAt);
    expect(await store.list()).toMatchObject([{ isChecked: false }]);
  });

  it('says a tick is unmarked only when it replaces an unsent untick', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({ ...line, isChecked: true });
    expect((await store.list())[0]).not.toHaveProperty('isMarked');
    await store.enqueue({ ...line, isChecked: false });
    expect((await store.list())[0]).not.toHaveProperty('isMarked');
    await store.enqueue({ ...line, isChecked: true });
    expect(await store.list()).toMatchObject([{ isMarked: false }]);
  });

  it('takes an ingredient’s ticks off every plan, and puts back those not since replaced', async () => {
    const store = createInMemoryQueueStore();
    await store.enqueue({ ...line, isChecked: true });
    await store.enqueue({ planId: 2, ingredientId: 10, isChecked: true });
    await store.enqueue({ planId: 1, ingredientId: 11, isChecked: true });

    const taken = await store.dropIngredient(10);
    expect(await store.list()).toMatchObject([{ ingredientId: 11 }]);

    await store.enqueue({ ...line, isChecked: false });
    await restoreToggles(store, taken);
    expect(
      (await store.list()).filter((entry) => entry.ingredientId === 10),
    ).toMatchObject([
      { planId: 2, isChecked: true },
      { planId: 1, isChecked: false },
    ]);
  });
});

// Just enough of IndexedDB for the store: one object store, whose requests
// succeed on the next microtask and whose transactions complete after that.
function fakeIndexedDB(): {
  idb: IDBFactory;
  closeConnections: () => void;
  setMode: (mode: 'working' | 'failing' | 'hanging') => void;
} {
  const records = new Map<string, unknown>();
  let generation = 0;
  let mode: 'working' | 'failing' | 'hanging' = 'working';
  function request(answer: () => unknown): object {
    const req = {
      result: undefined as unknown,
      error: new Error('UnknownError'),
      onsuccess: null as (() => void) | null,
      onerror: null as (() => void) | null,
    };
    queueMicrotask(() => {
      if (mode === 'hanging') return;
      if (mode === 'failing') {
        req.onerror?.();
        return;
      }
      req.result = answer();
      req.onsuccess?.();
    });
    return req;
  }
  const idb = {
    open: () => {
      const opened = generation;
      const db = {
        transaction: () => {
          if (opened !== generation) throw new Error('InvalidStateError');
          const tx = {
            oncomplete: null as (() => void) | null,
            abort: () => undefined,
            objectStore: () => ({
              get: (key: string) => request(() => records.get(key)),
              getAll: () => request(() => [...records.values()]),
              put: (record: { key: string }) =>
                request(() => records.set(record.key, record)),
              delete: (key: string) => request(() => records.delete(key)),
            }),
          };
          setTimeout(() => tx.oncomplete?.(), 1);
          return tx;
        },
      };
      return request(() => db);
    },
  };
  return {
    idb: idb as unknown as IDBFactory,
    closeConnections: () => {
      generation += 1;
    },
    setMode: (next) => {
      mode = next;
    },
  };
}

describe('createIndexedDBQueueStore', () => {
  const line = { planId: 1, ingredientId: 10 };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Runs the storage's timers, up to its limit on a call that hangs.
  async function after<T>(work: Promise<T>, ms = 10_000): Promise<T> {
    const [result] = await Promise.all([work, vi.advanceTimersByTimeAsync(ms)]);
    return result;
  }

  it('reopens a connection the browser has closed, losing nothing', async () => {
    const { idb, closeConnections } = fakeIndexedDB();
    const store = createIndexedDBQueueStore(idb);
    await after(store.enqueue({ ...line, isChecked: true }));
    closeConnections();
    await after(
      store.enqueue({ planId: 1, ingredientId: 11, isChecked: true }),
    );
    // A fresh store reads what was kept, so none of it was only in memory.
    const kept = await after(createIndexedDBQueueStore(idb).list());
    expect(kept.map((entry) => entry.ingredientId)).toEqual([10, 11]);
  });

  it('removes the tap it was given, not a newer one', async () => {
    const store = createIndexedDBQueueStore(fakeIndexedDB().idb);
    await after(store.enqueue({ ...line, isChecked: true }));
    const [first] = await after(store.list());
    await after(store.enqueue({ ...line, isChecked: false }));
    await after(store.remove(1, 10, first?.queuedAt));
    const [second] = await after(store.list());
    expect(second).toMatchObject({ isChecked: false });
    await after(store.remove(1, 10, second?.queuedAt));
    expect(await after(store.list())).toEqual([]);
  });

  it.each(['failing', 'hanging'] as const)(
    'never brings back an old tap after storage has been %s',
    async (mode) => {
      const { idb, setMode } = fakeIndexedDB();
      const store = createIndexedDBQueueStore(idb);
      await after(store.enqueue({ ...line, isChecked: true }));
      await after(
        store.enqueue({ planId: 1, ingredientId: 11, isChecked: true }),
      );

      setMode(mode);
      await after(store.enqueue({ ...line, isChecked: false }));
      const [untick] = await after(store.list());
      expect(untick).toMatchObject({ ...line, isChecked: false });
      await after(store.remove(1, 10, untick?.queuedAt));

      setMode('working');
      await vi.advanceTimersByTimeAsync(30_000);
      // The tick saved before is back, and the answered line isn't.
      expect(await after(store.list())).toMatchObject([{ ingredientId: 11 }]);
      expect(await after(createIndexedDBQueueStore(idb).list())).toMatchObject([
        { ingredientId: 11 },
      ]);
    },
  );

  it('drops an ingredient’s saved tap even when storage was failing at the time', async () => {
    const { idb, setMode } = fakeIndexedDB();
    const store = createIndexedDBQueueStore(idb);
    await after(store.enqueue({ ...line, isChecked: true }));
    await after(
      store.enqueue({ planId: 1, ingredientId: 11, isChecked: true }),
    );
    setMode('failing');
    await after(store.dropIngredient(10));
    // Made after the drop, so it counts.
    await after(
      store.enqueue({ planId: 2, ingredientId: 10, isChecked: true }),
    );

    setMode('working');
    await vi.advanceTimersByTimeAsync(30_000);
    const kept = [
      { planId: 1, ingredientId: 11 },
      { planId: 2, ingredientId: 10 },
    ];
    expect(await after(store.list())).toMatchObject(kept);
    expect(await after(createIndexedDBQueueStore(idb).list())).toMatchObject(
      kept,
    );
  });

  it('leaves out a tap removed while the list was being read', async () => {
    const store = createIndexedDBQueueStore(fakeIndexedDB().idb);
    await after(store.enqueue({ ...line, isChecked: true }));
    const listing = store.list();
    await vi.advanceTimersByTimeAsync(0);
    void store.remove(1, 10);
    expect(await after(listing)).toEqual([]);
  });

  it('keeps a tap made while storage was failing, once it works again', async () => {
    const { idb, setMode } = fakeIndexedDB();
    const store = createIndexedDBQueueStore(idb);
    setMode('failing');
    await after(store.enqueue({ ...line, isChecked: true }));
    expect(await after(store.list())).toMatchObject([line]);

    setMode('working');
    const listener = vi.fn(() => void store.list());
    store.subscribe(listener);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(listener).toHaveBeenCalled();
    expect(await after(createIndexedDBQueueStore(idb).list())).toMatchObject([
      line,
    ]);
  });
});

describe('helpers', () => {
  it('entryKey composes a stable string', () => {
    expect(entryKey(3, 7)).toBe('3:7');
  });

  it('toMutationInput strips queuedAt to leave the toggle input shape', () => {
    expect(
      toMutationInput({
        planId: 1,
        ingredientId: 10,
        isChecked: true,
        queuedAt: 123,
      }),
    ).toEqual({ planId: 1, ingredientId: 10, isChecked: true });
  });
});

describe('getOfflineQueueStore', () => {
  it('returns a working in-memory store when indexedDB is unavailable', async () => {
    const original = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    Reflect.deleteProperty(globalThis, 'indexedDB');
    try {
      const store = getOfflineQueueStore();
      await store.enqueue({ planId: 1, ingredientId: 10, isChecked: true });
      expect((await store.list())[0]).toMatchObject({ ingredientId: 10 });
      expect(getOfflineQueueStore()).toBe(store);
    } finally {
      if (original !== undefined) {
        (globalThis as { indexedDB?: IDBFactory }).indexedDB = original;
      }
    }
  });
});
