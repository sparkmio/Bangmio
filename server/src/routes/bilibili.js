import { Hono } from 'hono'
import * as bangumiService from '../services/bangumi.js'
import { createCache } from '../utils/cache.js'
import { fetchWithTimeout, SCRAPE_UA } from '../utils/http.js'
import { CACHE_TTL_BILIBILI } from '../config.js'
import { parsePositiveId } from '../utils/validation.js'
import { withUpstreamCircuit } from '../utils/upstreamCircuit.js'

const app = new Hono()

function generateBuvid3() {
  const seg = () =>
    Math.floor(Math.random() * 0x10000)
      .toString(16)
      .padStart(4, '0')
  return `${seg()}${seg()}-${seg()}-${seg()}-${seg()}-${seg()}${seg()}${seg()}infoc`
}

const BILIBILI_HEADERS = {
  'User-Agent': SCRAPE_UA,
  Referer: 'https://search.bilibili.com/',
  Origin: 'https://search.bilibili.com',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Cookie: `buvid3=${generateBuvid3()}; b_nut=${Date.now()}`
}

const cache = createCache(CACHE_TTL_BILIBILI)

function isChina(c) {
  return (c.env?.CF_IP_COUNTRY || '') === 'CN'
}

function stripTags(s) {
  return (s || '').replace(/<[^>]+>/g, '').trim()
}

async function searchBilibiliBangumi(name) {
  if (!name) return null
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=media_bangumi&keyword=${encodeURIComponent(name)}`
  const json = await withUpstreamCircuit(url, async () => {
    const res = await fetchWithTimeout(url, { headers: BILIBILI_HEADERS }, 3000)
    if (!res.ok) throw Object.assign(new Error('Bilibili search unavailable'), { status: res.status })
    const data = await res.json()
    if (data.code !== 0) throw Object.assign(new Error('Bilibili search rejected'), { status: 503 })
    return data
  })
  const result = json.data?.result?.[0]
  if (!result) return null
  return {
    title: stripTags(result.title),
    season_id: result.season_id,
    media_id: result.media_id,
    url: result.link || `https://www.bilibili.com/bangumi/media/md${result.media_id}`,
    cover: result.cover,
    score: result.media_score?.score != null ? Number(result.media_score.score) : null,
    score_count: result.media_score?.user_count,
    episodes: result.eps,
    pub_time: result.pub_time
  }
}

async function findBilibiliMatch(detail) {
  const names = [...new Set([detail.name_cn, detail.name].filter(Boolean))]
  if (!names.length) return null
  for (const name of names) {
    const match = await searchBilibiliBangumi(name)
    if (match) return match
  }
  return null
}

app.get('/by-name', async c => {
  try {
    const name = c.req.query('name')
    if (!name) return c.json({ data: null })
    const cacheKey = `bilibili_name_${name}`
    const cached = cache.get(cacheKey)
    if (cached) return c.json(cached)

    const match = await searchBilibiliBangumi(name)
    const payload = { data: match }
    cache.set(cacheKey, payload)
    return c.json(payload)
  } catch {
    return c.json({ data: null })
  }
})

app.get('/:id', async c => {
  try {
    const subjectId = parsePositiveId(c.req.param('id'))
    if (subjectId === null) return c.json({ error: 'ID 不合法' }, 400)
    const cn = isChina(c)
    const cacheKey = `bilibili_${subjectId}_${cn}`
    const cached = cache.get(cacheKey)
    if (cached) return c.json(cached)

    const detail = await bangumiService.getAnimeDetail(subjectId, { isChina: cn })
    if (!detail) return c.json({ data: null })
    const match = await findBilibiliMatch(detail)
    const payload = { data: match }
    cache.set(cacheKey, payload)
    return c.json(payload)
  } catch {
    return c.json({ data: null })
  }
})

app.get('/:id/details', async c => {
  return c.redirect(`/api/v1/bilibili/${c.req.param('id')}`, 307)
})

export default app
