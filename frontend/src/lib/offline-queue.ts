import type { ToggleShoppingItemCheckedInput } from '@loftys-larder/shared';

// Shopping-list ticks this device hasn't had an answer for. Every tick goes
// through here, online or not, and leaves once the server has answered, so
// closing the app loses none that was stored. It holds one entry per
// `(planId, ingredientId)`: a newer tap replaces the older one, and the last
// to reach the server wins (DEC-36).
//
// A tap is held in memory at once and copied to IndexedDB, which can fail or
// hang, on iOS above all. Until a copy or a removal gets there, memory has the
// last word. If the app closes first, a tap that never got there is lost, and
// one whose removal didn't is sent again next time.

export interface QueuedToggle {
  planId: number;
  ingredientId: number;
  isChecked: boolean;
  // Absent from an entry queued before lines could be marked.
  isMarked?: boolean;
  // When it was tapped. Also tells one tap on a line from the next, so no two
  // are the same.
  queuedAt: number;
}

export type QueuedToggleInput = Omit<QueuedToggle, 'queuedAt'> &
  Partial<Pick<QueuedToggle, 'queuedAt'>>;

export interface OfflineQueueStore {
  enqueue(entry: QueuedToggleInput): Promise<void>;
  list(): Promise<QueuedToggle[]>;
  // Given `queuedAt`, removes that tap and any older one: a newer one stays.
  remove(
    planId: number,
    ingredientId: number,
    queuedAt?: number,
  ): Promise<void>;
  // Drops every tap on an ingredient made so far, and returns those it could
  // read. Any it couldn't, while IndexedDB was failing, are dropped too.
  dropIngredient(ingredientId: number): Promise<QueuedToggle[]>;
  // Whether no newer tap has been made on the line on this page. Known as soon
  // as `enqueue` is called, before the entry is stored.
  isLatest(entry: QueuedToggle): boolean;
  subscribe(listener: () => void): () => void;
}

export function entryKey(planId: number, ingredientId: number): string {
  return `${String(planId)}:${String(ingredientId)}`;
}

export function toMutationInput(
  entry: QueuedToggle,
): ToggleShoppingItemCheckedInput {
  return {
    planId: entry.planId,
    ingredientId: entry.ingredientId,
    isChecked: entry.isChecked,
    ...(entry.isMarked !== undefined && { isMarked: entry.isMarked }),
  };
}

function byQueuedAtAsc(a: QueuedToggle, b: QueuedToggle): number {
  return a.queuedAt - b.queuedAt;
}

// Replacing an untick that hasn't been sent, a plain tick says outright that
// it's unmarked, as the untick would have cleared the mark.
function toEntry(
  input: QueuedToggleInput,
  queuedAt: number,
  replaced: QueuedToggle | undefined,
): QueuedToggle {
  const isMarked =
    input.isMarked ??
    (input.isChecked && replaced
      ? replaced.isChecked && replaced.isMarked
      : undefined);
  return {
    planId: input.planId,
    ingredientId: input.ingredientId,
    isChecked: input.isChecked,
    ...(isMarked !== undefined && { isMarked }),
    queuedAt,
  };
}

const DB_NAME = 'loftys-larder-offline-queue';
const DB_VERSION = 1;
const STORE_NAME = 'shopping-toggles';

function openDB(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('Failed to open offline queue DB'));
    };
  });
}

interface StoredRecord extends QueuedToggle {
  key: string;
}

function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

// How long IndexedDB gets to answer, and how long it's left alone once it has
// failed twice running.
const STORAGE_LIMIT_MS = 2_000;
const STORAGE_REST_MS = 30_000;

async function runTransaction<T>(
  connection: Promise<IDBDatabase>,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  let tx: IDBTransaction | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('IndexedDB took too long'));
    }, STORAGE_LIMIT_MS);
  });
  async function run(): Promise<T> {
    const started = (await connection).transaction(STORE_NAME, mode);
    tx = started;
    const result = await work(started.objectStore(STORE_NAME));
    return new Promise<T>((resolve, reject) => {
      started.oncomplete = () => {
        resolve(result);
      };
      started.onerror = () => {
        reject(started.error ?? new Error('IndexedDB transaction failed'));
      };
      started.onabort = () => {
        reject(started.error ?? new Error('IndexedDB transaction aborted'));
      };
    });
  }
  try {
    return await Promise.race([run(), limit]);
  } catch (error) {
    try {
      tx?.abort();
    } catch {
      // Already finished.
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function createQueueStore(idb: IDBFactory | null): OfflineQueueStore {
  const listeners = new Set<() => void>();
  // By line: the newest tap made on this page, the taps IndexedDB doesn't have
  // yet, and the tap up to which its copy is finished with.
  const latest = new Map<string, number>();
  const unsaved = new Map<string, QueuedToggle>();
  const removed = new Map<string, number>();
  // By ingredient: the time up to which its stored taps are dropped.
  const dropped = new Map<number, number>();
  let lastStamp = 0;
  let connection: Promise<IDBDatabase> | null = null;
  let restingUntil = 0;

  function notify(): void {
    for (const listener of listeners) listener();
  }

  // Null when IndexedDB can't do it. A second try is on a new connection, as
  // iOS closes that of an app left in the background.
  async function onStorage<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => Promise<T>,
  ): Promise<{ value: T } | null> {
    if (!idb || Date.now() < restingUntil) return null;
    for (let tries = 0; tries < 2; tries += 1) {
      const current = (connection ??= openDB(idb));
      try {
        return { value: await runTransaction(current, mode, work) };
      } catch {
        if (connection === current) connection = null;
      }
    }
    if (Date.now() >= restingUntil) {
      restingUntil = Date.now() + STORAGE_REST_MS;
      // Its ticks from an earlier visit are still waiting to be read.
      setTimeout(notify, STORAGE_REST_MS);
    }
    return null;
  }

  function read(store: IDBObjectStore, key: string) {
    return promisifyRequest(
      store.get(key) as IDBRequest<StoredRecord | undefined>,
    );
  }

  function readAll(store: IDBObjectStore) {
    return promisifyRequest(store.getAll() as IDBRequest<StoredRecord[]>);
  }

  function isDropped(entry: QueuedToggle): boolean {
    return entry.queuedAt <= (dropped.get(entry.ingredientId) ?? 0);
  }

  async function list(): Promise<QueuedToggle[]> {
    await copyToStorage();
    const stored = await onStorage('readonly', readAll);
    const entries = new Map<string, QueuedToggle>();
    for (const { key, ...entry } of stored?.value ?? []) {
      // Removed or dropped since the read began.
      if (entry.queuedAt <= (removed.get(key) ?? 0) || isDropped(entry))
        continue;
      entries.set(key, entry);
    }
    for (const [key, tap] of unsaved) {
      entries.set(key, toEntry(tap, tap.queuedAt, entries.get(key)));
    }
    return [...entries.values()].sort(byQueuedAtAsc);
  }

  async function copyToStorage(): Promise<void> {
    if (!idb || unsaved.size + removed.size + dropped.size === 0) return;
    const taps = [...unsaved];
    const removals = [...removed];
    const drops = [...dropped];
    const done = await onStorage('readwrite', async (store) => {
      // Each is checked again, as a newer tap may have been copied meanwhile.
      for (const [key, upTo] of removals) {
        if (removed.get(key) !== upTo) continue;
        const stored = await read(store, key);
        if (stored && stored.queuedAt <= upTo) {
          await promisifyRequest(store.delete(key));
        }
      }
      if (drops.length > 0) {
        for (const record of await readAll(store)) {
          if (isDropped(record))
            await promisifyRequest(store.delete(record.key));
        }
      }
      for (const [key, tap] of taps) {
        if (unsaved.get(key) !== tap) continue;
        const entry = toEntry(tap, tap.queuedAt, await read(store, key));
        await promisifyRequest(store.put({ key, ...entry }));
      }
    });
    if (!done) return;
    for (const [key, upTo] of removals) {
      if (removed.get(key) === upTo) removed.delete(key);
    }
    for (const [id, upTo] of drops) {
      if (dropped.get(id) === upTo) dropped.delete(id);
    }
    for (const [key, tap] of taps) {
      if (unsaved.get(key) === tap) unsaved.delete(key);
    }
  }

  return {
    async enqueue(input) {
      const key = entryKey(input.planId, input.ingredientId);
      const queuedAt = input.queuedAt ?? Math.max(Date.now(), lastStamp + 1);
      lastStamp = Math.max(lastStamp, queuedAt);
      latest.set(key, queuedAt);
      removed.delete(key);
      unsaved.set(key, toEntry(input, queuedAt, unsaved.get(key)));
      notify();
      await copyToStorage();
    },
    list,
    async remove(planId, ingredientId, queuedAt = Number.MAX_SAFE_INTEGER) {
      const key = entryKey(planId, ingredientId);
      const tap = unsaved.get(key);
      const isHeld = tap !== undefined && tap.queuedAt <= queuedAt;
      if (isHeld) unsaved.delete(key);
      if (idb) removed.set(key, queuedAt);
      if (isHeld || idb) notify();
      await copyToStorage();
    },
    async dropIngredient(ingredientId) {
      const upTo = Math.max(Date.now(), lastStamp);
      lastStamp = upTo;
      const taken = (await list()).filter(
        (entry) =>
          entry.ingredientId === ingredientId && entry.queuedAt <= upTo,
      );
      for (const [key, tap] of unsaved) {
        if (tap.ingredientId === ingredientId && tap.queuedAt <= upTo) {
          unsaved.delete(key);
        }
      }
      if (idb) dropped.set(ingredientId, upTo);
      notify();
      await copyToStorage();
      return taken;
    },
    isLatest(entry) {
      const known = latest.get(entryKey(entry.planId, entry.ingredientId));
      return known === undefined || known <= entry.queuedAt;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function createInMemoryQueueStore(): OfflineQueueStore {
  return createQueueStore(null);
}

export function createIndexedDBQueueStore(idb: IDBFactory): OfflineQueueStore {
  return createQueueStore(idb);
}

// Puts back what `dropIngredient` returned, apart from lines tapped since.
export async function restoreToggles(
  store: OfflineQueueStore,
  entries: readonly QueuedToggle[],
): Promise<void> {
  for (const entry of entries) {
    if (store.isLatest(entry)) await store.enqueue(entry);
  }
}

let sharedStore: OfflineQueueStore | null = null;

export function getOfflineQueueStore(): OfflineQueueStore {
  if (sharedStore) return sharedStore;
  const idb =
    typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
      ? (globalThis as { indexedDB?: IDBFactory }).indexedDB
      : undefined;
  sharedStore = idb
    ? createIndexedDBQueueStore(idb)
    : createInMemoryQueueStore();
  return sharedStore;
}

export function __resetOfflineQueueStoreForTests(
  store: OfflineQueueStore | null = null,
): void {
  sharedStore = store;
}
