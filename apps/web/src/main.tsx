// First: the data kept under the app's former name (Tabiya) moves to the current names.
import './legacyNames';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ApiError } from './api';
import { App } from './App';
import { keepOfflineQueries, persistOptions } from './offline/persist';
import { isNative } from './native';
import { registerServiceWorker } from './pwa';
import { SettingsProvider } from './settings';
import './styles.css';

registerServiceWorker();
// Mobile app: back from Lichess OAuth on the app's own address.
if (isNative()) void import('./local/lichessLogin').then((m) => m.listenForLichessCallback());

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // A 404 is an answer (e.g. statistics not on the device), not a failure: retried, the page
      // would wait several seconds for the same answer.
      retry: (failures, error) => !(error instanceof ApiError && error.status === 404) && failures < 3,
    },
    // Changes run at once, even offline (they are on the device; Lichess calls fail with a message).
    mutations: { networkMode: 'always' },
  },
});
keepOfflineQueries(queryClient);
// TanStack assumes it starts online: opened offline, queries would fail (instead of waiting) and
// nothing would be refetched when the connection comes back.
onlineManager.setOnline(navigator.onLine);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <SettingsProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <App />
        </BrowserRouter>
      </SettingsProvider>
    </PersistQueryClientProvider>
  </StrictMode>,
);
