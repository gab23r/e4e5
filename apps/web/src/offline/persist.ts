/**
 * Offline data: the query cache is kept in IndexedDB, so the app opens and trains without network
 * (the service worker keeps the app itself). Only what the offline pages need is kept: account,
 * repertoires, move cards, gap report (reach probabilities: depth of the lines), position
 * statistics already seen (opponent's replies in "Jouer les lignes").
 *
 * The cache is dropped when CACHE_VERSION changes and after MAX_AGE without opening the app. It is
 * kept across builds: the gap report takes seconds to compute on the device, and the training
 * page waits for it (depth of the lines); the restored queries are refetched in the background.
 */
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import type { Query, QueryClient } from '@tanstack/react-query';
import { del, get, set } from 'idb-keyval';
import { movedStore } from '../legacyNames';

// Formerly 'tabiya-cache' (the app's former name): moved once.
const { store, ready } = movedStore('tabiya-cache', 'e4e5-cache', 'queries');

export const persister = createAsyncStoragePersister({
  storage: {
    getItem: (key) => ready.then(() => get<string>(key, store)).then((v) => v ?? null),
    setItem: (key, value: string) => ready.then(() => set(key, value, store)),
    removeItem: (key) => ready.then(() => del(key, store)),
  },
  key: 'queries',
  throttleTime: 2000,
});

/**
 * Also the gcTime of the kept queries, so it must stay under the largest setTimeout delay
 * (2^31 - 1 ms, 24.8 days): above it the timer fires at once and every restored query is dropped.
 */
export const MAX_AGE = 20 * 86_400_000;
/** Bump when the shape of a kept answer changes (api.ts): drops the cache saved by older versions. */
const CACHE_VERSION = '2';
const KEPT = ['me', 'repertoires', 'repertoire', 'cards', 'gaps', 'explorer'];

/** Kept queries stay in memory as long as on the device (else unused ones would not be saved). */
export function keepOfflineQueries(qc: QueryClient) {
  for (const key of KEPT) qc.setQueryDefaults([key], { gcTime: MAX_AGE });
}

export const persistOptions = {
  persister,
  maxAge: MAX_AGE,
  buster: CACHE_VERSION,
  dehydrateOptions: {
    // With data, even when the last refetch failed (status "error" offline keeps the data).
    shouldDehydrateQuery: (q: Query) => q.state.data !== undefined && KEPT.includes(String(q.queryKey[0])),
  },
};
