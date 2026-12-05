import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { LocaleProvider } from './i18n/LocaleContext'
import { AuthProvider } from './context/AuthContext'
import { GameProvider } from './context/GameContext'
import PortfolioPromo from './components/PortfolioPromo'
import HomePage from './pages/HomePage'
import {
  loadAccountPage,
  loadAuthPage,
  loadCreateQuizPage,
  loadHostPage,
  loadLobbyPage,
  loadPlayPage,
  loadResultsPage,
} from './routes'

const CreateQuizPage = lazy(loadCreateQuizPage)
const AuthPage = lazy(loadAuthPage)
const AccountPage = lazy(loadAccountPage)
const LobbyPage = lazy(loadLobbyPage)
const HostPage = lazy(loadHostPage)
const PlayPage = lazy(loadPlayPage)
const ResultsPage = lazy(loadResultsPage)

function RouteFallback() {
  return <div className="route-fallback" role="status" aria-live="polite" />
}

export default function App() {
  return (
    <LocaleProvider>
      <AuthProvider>
        <GameProvider>
          <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/auth" element={<AuthPage />} />
                <Route path="/account" element={<AccountPage />} />
                <Route path="/create/:quizId?" element={<CreateQuizPage />} />
                <Route path="/lobby" element={<LobbyPage />} />
                <Route path="/host" element={<HostPage />} />
                <Route path="/play" element={<PlayPage />} />
                <Route path="/results" element={<ResultsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
            <PortfolioPromo />
          </BrowserRouter>
        </GameProvider>
      </AuthProvider>
    </LocaleProvider>
  )
}
