/**
 * Firebase loads on demand, in two parts. Players need only Firestore; the
 * Auth part (about a third of the SDK, and on phones a sign-in frame from
 * Google as well) is fetched only for accounts: signing in, making quizzes
 * and hosting.
 */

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

function warnEmulator(err) {
  console.warn('[firebase emulators]', err.message)
}

let appBoot = null
let dbBoot = null
let authBoot = null

// '1' once this device holds a signed-in account, '0' once it is known to hold none.
export const ACCOUNT_HINT_KEY = 'pirs-auth'

/** Whether this device keeps a signed-in account; null when that is not known yet. */
export function accountHint() {
  try {
    const hint = localStorage.getItem(ACCOUNT_HINT_KEY)
    return hint === '1' ? true : hint === '0' ? false : null
  } catch {
    return null
  }
}

export function rememberAccount(signedIn) {
  try {
    localStorage.setItem(ACCOUNT_HINT_KEY, signedIn ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
}

function getApp() {
  if (!appBoot) {
    appBoot = import('firebase/app').then((m) => m.initializeApp(firebaseConfig))
    appBoot.catch(() => {
      appBoot = null
    })
  }
  return appBoot
}

/**
 * Firestore alone: all a player ever needs. On a device that keeps an account
 * Auth comes first, so Firestore starts as that account: switching user later
 * would restart its connection and strand writes still on their way.
 */
export function getDb() {
  if (!hasFirebase) return Promise.resolve(null)
  if (!dbBoot) {
    // If Auth cannot be fetched, a player can still join without it.
    const auth = accountHint() ? getAuthClient().catch(() => null) : null
    dbBoot = Promise.all([getApp(), import('firebase/firestore'), auth]).then(([app, fs]) => {
      const db = fs.getFirestore(app)
      if (firestoreEmulator) {
        try {
          const [host, port] = firestoreEmulator.split(':')
          fs.connectFirestoreEmulator(db, host, Number(port))
        } catch (err) {
          warnEmulator(err)
        }
      }
      return db
    })
    // A failed download (a dropped connection) may be tried again later.
    dbBoot.catch(() => {
      dbBoot = null
    })
  }
  return dbBoot
}

/** The Auth client, for accounts only. */
export function getAuthClient() {
  if (!hasFirebase) return Promise.resolve(null)
  if (!authBoot) {
    authBoot = Promise.all([getApp(), import('firebase/auth')]).then(([app, am]) => {
      const auth = am.getAuth(app)
      if (authEmulator) {
        try {
          am.connectAuthEmulator(auth, `http://${authEmulator}`, { disableWarnings: true })
        } catch (err) {
          warnEmulator(err)
        }
      }
      return auth
    })
    authBoot.catch(() => {
      authBoot = null
    })
  }
  return authBoot
}

/**
 * Auth and Firestore together, downloaded side by side. Callers use the
 * database only once both are ready, so its first request already carries the
 * account's token instead of reconnecting when Auth turns up.
 */
export async function getFirebase() {
  if (!hasFirebase) return { app: null, auth: null, db: null }
  const [app, auth, db] = await Promise.all([getApp(), getAuthClient(), getDb()])
  return { app, auth, db }
}

/** Starts downloading Firestore now, for a page that will need it right away. */
export function prefetchDb() {
  if (hasFirebase) getDb().catch(() => {})
}

/**
 * The REST address of a Firestore document. Pictures are read through it:
 * a separate request at low priority, so a large picture never holds up the
 * game's own updates on the same connection.
 */
export function firestoreDocUrl(path) {
  if (!hasFirebase) return null
  const origin = firestoreEmulator ? `http://${firestoreEmulator}` : 'https://firestore.googleapis.com'
  return `${origin}/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/(default)/documents/${path}`
}
