/**
 * 网易云音乐搜索服务
 * 使用网易云公开搜索接口，返回候选曲目列表。
 * 失败时返回空数组，由调用方降级为搜索链接。
 */

import { logError } from '../utils/logger.js'
import { fetchWithTimeout, SCRAPE_UA } from '../utils/http.js'
import { withUpstreamCircuit } from '../utils/upstreamCircuit.js'

const NETEASE_BASE = 'https://music.163.com'

function readNetEase(url, timeout) {
  return withUpstreamCircuit(url, async () => {
    const res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': SCRAPE_UA,
        Referer: `${NETEASE_BASE}/`,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }
    }, timeout)
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status })
    const json = await res.json()
    if (json.code !== 200) throw Object.assign(new Error('网易云暂不可用'), { status: 503 })
    return json
  })
}

/**
 * 从网易云搜索结果中规范化曲目信息。
 * @param {object} song - 网易云返回的单曲对象。
 * @returns {{ id: number, name: string, artists: string, cover: string }}
 */
function normalizeSong(song) {
  const artists = Array.isArray(song.artists)
    ? song.artists.map(a => a.name).join(' / ')
    : Array.isArray(song.ar)
      ? song.ar.map(a => a.name).join(' / ')
      : song.artist || '未知歌手'

  const cover = song.album?.picUrl || song.al?.picUrl || song.picUrl || ''

  return {
    id: Number(song.id),
    name: String(song.name || ''),
    artists,
    cover
  }
}

/**
 * 调用网易云搜索接口获取候选曲目。
 * @param {string} keyword - 搜索关键词。
 * @param {number} limit - 返回数量上限。
 * @returns {Promise<Array<{ id: number, name: string, artists: string, cover: string }>>}
 */
async function searchNetEaseOnce(keyword, limit = 10) {
  const params = new URLSearchParams({
    s: keyword,
    type: '1',
    offset: '0',
    total: 'true',
    limit: String(limit)
  })

  const url = `${NETEASE_BASE}/api/search/get/web?${params.toString()}`

  const json = await readNetEase(url, 3500)
  return (json.result?.songs || []).map(normalizeSong)
}

/**
 * 批量获取歌曲详情，补全专辑封面（搜索接口返回的 album 字段不含 picUrl）。
 * @param {Array<{ id: number, name: string, artists: string, cover: string }>} songs
 * @returns {Promise<Array<{ id: number, name: string, artists: string, cover: string }>>}
 */
async function enrichSongsWithCovers(songs) {
  if (!songs.length) return songs

  const ids = songs.map(s => s.id).join(',')
  const url = `${NETEASE_BASE}/api/song/detail?ids=[${ids}]`

  try {
    const json = await readNetEase(url, 2000)
    const details = json.songs || []
    const coverMap = new Map()
    for (const d of details) {
      const cover = d.album?.picUrl || d.al?.picUrl || ''
      if (cover) coverMap.set(Number(d.id), cover)
    }

    return songs.map(s => ({
      ...s,
      cover: coverMap.get(s.id) || s.cover
    }))
  } catch {
    return songs
  }
}

/**
 * 按名称搜索网易云音乐。
 * 优先使用公开 web 接口，并通过歌曲详情接口补全封面；失败时返回空数组。
 *
 * @param {string} keyword - 搜索关键词。
 * @param {number} limit - 返回数量上限，默认 10。
 * @returns {Promise<Array<{ id: number, name: string, artists: string, cover: string }>>}
 */
export async function searchNetEase(keyword, limit = 10) {
  if (!keyword || typeof keyword !== 'string') return []

  const q = keyword.trim()
  if (!q) return []

  try {
    const results = await searchNetEaseOnce(q, limit)
    if (results.length) {
      return await enrichSongsWithCovers(results)
    }
  } catch (e) {
    if (e?.name !== 'CircuitOpenError') logError('网易云搜索失败', { error: String(e) })
  }

  return []
}
