/**
 * Route files load on demand. Pages call these ahead of time: the lobby while
 * a join is on its way, the game screens while players wait in the lobby, so
 * no screen waits for its code at the moment a question starts.
 */
export const loadCreateQuizPage = () => import('./pages/CreateQuizPage')
export const loadAuthPage = () => import('./pages/AuthPage')
export const loadAccountPage = () => import('./pages/AccountPage')
export const loadLobbyPage = () => import('./pages/LobbyPage')
export const loadHostPage = () => import('./pages/HostPage')
export const loadPlayPage = () => import('./pages/PlayPage')
export const loadResultsPage = () => import('./pages/ResultsPage')

/** Fetches route files without waiting for them; a failure only means they load later. */
export function preloadRoutes(...loaders) {
  loaders.forEach((load) => load().catch(() => {}))
}
