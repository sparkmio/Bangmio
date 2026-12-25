'use client'

import Link from 'next/link'
import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { ApiResult, User } from '@/lib/types'
import { useAuth } from '@/components/auth-provider'

function safeRedirect(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/'
  return value
}

async function completeLogin(code: string, state: string) {
  const response = await fetch('/api/v1/user/oauth-callback', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, state })
  })
  const payload = (await response.json().catch(() => ({}))) as ApiResult<{ user?: User }>
  if (!response.ok || !payload.data?.user?.username)
    throw new Error(payload.error || 'Bangumi 授权失败')
  return payload.data.user
}

function CallbackContent() {
  const router = useRouter()
  const search = useSearchParams()
  const { setAuth } = useAuth()
  const pending = useRef<{ code: string; state: string; result: Promise<User> } | null>(null)
  const [message, setMessage] = useState('正在完成 Bangumi 授权…')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const code = search.get('code')
    const state = search.get('state')
    const wasBinding = localStorage.getItem('bangmio_oauth_flow') === 'bind'
    const redirect = safeRedirect(localStorage.getItem('bangmio_oauth_redirect'))
    if (!code || !state) {
      setFailed(true)
      setMessage(search.get('error_description') || '授权回调缺少必要参数，请重新登录。')
      return
    }
    let alive = true
    // Effect re-runs must subscribe to the same exchange, not consume the one-time code twice.
    if (pending.current?.code !== code || pending.current.state !== state) {
      pending.current = { code, state, result: completeLogin(code, state) }
    }
    void pending.current.result
      .then(user => {
        if (!alive) return
        setAuth('', user, 'bangumi')
        localStorage.removeItem('bangmio_oauth_flow')
        localStorage.removeItem('bangmio_oauth_redirect')
        router.replace(redirect)
      })
      .catch(error => {
        if (!alive) return
        setFailed(true)
        if (wasBinding) {
          localStorage.removeItem('bangmio_oauth_flow')
          localStorage.removeItem('bangmio_oauth_redirect')
          setMessage('旧账号绑定已停用，请直接使用 Bangumi 重新登录。')
        } else {
          setMessage(error instanceof Error ? error.message : 'Bangumi 授权失败')
        }
      })
    return () => {
      alive = false
    }
  }, [router, search, setAuth])

  return (
    <div className="bm-auth-page">
      <Link className="bm-auth-brand" href="/">
        <img src="/logo.png" alt="" />
        <span>Bangmio</span>
      </Link>
      <section className="bm-auth-card bm-auth-card-single">
        <header className="bm-auth-card-head">
          <span className="bm-auth-mobile-mark">
            <img src="/logo.png" alt="" />
          </span>
          <div>
            <span className="bm-auth-eyebrow">BANGUMI OAUTH</span>
            <h1>{failed ? '登录未完成' : '正在登录'}</h1>
            <p>{message}</p>
          </div>
        </header>
        {failed ? (
          <div className="bm-auth-form">
            <Link className="bm-primary-button" href="/login?mode=bangumi">
              重新登录
            </Link>
            <Link className="bm-auth-note" href="/">
              返回首页
            </Link>
          </div>
        ) : (
          <div className="bm-auth-message" role="status">
            请稍候，不要关闭页面。
          </div>
        )}
      </section>
    </div>
  )
}

export default function LoginCallbackPage() {
  return (
    <Suspense fallback={<div className="bm-auth-loading">正在准备 OAuth 回调…</div>}>
      <CallbackContent />
    </Suspense>
  )
}
