import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/sora/400.css'
import '@fontsource/sora/500.css'
import '@fontsource/sora/600.css'
import '@fontsource/noto-sans/400.css'
import '@fontsource/noto-sans/500.css'
import '@fontsource/noto-sans/600.css'
import '@fontsource/noto-sans/700.css'
import './styles/app.css'
import App from './App.tsx'
import { ErrorBoundary } from './lib/ErrorBoundary'
import { MapStateProvider } from './state/MapState.tsx'
// No page-level smooth scroll. The window never scrolls (the shell is a fixed
// grid), so a global Lenis only swallowed wheel events and froze every inner
// scroll container: the inspector, Review, Inbox and Settings. The map owns its
// own eased zoom in MapCanvas.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initSidecar } from './lib/sidecar'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})

// The sidecar owns the library database. Start the handshake immediately but
// never block the first paint: the fixture renders until a ready event arrives,
// then the queries refetch against the real library.
void initSidecar(() => {
  void queryClient.invalidateQueries()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <MapStateProvider>
          <App />
        </MapStateProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
)
