'use client'

import { apiFetch } from '@/lib/api'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { ApiResult, User } from '@/lib/types'

const KEYS = {
  bangmioToken: 'bangmio_token',
  bangmioUser: 'bangmio_user',
  bgmToken: 'bgm_token_cached',
  bgmProfile: 'bgm_user_profile',
  bangumiToken: 'bangumi_token',
  bangumiUser: 'bangumi_user'
} as const

type AuthKind = 'bangmio' | 'bangumi'
type RequestOptions = { authenticate?: boolean; retry?: boolean; tokenKind?: AuthKind }
type AuthContextValue = {
  ready: boolean
  token: string
  bgmToken: string
  user: User | null
  account: User | null
  kind: AuthKind | null
  isAuthenticated: boolean
  isBangmioUser: boolean
  isBound: boolean
  showBindModal: boolean
  setShowBindModal: (visible: boolean) => void
  bindBangumi: (bangumiToken: string) => Promise<void>
  getOAuthBindUrl: () => Promise<string>
  setAuth: (token: string, user: User, kind?: AuthKind) => void
  refreshBangmioToken: () => Promise<string | null>
  fetchBgmToken: () => Promise<string | null>
  fetchBgmUserProfile: () => Promise<User | null>
  request: <T>(path: string, init?: RequestInit, options?: RequestOptions) => Promise<ApiResult<T>>
  logout: () => void
}

const COOKIE_AUTH = '__bangumi_cookie__'
// The Worker can spend 8s on /me, 2.5s each on status and UID, and 2s on bgm.tv.
const SESSION_TIMEOUT_MS = 18000

class EmailAccountsDisabled extends Error {}

const AuthContext = createContext<AuthContextValue | null>(null)

function readJson<T>(value: string | null): T | null {
  try {
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

function migrateLegacyStorage() {
  const legacyToken = localStorage.getItem(KEYS.bangmioToken)
  if (legacyToken && legacyToken.split('.').length !== 3) {
    if (!localStorage.getItem(KEYS.bangumiToken))
      localStorage.setItem(KEYS.bangumiToken, legacyToken)
    localStorage.removeItem(KEYS.bangmioToken)
  }
  const legacyUser = readJson<User>(localStorage.getItem(KEYS.bangmioUser))
  if (legacyUser && !legacyUser.email) {
    if (!localStorage.getItem(KEYS.bangumiUser))
      localStorage.setItem(KEYS.bangumiUser, JSON.stringify(legacyUser))
    localStorage.removeItem(KEYS.bangmioUser)
  }
}

function apiPath(path: string) {
  return path.startsWith('/api/') ? path : `/api/v1${path}`
}

async function readBangumiProfile(
  accessToken = '',
  signal?: AbortSignal,
  retryUnavailable = false
): Promise<User | null> {
  const response = await fetch(apiPath('/user/me'), {
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers: {
      Accept: 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
    }
  })
  // Only retry this read, never an OAuth code or a token write. Share the original deadline.
  if (response.status === 503 && retryUnavailable && !signal?.aborted) {
    return readBangumiProfile(accessToken, signal)
  }
  if (!response.ok) return null
  const payload = (await response.json().catch(() => ({}))) as ApiResult<User>
  return payload.data?.username ? payload.data : null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [token, setToken] = useState('')
  const [bgmToken, setBgmToken] = useState('')
  const [user, setUser] = useState<User | null>(null)
  const [account, setAccount] = useState<User | null>(null)
  const [kind, setKind] = useState<AuthKind | null>(null)
  const [showBindModal, setShowBindModal] = useState(false)
  const refreshPromise = useRef<Promise<string | null> | null>(null)
  const recoveryRef = useRef<AbortController | null>(null)

  const persistBgmToken = useCallback((nextToken: string) => {
    localStorage.removeItem(KEYS.bgmToken)
    setBgmToken(nextToken)
  }, [])

  const fetchBgmToken = useCallback(
    async (signal?: AbortSignal) => {
      const jwt = localStorage.getItem(KEYS.bangmioToken) || ''
      if (!jwt) return null
      const response = await fetch(apiPath('/auth/bgm-token'), {
        credentials: 'include',
        signal,
        headers: { Accept: 'application/json', Authorization: `Bearer ${jwt}` }
      })
      if (response.status === 410) throw new EmailAccountsDisabled('请使用 Bangumi 登录')
      const payload = (await response.json().catch(() => ({}))) as ApiResult<{
        available?: boolean
        bgmToken?: string
      }>
      if (signal?.aborted || !response.ok || (!payload.data?.available && !payload.data?.bgmToken))
        return null
      const legacyToken = payload.data?.bgmToken || ''
      persistBgmToken(legacyToken)
      return legacyToken
    },
    [persistBgmToken]
  )

  const fetchBgmUserProfile = useCallback(async () => {
    if (!localStorage.getItem(KEYS.bangmioToken)) return null
    const profile = await readBangumiProfile(bgmToken || (await fetchBgmToken()) || '')
    if (!profile) return null
    localStorage.setItem(KEYS.bgmProfile, JSON.stringify(profile))
    setUser(profile)
    return profile
  }, [bgmToken, fetchBgmToken])

  const refreshBangmioToken = useCallback(async () => {
    if (refreshPromise.current) return refreshPromise.current
    refreshPromise.current = (async () => {
      const current = localStorage.getItem(KEYS.bangmioToken) || ''
      if (!current) return null
      const response = await fetch(apiPath('/auth/refresh'), {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${current}` }
      })
      const payload = (await response.json().catch(() => ({}))) as ApiResult<{
        token?: string
        user?: User
      }>
      if (!response.ok || !payload.data?.token) return null
      localStorage.setItem(KEYS.bangmioToken, payload.data.token)
      if (payload.data.user)
        localStorage.setItem(KEYS.bangmioUser, JSON.stringify(payload.data.user))
      setToken(payload.data.token)
      if (payload.data.user) setAccount(payload.data.user)
      await fetchBgmToken()
      return payload.data.token
    })().finally(() => {
      refreshPromise.current = null
    })
    return refreshPromise.current
  }, [fetchBgmToken])

  const request = useCallback(
    async <T,>(path: string, init: RequestInit = {}, options: RequestOptions = {}) => {
      const authenticate = options.authenticate !== false
      const requestedKind = options.tokenKind
      const currentKind: AuthKind =
        requestedKind ||
        (path.startsWith('/auth/') ? 'bangmio' : kind === 'bangumi' ? 'bangumi' : 'bangumi')
      const useBangmioToken = currentKind === 'bangmio'
      let currentToken = useBangmioToken
        ? token || localStorage.getItem(KEYS.bangmioToken) || ''
        : requestedKind === 'bangumi' || kind === 'bangumi'
          ? token && token !== COOKIE_AUTH
            ? token
            : bgmToken
          : bgmToken
      if (!currentToken && !useBangmioToken && kind === 'bangmio' && account?.bgmUid) {
        currentToken = (await fetchBgmToken()) || ''
      }
      const currentUser = user
      const perform = async (accessToken: string) => {
        const headers = new Headers(init.headers)
        headers.set('Accept', 'application/json')
        if (init.body && !headers.has('Content-Type'))
          headers.set('Content-Type', 'application/json')
        if (authenticate && accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
        if (authenticate && currentKind === 'bangumi' && currentUser?.username)
          headers.set('X-Bangumi-Username', String(currentUser.username))
        return apiFetch<T>(path, {
          ...init,
          headers,
          ...(authenticate ? { cache: 'no-store' } : {})
        })
      }
      try {
        return await perform(currentToken)
      } catch (error) {
        if (
          authenticate &&
          options.retry !== false &&
          useBangmioToken &&
          (error as { status?: number }).status === 401
        ) {
          const refreshed = await refreshBangmioToken()
          if (refreshed) return perform(localStorage.getItem(KEYS.bangmioToken) || '')
        }
        throw error
      }
    },
    [account, bgmToken, fetchBgmToken, kind, refreshBangmioToken, token, user]
  )

  const setAuth = useCallback(
    (nextToken: string, nextUser: User, nextKind: AuthKind = 'bangmio') => {
      recoveryRef.current?.abort()
      if (nextKind === 'bangmio') {
        localStorage.setItem(KEYS.bangmioToken, nextToken)
        localStorage.setItem(KEYS.bangmioUser, JSON.stringify(nextUser))
        localStorage.removeItem(KEYS.bangumiToken)
        localStorage.removeItem(KEYS.bangumiUser)
        setAccount(nextUser)
        setToken(nextToken)
        setKind('bangmio')
        setUser(readJson<User>(localStorage.getItem(KEYS.bgmProfile)) || nextUser)
      } else {
        localStorage.removeItem(KEYS.bangumiToken)
        localStorage.setItem(KEYS.bangumiUser, JSON.stringify(nextUser))
        localStorage.removeItem(KEYS.bangmioToken)
        localStorage.removeItem(KEYS.bangmioUser)
        localStorage.removeItem(KEYS.bgmToken)
        localStorage.removeItem(KEYS.bgmProfile)
        setToken(COOKIE_AUTH)
        setBgmToken('')
        setAccount(null)
        setKind('bangumi')
        setUser(nextUser)
      }
      setReady(true)
    },
    []
  )

  const bindBangumi = useCallback(
    async (bangumiToken: string) => {
      const jwt = localStorage.getItem(KEYS.bangmioToken) || ''
      if (!jwt) throw new Error('请先登录 Bangmio 账号')
      const response = await fetch(apiPath('/auth/bind-bangumi'), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`
        },
        body: JSON.stringify({ bangumiToken })
      })
      const payload = (await response.json().catch(() => ({}))) as ApiResult<{
        token?: string
        user?: User
      }>
      if (!response.ok || !payload.data?.token || !payload.data.user)
        throw new Error(payload.error || '绑定失败')
      localStorage.setItem(KEYS.bangmioToken, payload.data.token)
      localStorage.setItem(KEYS.bangmioUser, JSON.stringify(payload.data.user))
      persistBgmToken('')
      setToken(payload.data.token)
      setAccount(payload.data.user)
      setKind('bangmio')
      await fetchBgmUserProfile()
    },
    [fetchBgmUserProfile, persistBgmToken]
  )

  const getOAuthBindUrl = useCallback(async () => {
    const jwt = localStorage.getItem(KEYS.bangmioToken) || ''
    if (!jwt) throw new Error('请先登录 Bangmio 账号')
    const response = await fetch(apiPath('/auth/oauth-bind-url'), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${jwt}` }
    })
    const payload = (await response.json().catch(() => ({}))) as ApiResult<{ url?: string }>
    if (!response.ok || !payload.data?.url)
      throw new Error(payload.error || '无法发起 Bangumi 授权')
    return payload.data.url
  }, [])
  const logout = useCallback(() => {
    recoveryRef.current?.abort()
    void fetch(apiPath('/user/logout'), { method: 'POST', credentials: 'include' })
    Object.values(KEYS).forEach(key => localStorage.removeItem(key))
    localStorage.removeItem('bangmio_oauth_flow')
    setToken('')
    setBgmToken('')
    setUser(null)
    setAccount(null)
    setKind(null)
    setShowBindModal(false)
    setReady(true)
  }, [])

  useEffect(() => {
    // A legacy token migration can race the callback and overwrite its new session cookies.
    if (window.location.pathname === '/login/callback') {
      setReady(true)
      return
    }
    migrateLegacyStorage()
    const recovery = new AbortController()
    recoveryRef.current = recovery
    const requestSignal = () =>
      AbortSignal.any([recovery.signal, AbortSignal.timeout(SESSION_TIMEOUT_MS)])

    void (async () => {
      const storedBangmioToken = localStorage.getItem(KEYS.bangmioToken) || ''
      if (storedBangmioToken) {
        let retired = false
        let profile: User | null = null
        try {
          const signal = requestSignal()
          const accessToken = await fetchBgmToken(signal)
          if (!signal.aborted) profile = await readBangumiProfile(accessToken || '', signal)
        } catch (error) {
          retired = error instanceof EmailAccountsDisabled
        }
        if (recovery.signal.aborted) return
        if (!retired) {
          if (profile) localStorage.setItem(KEYS.bgmProfile, JSON.stringify(profile))
          const storedAccount = readJson<User>(localStorage.getItem(KEYS.bangmioUser))
          setKind('bangmio')
          setToken(storedBangmioToken)
          setAccount(storedAccount)
          setUser(profile || readJson<User>(localStorage.getItem(KEYS.bgmProfile)) || storedAccount)
          return
        }
        for (const key of [KEYS.bangmioToken, KEYS.bangmioUser, KEYS.bgmToken, KEYS.bgmProfile])
          localStorage.removeItem(key)
      }

      const storedBangumiToken = localStorage.getItem(KEYS.bangumiToken) || ''
      if (storedBangumiToken) {
        const response = await fetch(apiPath('/user/auth'), {
          method: 'POST',
          credentials: 'include',
          signal: requestSignal(),
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ token: storedBangumiToken })
        }).catch(() => null)
        const payload = (await response?.json().catch(() => null)) as ApiResult<{
          user: User
        }> | null
        if (recovery.signal.aborted) return
        if (response?.ok && payload?.data?.user) {
          setAuth('', payload.data.user, 'bangumi')
          return
        }
        if (response?.status === 401) {
          localStorage.removeItem(KEYS.bangumiToken)
          localStorage.removeItem(KEYS.bangumiUser)
        }
      }

      const profile = await readBangumiProfile('', requestSignal(), true)
      if (!recovery.signal.aborted && profile) setAuth('', profile, 'bangumi')
    })()
      .catch(() => null)
      .finally(() => {
        if (!recovery.signal.aborted) setReady(true)
        if (recoveryRef.current === recovery) recoveryRef.current = null
      })
    return () => recovery.abort()
  }, [fetchBgmToken, setAuth])

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      token,
      bgmToken,
      user,
      account,
      kind,
      isAuthenticated: Boolean(token),
      isBangmioUser: kind === 'bangmio',
      isBound: kind === 'bangumi' || Boolean(account?.bgmUid || bgmToken),
      showBindModal,
      setShowBindModal,
      bindBangumi,
      getOAuthBindUrl,
      setAuth,
      refreshBangmioToken,
      fetchBgmToken,
      fetchBgmUserProfile,
      request,
      logout
    }),
    [
      account,
      bgmToken,
      bindBangumi,
      fetchBgmToken,
      fetchBgmUserProfile,
      getOAuthBindUrl,
      kind,
      logout,
      ready,
      refreshBangmioToken,
      request,
      setAuth,
      showBindModal,
      token,
      user
    ]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
