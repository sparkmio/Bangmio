import { isAnonymousRead, isPublicVariant } from './animePageCache.js'

const DETAIL_API = /^\/api\/v1\/anime\/[1-9]\d{0,15}(?:\/(episodes|characters|persons|relations))?$/
const HOME_ANIME_QUERY = '?sort=heat&type=2&limit=12'

function cachePath(url) {
  if (url.pathname === '/api/v1/anime/browse') {
    return url.search === HOME_ANIME_QUERY ? url.pathname + url.search : null
  }
  const match = DETAIL_API.exec(url.pathname)
  if (!match) return null
  if (match[1] !== 'episodes') return url.search ? null : url.pathname
  if (!url.search || url.search === '?offset=0&limit=100') return url.pathname
  // Bound key variants to the public chapter pager (0, 100, 200, ...).
  return /^\?offset=[1-9]\d{0,3}00&limit=100$/.test(url.search) ? url.pathname + url.search : null
}

/** Store successful public reads at the edge without buffering or rewriting their JSON. */
export async function serveCachedAnimeData(request, ctx, load, cache = globalThis.caches?.default) {
  if (!cache || !isAnonymousRead(request)) return load()
  const url = new URL(request.url)
  const path = cachePath(url)
  if (!path) return load()
  const key = new Request(new URL('/_bangmio-cache/data-v1' + path, url.origin))
  const hit = await cache.match(key).catch(() => null)
  if (hit) {
    const response = new Response(hit.body, hit)
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('X-Bangmio-Cache', 'HIT')
    return response
  }
  const loaded = await load()
  const response = new Response(loaded.body, loaded)
  response.headers.set('Cache-Control', 'private, no-store')
  response.headers.set('X-Bangmio-Cache', 'MISS')
  if (response.ok &&
      response.headers.get('Content-Type')?.startsWith('application/json') &&
      !response.headers.has('Set-Cookie') && !response.headers.has('Content-Encoding') &&
      isPublicVariant(response)) {
    const copy = response.clone()
    copy.headers.set('Cache-Control', 'public, max-age=300')
    ctx.waitUntil(cache.put(key, copy).catch(() => {}))
  }
  return response
}
