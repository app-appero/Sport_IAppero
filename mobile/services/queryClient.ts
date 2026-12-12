import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, focusManager, onlineManager } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';

import { chunkedStorage } from '@/services/chunkedStorage';

/** A persisted snapshot older than this is discarded instead of shown as "stale". */
export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let wired = false;

/** Connect React Query to the device: connectivity and app foreground/background. */
function wireDeviceState() {
  if (wired) return;
  wired = true;

  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      // isInternetReachable is null until probed; only an explicit false means offline.
      setOnline(Boolean(state.isConnected) && state.isInternetReachable !== false);
    }),
  );

  if (Platform.OS !== 'web') {
    AppState.addEventListener('change', (status) => {
      focusManager.setFocused(status === 'active');
    });
  }
}

/** Old single-row snapshot: over ~2 MB Android cannot read it back. Removed without reading it. */
const LEGACY_CACHE_KEY = 'sport-iappero-query-cache';
let legacyDiscarded = false;

function discardLegacyCache() {
  if (legacyDiscarded) return;
  legacyDiscarded = true;
  AsyncStorage.removeItem(LEGACY_CACHE_KEY).catch(() => {});
}

export function createQueryClient() {
  wireDeviceState();
  discardLegacyCache();
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        refetchOnWindowFocus: false,
        // Must outlive the persister maxAge, otherwise restored data is garbage-collected.
        gcTime: CACHE_MAX_AGE_MS,
        // Polling pauses in background (focusManager) and while offline.
        refetchIntervalInBackground: false,
      },
    },
  });
}

export const queryPersister = createAsyncStoragePersister({
  // Split into rows under 1 MB: the snapshot (feed + per-sport predictions) easily exceeds 2 MB.
  storage: chunkedStorage,
  key: 'sport-iappero-query-cache-v2',
  throttleTime: 1000,
});
