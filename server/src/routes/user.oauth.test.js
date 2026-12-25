import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUpstreamCircuit, withUpstreamCircuit } from '../utils/upstreamCircuit.js'
import { getAnimeDetail } from '../services/bangumi.js'
import { verifyBangumiUsername } from '../services/userVerify.js'
import app from './user.js'

vi.mock('../utils/upstreamCircuit.js', async importOriginal => ({
  ...(await importOriginal()),
  withUpstreamCircuit: vi.fn()
}))

const env = {
  BGM_APP_ID: 'test-app',
  BGM_APP_SECRET: 'test-secret',
  OAUTH_REDIRECT_URI: 'https://bangmio.site/login/callback'
}
const grant = { access_token: 'test-access', refresh_token: 'test-refresh', user_id: '12345' }
const profile = { id: 12345, username: 'renamed-user', nickname: 'Test' }
const me = 'https://api.bgm.tv/v0/me'
const lookup = 'https://api.bgm.tv/user/12345'
const exchange = 'https://bgm.tv/oauth/access_token'
const status = 'https://bgm.tv/oauth/token_status'
const website = 'https://bgm.tv/user/12345'
const activeStatus = () => ({
  access_token: grant.access_token,
  user_id: profile.id,
  expires: Math.floor(Date.now() / 1000) + 600
})
const restore = () =>
  app.request('/me', { headers: { Cookie: 'bangumi_access_token=test-access' } }, env)
const timeout = () => new DOMException('deadline', 'TimeoutError')
let upstream

beforeEach(() => {
  vi.mocked(withUpstreamCircuit).mockImplementation(createUpstreamCircuit())
  upstream = vi.fn()
  vi.stubGlobal('fetch', upstream)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function callback() {
  const auth = await app.request('/oauth-url', undefined, env)
  expect(auth.headers.get('cache-control')).toContain('no-store')
  const state = new URL((await auth.json()).data).searchParams.get('state')
  return app.request(
    'https://bangmio.site/oauth-callback',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.headers.get('set-cookie').split(';')[0]
      },
      body: JSON.stringify({ code: 'test-code', state, user_id: 999 })
    },
    env
  )
}

function expectNoSession(res) {
  expect(res.headers.get('set-cookie') || '').not.toMatch(/bangumi_(access|refresh)_token=/)
}

describe('OAuth profile recovery', () => {
  it('uses an eight second deadline and only exposes display fields', async () => {
    const deadlines = vi.spyOn(AbortSignal, 'timeout')
    upstream
      .mockResolvedValueOnce(Response.json(grant))
      .mockResolvedValueOnce(
        Response.json({ ...profile, email: 'ignored', access_token: 'ignored' })
      )
    const res = await callback()
    expect(res.status).toBe(200)
    expect(deadlines).toHaveBeenCalledWith(8000)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([exchange, me])
    expect(await res.json()).toEqual({ data: { user: profile, authenticated: true } })
  })

  it.each([302, 429, 503])(
    'never replays the grant or blames the callback on OAuth %i',
    async status => {
      upstream.mockResolvedValueOnce(new Response(null, { status }))
      const res = await callback()
      expect(res.status).toBe(502)
      expect((await res.json()).error).toContain('暂时不可用')
      expect(upstream).toHaveBeenCalledTimes(1)
      expectNoSession(res)
    }
  )

  it('recovers a timeout with the provider UID, never replaying the code or forwarding credentials', async () => {
    upstream
      .mockResolvedValueOnce(Response.json(grant))
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(
        Response.json({ ...profile, email: 'private@example.test', access_token: 'ignored' })
      )
    const res = await callback()
    expect(res.status).toBe(200)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([exchange, me, lookup])
    expect(upstream.mock.calls[1][1]).toMatchObject({
      headers: { Authorization: 'Bearer test-access' },
      redirect: 'manual',
      cache: 'no-store'
    })
    const options = upstream.mock.calls[2][1]
    expect(options.redirect).toBe('manual')
    expect(new Headers(options.headers).has('Authorization')).toBe(false)
    expect(JSON.stringify(options)).not.toContain('test-access')
    expect(res.headers.get('set-cookie')).toContain('bangumi_access_token=test-access')
    expect(res.headers.get('set-cookie')).toContain('bangumi_refresh_token=test-refresh')
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await res.json()).toEqual({ data: { user: profile, authenticated: true } })
    expect(JSON.stringify(console.log.mock.calls)).not.toMatch(
      /test-code|test-access|test-refresh|test-secret|renamed-user/
    )
  })

  it('still loads the authenticated profile while the public API circuit is open', async () => {
    upstream.mockImplementation(async url => {
      if (url === exchange) return Response.json(grant)
      if (url === me) return Response.json(profile)
      if (url.startsWith('https://api.bgm.tv/')) return new Response(null, { status: 503 })
      return Response.json({ id: 1 })
    })
    for (let i = 0; i < 3; i++) await getAnimeDetail(1)
    const res = await callback()
    expect(res.status).toBe(200)
    expect(upstream.mock.calls.at(-1)[0]).toBe(me)
    expect(await res.json()).toEqual({ data: { user: profile, authenticated: true } })
  })

  it.each([401, 403])('never overrides a %i from /v0/me with a public profile', async code => {
    upstream
      .mockResolvedValueOnce(Response.json(grant))
      .mockResolvedValueOnce(Response.json({}, { status: code }))
    const res = await callback()
    expect(res.status).toBe(401)
    expectNoSession(res)
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it.each([
    new Response(null, { status: 302, headers: { Location: 'https://example.org/' } }),
    new Response('not json'),
    Response.json({ id: 12345 }),
    Response.json({ id: 0, username: 'invalid' }),
    Response.json({ id: 12345, username: '../wrong' }),
    Response.json({ error: 'invalid_token' }, { status: 400 })
  ])(
    'does not recover a redirect, invalid profile or permanent client error (%#)',
    async response => {
      upstream.mockResolvedValueOnce(Response.json(grant)).mockResolvedValueOnce(response)
      const res = await callback()
      expectNoSession(res)
      expect(res.ok).toBe(false)
      expect(upstream).toHaveBeenCalledTimes(2)
    }
  )

  it('checks token ownership on a 5xx when no grant UID is available, ignoring the client UID', async () => {
    upstream
      .mockResolvedValueOnce(Response.json({ access_token: grant.access_token }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json(activeStatus()))
      .mockResolvedValueOnce(Response.json(profile))
    const res = await callback()
    expect(res.status).toBe(200)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([exchange, me, status, lookup])
    expect(upstream.mock.calls[2][1]).toMatchObject({
      method: 'POST',
      body: 'access_token=test-access',
      cache: 'no-store',
      redirect: 'manual'
    })
    expect(await res.json()).toEqual({ data: { user: profile, authenticated: true } })
  })

  it('recovers on the official site if the entire API host times out', async () => {
    upstream
      .mockResolvedValueOnce(Response.json(grant))
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { Location: '/user/renamed-user' } })
      )
    const res = await callback()
    expect(res.status).toBe(200)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([exchange, me, lookup, website])
    const options = upstream.mock.calls[3][1]
    expect(options.redirect).toBe('manual')
    expect(new Headers(options.headers).has('Authorization')).toBe(false)
    expect(JSON.stringify(options)).not.toContain('test-access')
    expect(await res.json()).toEqual({
      data: { user: { id: 12345, username: 'renamed-user' }, authenticated: true }
    })
  })

  it.each([
    'https://bgm.lat/user/renamed-user',
    '//other.example/user/renamed-user',
    '/login',
    '/user/999',
    '/user/renamed-user?ref=untrusted'
  ])('does not use unexpected website redirect %s', async location => {
    upstream
      .mockResolvedValueOnce(Response.json(grant))
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: location } }))
    const res = await callback()
    expect(res.status).toBe(503)
    expectNoSession(res)
    expect(upstream).toHaveBeenCalledTimes(4)
  })

  it.each([12345, 999])(
    'requires the numeric profile header for an unrenamed UID (%i)',
    async id => {
      upstream
        .mockResolvedValueOnce(Response.json(grant))
        .mockRejectedValueOnce(timeout())
        .mockRejectedValueOnce(timeout())
        .mockResolvedValueOnce(
          new Response(`
        <div id="headerProfile"><h1 class="nameSingle"><div class="name">
        <a href="/user/${id}">Name</a><small>@${id}</small></div></h1></div>`)
        )
      const res = await callback()
      if (id === 12345) {
        expect(res.status).toBe(200)
        expect((await res.json()).data.user).toEqual({ id, username: '12345' })
      } else {
        expect(res.status).toBe(503)
        expectNoSession(res)
      }
    }
  )

  it.each([true, false])('rejects a different account (recovery: %s)', async recovery => {
    upstream.mockResolvedValueOnce(Response.json(grant))
    if (recovery) upstream.mockRejectedValueOnce(timeout())
    upstream.mockResolvedValueOnce(Response.json({ ...profile, id: 999 }))
    const res = await callback()
    expect(res.ok).toBe(false)
    expectNoSession(res)
    expect(upstream).toHaveBeenCalledTimes(recovery ? 3 : 2)
  })

  it('a profile outage during session restore is not a logout', async () => {
    upstream.mockRejectedValue(timeout())
    const res = await restore()
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expectNoSession(res)
  })

  it.each([new TypeError('fetch failed'), new Error('Network connection lost.')])(
    'restores a cookie without forwarding it to public lookup (%#)',
    async error => {
      upstream
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce(Response.json(activeStatus()))
        .mockResolvedValueOnce(
          Response.json({ ...profile, usergroup: 10, avatar: { large: 'image', hidden: true } })
        )
      const res = await restore()
      expect(res.status).toBe(200)
      expect((await res.json()).data).toEqual({
        ...profile,
        user_group: 10,
        avatar: { large: 'image' }
      })
      expect(upstream.mock.calls.map(([url]) => url)).toEqual([me, status, lookup])
      expect(new Headers(upstream.mock.calls[2][1].headers).has('Authorization')).toBe(false)
      expectNoSession(res)
    }
  )

  it.each([
    [{ expires: 1 }, 401],
    [{ access_token: 'other' }, 503],
    [{ user_id: [12345] }, 503],
    [{ expires: null }, 503],
    [{ error: 'invalid_token' }, 401]
  ])('fails closed on invalid token status (%#)', async (fields, expectedStatus) => {
    upstream
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(Response.json({ ...activeStatus(), ...fields }))
    const res = await restore()
    expect(res.status).toBe(expectedStatus)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([me, status])
    expectNoSession(res)
  })

  it('does not follow redirects from token_status or use the supplied username for direct login', async () => {
    upstream.mockRejectedValueOnce(timeout()).mockResolvedValueOnce(
      new Response(null, {
        status: 307,
        headers: { Location: 'https://example.org' }
      })
    )
    const res = await app.request(
      '/auth',
      {
        method: 'POST',
        headers: { 'X-Bangumi-Username': 'fake', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'test-access', user_id: 999 })
      },
      env
    )
    expect(res.status).toBe(503)
    expectNoSession(res)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([me, status])
  })

  it('accepts a checked direct token and discards the previous account refresh cookie', async () => {
    upstream
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(Response.json(activeStatus()))
      .mockResolvedValueOnce(Response.json(profile))
    const res = await app.request(
      '/auth',
      {
        method: 'POST',
        headers: { Cookie: 'bangumi_refresh_token=old', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'test-access' })
      },
      env
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toContain('bangumi_access_token=test-access')
    expect(res.headers.get('set-cookie')).toContain('bangumi_refresh_token=; Max-Age=0')
    expect((await res.json()).data.user).toEqual(profile)
  })

  it('recovers a rotated refresh grant without sending the old token twice', async () => {
    upstream
      .mockResolvedValueOnce(Response.json(grant))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(Response.json(profile))
    const res = await app.request(
      '/refresh-token',
      {
        method: 'POST',
        headers: { Cookie: 'bangumi_refresh_token=old' }
      },
      env
    )
    expect(res.status).toBe(200)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([exchange, me, lookup])
    expect(new URLSearchParams(upstream.mock.calls[0][1].body).get('grant_type')).toBe(
      'refresh_token'
    )
    expect(res.headers.get('set-cookie')).toContain('bangumi_refresh_token=test-refresh')
  })

  it.each([401, 503])(
    'does not rotate cookies when refresh verification fails (%i)',
    async status => {
      upstream
        .mockResolvedValueOnce(Response.json(grant))
        .mockResolvedValueOnce(new Response(null, { status }))
        .mockRejectedValue(timeout())
      const res = await app.request(
        '/refresh-token',
        {
          method: 'POST',
          headers: { Cookie: 'bangumi_refresh_token=old' }
        },
        env
      )
      expect(res.status).toBe(status)
      expectNoSession(res)
      expect(upstream.mock.calls.filter(([url]) => url === exchange)).toHaveLength(1)
    }
  )

  it('guards collections using the verified username during an outage', async () => {
    upstream.mockImplementation(async url => {
      if (url === me) throw timeout()
      if (url === status) return Response.json(activeStatus())
      if (url === lookup) return Response.json(profile)
      throw new Error('Unexpected request')
    })
    expect(await verifyBangumiUsername(grant.access_token, 'other-user', true)).toBe(false)
    expect(await verifyBangumiUsername(grant.access_token, profile.username, true)).toBe(true)
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([
      me,
      status,
      lookup,
      me,
      status,
      lookup
    ])
  })
})
