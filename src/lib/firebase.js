/** Firebase is loaded on demand — keeps first paint free of the ~350KB SDK. */

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

export const hasFirebase = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId,
)

// Local emulators are honoured in development builds only, so a stray
// variable can never point a production build at localhost.
const authEmulator = import.meta.env.DEV ? import.meta.env.VITE_FIREBASE_AUTH_EMULATOR || '' : ''
const firestoreEmulator = import.meta.env.DEV ? import.meta.env.VITE_FIRESTORE_EMULATOR || '' : ''

const GAME_APP_NAME = 'pirs-game'

function loadSdk() {
  return Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')])
}

function attachEmulators(auth, db, authMod, fsMod) {
  try {
    if (authEmulator) {
      authMod.connectAuthEmulator(auth, `http://${authEmulator}`, { disableWarnings: true })
    }
    if (firestoreEmulator) {
      const [host, port] = firestoreEmulator.split(':')
      fsMod.connectFirestoreEmulator(db, host, Number(port))
    }
  } catch (err) {
    console.warn('[firebase emulators]', err.message)
  }
}

let boot = null

export function getFirebase() {
  if (!hasFirebase) return Promise.resolve({ app: null, auth: null, db: null })
  if (boot) return boot
  boot = loadSdk().then(([appMod, authMod, fsMod]) => {
    const app = appMod.initializeApp(firebaseConfig)
    const auth = authMod.getAuth(app)
    const db = fsMod.getFirestore(app)
    attachEmulators(auth, db, authMod, fsMod)
    return { app, auth, db }
  })
  return boot
}

let gameBoot = null

/**
 * Game rooms run on a second Firebase app with its own anonymous sign-in.
 * Every device gets a stable game identity that the security rules can check,
 * and signing in or out of an account never changes who owns a seat or a room.
 */
export function getGameFirebase() {
  if (!hasFirebase) return Promise.reject(new Error('firebase_not_configured'))
  if (gameBoot) return gameBoot
  gameBoot = loadSdk().then(async ([appMod, authMod, fsMod]) => {
    const app =
      appMod.getApps().find((a) => a.name === GAME_APP_NAME) ||
      appMod.initializeApp(firebaseConfig, GAME_APP_NAME)
    let auth
    try {
      auth = authMod.initializeAuth(app, {
        persistence: [authMod.indexedDBLocalPersistence, authMod.browserLocalPersistence],
      })
    } catch {
      auth = authMod.getAuth(app)
    }
    const db = fsMod.getFirestore(app)
    attachEmulators(auth, db, authMod, fsMod)
    await auth.authStateReady()
    if (!auth.currentUser) await authMod.signInAnonymously(auth)
    return { app, auth, db }
  })
  gameBoot.catch(() => {
    gameBoot = null
  })
  return gameBoot
}

/** Warm the SDK in the background without blocking UI. */
export function prefetchFirebase() {
  if (!hasFirebase || typeof window === 'undefined') return
  const run = () => {
    getFirebase().catch(() => {})
  }
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 2500 })
  else window.setTimeout(run, 1200)
}
