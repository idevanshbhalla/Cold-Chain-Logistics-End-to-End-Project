import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppShell } from './components/AppShell'
import { CopilotProvider } from './hooks/copilot'
import { ApiError } from './lib/api'
import { EmptyState, Skeleton } from './components/ui/primitives'
import CommandCenter from './pages/CommandCenter'

const FleetIntelligence = lazy(() => import('./pages/FleetIntelligence'))
const Copilot = lazy(() => import('./pages/Copilot'))
const RiskIncidents = lazy(() => import('./pages/RiskIncidents'))
const Compliance = lazy(() => import('./pages/Compliance'))
const AgentActivity = lazy(() => import('./pages/AgentActivity'))
const Settings = lazy(() => import('./pages/Settings'))

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Retry transient failures once; never retry validation errors.
      retry: (count, err) => count < 1 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
    },
  },
})

function PageFallback() {
  return (
    <div className="space-y-3 p-4">
      <Skeleton className="h-16" />
      <Skeleton className="h-64" />
    </div>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <CopilotProvider>
          <AppShell>
            <Suspense fallback={<PageFallback />}>
              <Routes>
                <Route path="/" element={<CommandCenter />} />
                <Route path="/fleet" element={<FleetIntelligence />} />
                <Route path="/copilot" element={<Copilot />} />
                <Route path="/incidents" element={<RiskIncidents />} />
                <Route path="/compliance" element={<Compliance />} />
                <Route path="/activity" element={<AgentActivity />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="*" element={<EmptyState title="Page not found">Use the navigation on the left.</EmptyState>} />
              </Routes>
            </Suspense>
          </AppShell>
        </CopilotProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
