import { expect, it, vi } from 'vitest'
import { serveCachedAnimeData } from './animeDataCache.js'

it('reuses only allowlisted public JSON, never account or CORS variants', async () => {
  const entries = new Map()
  const pending = []
  const cache = {
    match: async key => entries.get(key.url)?.clone(),
    put: vi.fn(async (key, response) => entries.set(key.url, response.clone()))
  }
  const load = vi.fn(() => Response.json({ data: [] }, {
    headers: { Vary: 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch,Origin' }
  }))
  const ctx = { waitUntil: promise => pending.push(promise) }
  const request = (path, headers) => serveCachedAnimeData(
    new Request('https://bangmio.site/api/v1/' + path, { headers }), ctx, load, cache
  )
  expect((await request('anime/42/episodes?offset=0&limit=100')).headers.get('X-Bangmio-Cache')).toBe('MISS')
  await Promise.all(pending)
  expect((await request('anime/42/episodes')).headers.get('X-Bangmio-Cache')).toBe('HIT')
  expect(load).toHaveBeenCalledOnce()
  for (const [path, headers] of [
    ['anime/42/episodes', { Cookie: 'bangumi_access_token=account' }],
    ['anime/42/episodes', { Authorization: 'Bearer account' }],
    ['anime/42/episodes', { Origin: 'https://www.bangmio.site' }],
    ['anime/42/episodes', { RSC: '1' }],
    ['anime/42/episodes?limit=1', {}],
    ['anime/42/staff', {}],
    ['user/me', {}]
  ]) {
    expect((await request(path, headers)).headers.has('X-Bangmio-Cache')).toBe(false)
  }
  expect(cache.put).toHaveBeenCalledOnce()
})

it('leaves outages and unknown response variants uncached', async () => {
  const request = new Request('https://bangmio.site/api/v1/anime/42/characters')
  const cache = { match: async () => undefined, put: vi.fn() }
  const ctx = { waitUntil: vi.fn() }
  const response = await serveCachedAnimeData(request, ctx, () => Response.json({}, { status: 502 }), cache)
  expect(response.status).toBe(502)
  await serveCachedAnimeData(request, ctx, () => Response.json({}, { headers: { Vary: 'Accept-Language' } }), cache)
  expect(cache.put).not.toHaveBeenCalled()
  expect(ctx.waitUntil).not.toHaveBeenCalled()
})
