import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ACCOUNT_HINT_KEY, accountHint, getAuthClient, hasFirebase, rememberAccount } from '../lib/firebase'
import { idle } from '../lib/idle'
import {
  getLocalSession,
  localSignIn,
  localSignOut,
  localSignUp,
} from '../lib/localAuth'
import { loadSession } from '../lib/session'

const AuthContext = createContext(null)

const METHODS = { 'google.com': 'google', password: 'password' }

function mapFirebaseUser(u) {
  if (!u) return null
  const methods = (u.providerData || []).map((p) => METHODS[p?.providerId]).filter(Boolean)
  return {
    id: u.uid,
    email: u.email,
    displayName: u.displayName || u.email?.split('@')[0] || 'User',
    provider: 'firebase',
    // How this account signs in: 'google', 'password' or both.
    methods: methods.length ? methods : ['password'],
    createdAt: Date.parse(u.metadata?.creationTime || '') || null,
  }
}

/** Pages that need the account at once: signing in, the account page, making a quiz, and every screen of a game this tab hosts. */
function needsAccountNow() {
  const { pathname, search } = window.location
  if (/\/(auth|account)\/?$/.test(pathname) || /\/create(\/|$)/.test(pathname)) return true
  if (new URLSearchParams(search).get('host') === '1') return true
  if (/\/(lobby|host|play|results)\/?$/.test(pathname)) return loadSession()?.role === 'host'
  return false
}

/**
 * Whether Firebase has kept a signed-in account on this device, read straight
 * from its storage so the Auth SDK need not be downloaded to find out. null
 * when that cannot be told.
 */
function storedAccount() {
  const isUserKey = (key) => String(key).startsWith('firebase:authUser:')
  try {
    for (let i = 0; i < localStorage.length; i++) {
      if (isUserKey(localStorage.key(i))) return Promise.resolve(true)
    }
  } catch {
    return Promise.resolve(null)
  }
  if (typeof indexedDB === 'undefined') return Promise.resolve(false)
  return new Promise((resolve) => {
    let req
    try {
      req = indexedDB.open('firebaseLocalStorageDb')
    } catch {
      resolve(null)
      return
    }
    // The database does not exist yet: nothing was ever kept, and it must not be created here.
    req.onupgradeneeded = () => req.transaction.abort()
    req.onerror = () => resolve(false)
    req.onsuccess = () => {
      const db = req.result
      const done = (value) => {
        db.close()
        resolve(value)
      }
      try {
        if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
          done(false)
          return
        }
        const keys = db
          .transaction('firebaseLocalStorage', 'readonly')
          .objectStore('firebaseLocalStorage')
          .getAllKeys()
        keys.onsuccess = () => done(keys.result.some(isUserKey))
        keys.onerror = () => done(null)
      } catch {
        done(null)
      }
    }
  })
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => getLocalSession())
  // Known: the account was read, or this device is known to have none.
  const [known, setKnown] = useState(() => !hasFirebase || accountHint() === false)
  const hydration = useRef(null)
  const alive = useRef(true)

  /**
   * Loads Auth and follows the signed-in account; resolves with the user once
   * it is known. Players never get here: they need no account.
   */
  const hydrate = useCallback(() => {
    if (!hasFirebase) return Promise.resolve(getLocalSession())
    if (hydration.current) return hydration.current
    const run = (async () => {
      const [auth, { getRedirectResult, onAuthStateChanged }] = await Promise.all([
        getAuthClient(),
        import('firebase/auth'),
      ])
      getRedirectResult(auth).catch(() => {})
      return new Promise((resolve) => {
        onAuthStateChanged(auth, (next) => {
          rememberAccount(Boolean(next))
          const mapped = mapFirebaseUser(next) || getLocalSession()
          if (alive.current) {
            setUser(mapped)
            setKnown(true)
          }
          resolve(mapped)
        })
      })
    })()
    hydration.current = run
    run.catch(() => {
      // A failed download may be tried again; until then the device counts as signed out.
      hydration.current = null
      if (alive.current) {
        setUser(getLocalSession())
        setKnown(true)
      }
    })
    return run
  }, [])

  /** The account, loading Auth first if needed; null when signed out or offline. */
  const ensureAuth = useCallback(() => hydrate().catch(() => getLocalSession()), [hydrate])

  /**
   * On pages without a game: loads the account while idle, but only on a
   * device that has one. Players on a fresh phone never download Auth.
   */
  const warmAccount = useCallback(() => {
    if (!hasFirebase || hydration.current) return () => {}
    let cancel = () => {}
    let live = true
    const later = () => {
      if (live) cancel = idle(() => hydrate().catch(() => {}), 2500)
    }
    const hint = accountHint()
    if (hint === true) later()
    else if (hint === null) {
      storedAccount().then((has) => {
        if (has === false) {
          rememberAccount(false)
          if (alive.current) setKnown(true)
        } else later()
      })
    }
    return () => {
      live = false
      cancel()
    }
  }, [hydrate])

  useEffect(() => {
    alive.current = true
    if (!hasFirebase) return undefined
    if (needsAccountNow()) hydrate().catch(() => {})
    // Signing in on another tab reaches this one too, unless it is busy playing.
    const onStorage = (e) => {
      if (e.key === ACCOUNT_HINT_KEY && e.newValue === '1' && loadSession()?.role !== 'player') {
        hydrate().catch(() => {})
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      alive.current = false
      window.removeEventListener('storage', onStorage)
    }
  }, [hydrate])

  const signUp = useCallback(
    async ({ email, password, displayName }) => {
      if (hasFirebase) {
        try {
          await hydrate()
          const auth = await getAuthClient()
          const { createUserWithEmailAndPassword, updateProfile } = await import('firebase/auth')
          const cred = await createUserWithEmailAndPassword(auth, email.trim(), password)
          const name = (displayName || email.split('@')[0]).trim().slice(0, 32)
          if (name) await updateProfile(cred.user, { displayName: name })
          setUser(mapFirebaseUser({ ...cred.user, displayName: name }))
          return { ok: true }
        } catch (err) {
          if (err.code === 'auth/email-already-in-use') return { ok: false, error: 'exists' }
          if (err.code === 'auth/weak-password' || err.code === 'auth/invalid-email') {
            return { ok: false, error: 'invalid' }
          }
          return { ok: false, error: err.message || 'failed' }
        }
      }
      const res = await localSignUp({ email, password, displayName })
      if (res.ok && res.user) setUser(res.user)
      return res
    },
    [hydrate],
  )

  const signIn = useCallback(
    async ({ email, password }) => {
      if (hasFirebase) {
        try {
          await hydrate()
          const auth = await getAuthClient()
          const { signInWithEmailAndPassword } = await import('firebase/auth')
          await signInWithEmailAndPassword(auth, email.trim(), password)
          return { ok: true }
        } catch {
          return { ok: false, error: 'invalid_creds' }
        }
      }
      const res = await localSignIn({ email, password })
      if (res.ok) setUser(res.user)
      return res
    },
    [hydrate],
  )

  const signInWithGoogle = useCallback(async () => {
    if (!hasFirebase) return { ok: false, error: 'no_cloud' }
    const auth = await getAuthClient()
    // Follow the account before the window opens; this is instant on the sign-in page.
    hydrate().catch(() => {})
    const { GoogleAuthProvider, signInWithPopup, signInWithRedirect } = await import('firebase/auth')
    const provider = new GoogleAuthProvider()
    provider.setCustomParameters({ prompt: 'select_account' })
    try {
      await signInWithPopup(auth, provider)
      return { ok: true }
    } catch (err) {
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        return { ok: false, error: 'cancelled' }
      }
      if (
        err.code === 'auth/popup-blocked' ||
        err.code === 'auth/operation-not-supported-in-this-environment'
      ) {
        try {
          await signInWithRedirect(auth, provider)
          return { ok: true, redirecting: true }
        } catch (redirectErr) {
          return { ok: false, error: redirectErr.message || 'failed' }
        }
      }
      return { ok: false, error: err.message || 'failed' }
    }
  }, [hydrate])

  const signOut = useCallback(async () => {
    if (hasFirebase) {
      try {
        const auth = await getAuthClient()
        const { signOut: firebaseSignOut } = await import('firebase/auth')
        await firebaseSignOut(auth)
      } catch {
        /* ignore */
      }
      rememberAccount(false)
    }
    localSignOut()
    setUser(null)
  }, [])

  /** Reads the account again after the account page changed it (a new name, say). */
  const refreshUser = useCallback(async () => {
    const auth = hasFirebase ? await getAuthClient().catch(() => null) : null
    const next = mapFirebaseUser(auth?.currentUser) || getLocalSession()
    if (alive.current) setUser(next)
    return next
  }, [])

  const value = useMemo(
    () => ({
      user,
      loading: !known,
      isConfigured: hasFirebase,
      cloudEnabled: hasFirebase,
      ensureAuth,
      warmAccount,
      signUp,
      signIn,
      signInWithGoogle,
      signOut,
      refreshUser,
    }),
    [user, known, ensureAuth, warmAccount, signUp, signIn, signInWithGoogle, signOut, refreshUser],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
