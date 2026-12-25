import { parsePositiveId } from '../utils/validation.js'
import { logWarn } from '../utils/logger.js'
import { withUpstreamCircuit } from '../utils/upstreamCircuit.js'
import { BGM_API_HOST, BGM_MIRROR_HOST, BGM_USER_AGENT } from '../config.js'

const BGM_API = 'https://' + BGM_API_HOST
const BGM_PROXY = 'https://' + BGM_MIRROR_HOST

function requiredId(value) {
  const id = parsePositiveId(value)
  if (id === null) throw new TypeError('ID must be a positive integer')
  return id
}

function rewriteImageUrls(data) {
  if (typeof data === 'string') {
    return data.replace(/^(?:https?:)?\/\/(?:lain\.bgm\.tv|lain\.bgm\.lat|lain\.bangumi\.pro)(?=[/:?#]|$)/i, 'https://lain.bgm.lat')
  }
  if (Array.isArray(data)) return data.map(rewriteImageUrls)
  if (data && typeof data === 'object') {
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, rewriteImageUrls(v)]))
  }
  return data
}

function headers(token) {
  return {
    'User-Agent': BGM_USER_AGENT,
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  }
}

function apiBases(isChina) {
  return isChina ? [BGM_PROXY, BGM_API] : [BGM_API, BGM_PROXY]
}

function apiError(status, data, cause, source) {
  const err = new Error(`Bangumi API ${status}`)
  err.response = { status, data }
  if (cause) err.cause = cause
  if (source) err.upstreamSource = new URL(source).host
  return err
}

function logAttemptFailure(path, base, isChina, startedAt, error) {
  logWarn('Bangumi 上游请求尝试失败', {
    path,
    source: new URL(base).host,
    region: isChina ? 'CN' : 'global',
    durationMs: Date.now() - startedAt,
    upstreamStatus: error?.response?.status,
    errorName: error?.name,
    causeName: error?.cause?.name,
    timedOut: error?.name === 'TimeoutError' || error?.cause?.name === 'TimeoutError'
  })
}

/**
 * 统一请求 Bangumi API。优先按地区选择的源；网络异常、5xx 或无效 JSON 时自动
 * 回退另一个 API 域名（仅 GET 和只读搜索 POST）。写操作不重放；401/403 直接返回。
 */
async function bgmRequest(
  method,
  path,
  { token, body, params, isChina = false, timeout = 8000, profileLookup = false } = {}
) {
  let lastError
  // 登录和会话恢复有自己的时限，不受公开条目请求的 4 秒限制和熔断状态影响。
  const isProfile = profileLookup || (method === 'GET' && path === '/v0/me')
  const canRetry = !token && !isProfile &&
    (method === 'GET' || (method === 'POST' && path === '/v0/search/subjects'))
  for (const base of canRetry ? apiBases(isChina) : [BGM_API]) {
    const startedAt = Date.now()
    const url = new URL(base + path)
    for (const [key, value] of Object.entries(params || {})) {
      if (value != null) url.searchParams.set(key, String(value))
    }
    try {
      const request = async () => {
        const requestHeaders = headers(token)
        if (body !== undefined) requestHeaders['Content-Type'] = 'application/json'
        const res = await fetch(url.toString(), {
          ...(method === 'GET' ? {} : { method }),
          headers: requestHeaders,
          redirect: 'manual',
          ...(token || isProfile ? { cache: 'no-store' } : {}),
          signal: AbortSignal.timeout(isProfile ? timeout : Math.min(timeout, 4000)),
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        }).catch(error => {
          // workerd can report a lost upstream connection as a plain Error.
          if (isProfile && error?.name === 'Error' && !error.response) {
            throw Object.assign(new Error('Profile request failed', { cause: error }), { name: 'NetworkError' })
          }
          throw error
        })
        if (res.status >= 300 && res.status < 400) {
          await res.body?.cancel().catch(() => {})
          throw Object.assign(apiError(502, { error: 'Unexpected upstream redirect' }, undefined, base), {
            name: 'UnexpectedRedirectError'
          })
        }
        // A stalled error body must not turn a definite 401/403 into a recoverable timeout.
        if (isProfile && !res.ok) {
          await res.body?.cancel().catch(() => {})
          throw apiError(res.status, {}, undefined, base)
        }
        const text = await res.text()
        let data
        try {
          data = text ? JSON.parse(text) : {}
        } catch (cause) {
          if (isProfile) throw Object.assign(new Error('Invalid profile response'), { name: 'InvalidProfileError' })
          throw apiError(res.ok || res.status >= 500 ? 502 : res.status, { error: 'Invalid JSON response' }, cause, base)
        }
        if (!res.ok) throw apiError(res.status, data, undefined, base)
        return rewriteImageUrls(data)
      }
      return await (isProfile ? request() : withUpstreamCircuit(url, request))
    } catch (error) {
      if (!canRetry || (error?.response?.status < 500 && error?.response?.status !== 429)) throw error
      lastError = error
      if (error?.name !== 'CircuitOpenError') logAttemptFailure(path, base, isChina, startedAt, error)
    }
  }
  throw lastError || new Error('Bangumi API unavailable')
}

// /v0/users/{username} 无法按数字 UID 查询已改名的用户。旧版官方接口支持 UID。
export function getOfficialUserById(id) {
  return bgmRequest('GET', `/user/${requiredId(id)}`, { profileLookup: true, timeout: 2500 })
}

async function bgmGet(path, token, params, isChina = false, timeout = 8000) {
  return bgmRequest('GET', path, { token, params, isChina, timeout })
}

async function bgmPost(path, body, token, params, isChina = false) {
  return bgmRequest('POST', path, { token, body, params, isChina })
}

function buildSearchBody(keyword, params = {}) {
  const validSorts = ['match', 'heat', 'rank', 'score']
  const sort = validSorts.includes(params.sort) ? params.sort : 'rank'
  const filter = {}
  if (params.type) {
    const t = Number(params.type)
    if (t > 0) filter.type = Array.isArray(params.type) ? params.type.map(Number) : [t]
  }
  if (params.tag) filter.tag = Array.isArray(params.tag) ? params.tag : params.tag.split(',')
  const body = { keyword: keyword || '', sort, filter }
  const limit = Number(params.limit) || 20
  const page = Number(params.page) || 1
  return { body, limit, offset: (page - 1) * limit }
}

/**
 * 判断请求来源是否为中国大陆（基于 Cloudflare 的 CF_IP_COUNTRY 头）。
 * 用于决定是否使用国内代理 BGM_PROXY。
 * @param {{ env?: { CF_IP_COUNTRY?: string } }} c - Hono 上下文，需包含 env.CF_IP_COUNTRY。
 * @returns {boolean} 是否来自中国大陆。
 */
export function getIsChina(c) {
  return (c.env?.CF_IP_COUNTRY || '') === 'CN'
}

/**
 * 搜索番剧条目（基于 Bangumi `/v0/search/subjects` 接口）。
 * @param {string} keyword - 搜索关键词。
 * @param {Object} [opts] - 搜索选项。
 * @param {number} [opts.limit=20] - 每页返回数量。
 * @param {number} [opts.page=1] - 页码（从 1 开始）。
 * @param {('match'|'heat'|'rank'|'score')} [opts.sort='rank'] - 排序方式。
 * @param {number|number[]} [opts.type] - 条目类型过滤。
 * @param {string|string[]} [opts.tag] - 标签过滤（多个用逗号分隔或传数组）。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<{ data: Array<Object>, total: number }>} 搜索结果列表及总数。
 */
export async function searchAnime(keyword, opts = {}) {
  const normalized = keyword.normalize('NFKC').toLowerCase()
  const exactTerms = /\p{Script=Han}/u.test(normalized)
    ? normalized.match(/[a-z][a-z0-9]{2,}/g) || []
    : []
  const { body, limit, offset } = buildSearchBody(keyword, { sort: 'match', ...opts })
  if (exactTerms.length) {
    // Bangumi tokenizes mixed-script input as OR. Require the latin terms in
    // the returned title or alias and paginate the bounded relevance window.
    const { data } = await bgmPost('/v0/search/subjects', body, null, { limit: 100, offset: 0 }, opts.isChina)
    const matches = (data || []).filter(subject => {
      const aliases = subject.infobox?.filter(field => /别名|別名|alias/i.test(field.key)) || []
      const names = [subject.name, subject.name_cn, JSON.stringify(aliases)].join(' ').normalize('NFKC').toLowerCase()
      return exactTerms.every(term => new RegExp('(?:^|[^a-z0-9])' + term + '(?:$|[^a-z0-9])').test(names))
    })
    return { data: matches.slice(offset, offset + limit), total: matches.length }
  }
  const d = await bgmPost('/v0/search/subjects', body, null, { limit, offset }, opts.isChina)
  return { data: d.data || [], total: d.total || 0 }
}

/**
 * 浏览/筛选番剧条目（不带关键词，仅按类型/标签过滤）。
 * @param {Object} [params] - 过滤参数，字段同 searchAnime 的 opts。
 * @param {number} [params.limit=20] - 每页返回数量。
 * @param {number} [params.page=1] - 页码。
 * @param {('match'|'heat'|'rank'|'score')} [params.sort='rank'] - 排序方式。
 * @param {number|number[]} [params.type] - 条目类型过滤。
 * @param {string|string[]} [params.tag] - 标签过滤。
 * @param {boolean} [params.isChina] - 是否使用国内代理。
 * @returns {Promise<{ data: Array<Object>, total: number }>} 浏览结果列表及总数。
 */
export async function browseAnime(params = {}) {
  const { body, limit, offset } = buildSearchBody('', params)
  const d = await bgmPost('/v0/search/subjects', body, null, { limit, offset }, params.isChina)
  return { data: d.data || [], total: d.total || 0 }
}

/**
 * 创建一个携带 token 的 Bangumi API 客户端（用于需要鉴权的用户接口）。
 * @param {string} token - Bangumi 用户 Access Token。
 * @param {boolean} [isChina=false] - 是否使用国内代理。
 * @returns {{
 *   get: (path: string, params?: Object) => Promise<Object>,
 *   post: (path: string, body?: Object, params?: Object) => Promise<Object>,
 *   delete: (path: string) => Promise<Object>
 * }} 客户端对象，包含 get/post/delete 三个方法。
 */
export function getClient(token, isChina = false) {
  return {
    get: (path, params) => bgmGet(path, token, params, isChina),
    post: (path, body, params) => bgmPost(path, body, token, params, isChina),
    delete: path => bgmRequest('DELETE', path, { token, isChina })
  }
}

/**
 * 获取番剧条目详情。
 * @param {number|string} id - 条目 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Object>} 条目详情对象。
 */
export async function getAnimeDetail(id, opts) {
  const subjectId = requiredId(id)
  return bgmGet(`/v0/subjects/${subjectId}`, null, null, opts?.isChina)
}

/**
 * 获取番剧条目的剧集列表（分页）。
 * @param {number|string} id - 条目 ID。
 * @param {Object} [opts] - 分页与代理选项。
 * @param {number} [opts.offset=0] - 偏移量。
 * @param {number} [opts.limit=100] - 每页数量。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<{ data: Array<Object>, total: number }>} 剧集列表及总数。
 */
export async function getAnimeEpisodes(id, { offset = 0, limit = 100, isChina } = {}) {
  const subjectId = requiredId(id)
  const d = await bgmGet('/v0/episodes', null, { subject_id: subjectId, offset, limit }, isChina)
  return { data: d.data || [], total: d.total || 0 }
}

/**
 * 获取番剧条目的角色列表。
 * @param {number|string} id - 条目 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Array<Object>>} 角色列表。
 */
export async function getAnimeCharacters(id, opts) {
  const subjectId = requiredId(id)
  return bgmGet(
    `/v0/subjects/${subjectId}/characters`,
    null,
    null,
    opts?.isChina,
    opts?.timeout || 4500
  )
}

/**
 * 获取番剧条目的关联条目列表。
 * @param {number|string} id - 条目 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Array<Object>>} 关联条目列表。
 */
export async function getAnimeRelations(id, opts) {
  const subjectId = requiredId(id)
  return bgmGet(
    `/v0/subjects/${subjectId}/subjects`,
    null,
    null,
    opts?.isChina,
    opts?.timeout || 4500
  )
}

/**
 * 获取番剧条目的制作人员（Staff）列表。
 * @param {number|string} id - 条目 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Array<Object>>} 制作人员列表。
 */
export async function getAnimePersons(id, opts) {
  const subjectId = requiredId(id)
  return bgmGet(
    `/v0/subjects/${subjectId}/persons`,
    null,
    null,
    opts?.isChina,
    opts?.timeout || 4500
  )
}

/**
 * 获取每日放送日历。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Array<Object>>} 日历列表。
 */
export async function getAnimeCalendar(opts) {
  return bgmGet('/calendar', null, null, opts?.isChina)
}

/**
 * 获取预设的番剧标签列表（本地静态数据，不发请求）。
 * @returns {Promise<Array<{ name: string }>>} 标签对象数组。
 */
export async function getAnimeTags() {
  return [
    { name: '恋爱' },
    { name: '搞笑' },
    { name: '战斗' },
    { name: '奇幻' },
    { name: '校园' },
    { name: '科幻' },
    { name: '日常' },
    { name: '冒险' },
    { name: '悬疑' },
    { name: '热血' },
    { name: '治愈' },
    { name: '推理' },
    { name: '美食' },
    { name: '运动' },
    { name: '音乐' },
    { name: '百合' },
    { name: '耽美' },
    { name: '异世界' },
    { name: '机甲' },
    { name: '穿越' }
  ]
}

/**
 * 获取角色详情。
 * @param {number|string} id - 角色 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Object>} 角色详情对象。
 */
export async function getCharacterDetail(id, opts) {
  const characterId = requiredId(id)
  return bgmGet(`/v0/characters/${characterId}`, null, null, opts?.isChina)
}

/**
 * 获取角色参演的条目列表。
 * @param {number|string} id - 角色 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Array<Object>>} 角色参演条目列表。
 */
export async function getCharacterSubjects(id, opts) {
  const characterId = requiredId(id)
  return bgmGet(`/v0/characters/${characterId}/subjects`, null, null, opts?.isChina)
}

/**
 * 获取角色的出演人员（CV）列表。
 * @param {number|string} id - 角色 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Array<Object>>} 出演人员列表。
 */
export async function getCharacterPersons(id, opts) {
  const characterId = requiredId(id)
  return bgmGet(`/v0/characters/${characterId}/persons`, null, null, opts?.isChina)
}

/**
 * 获取制作人员（现实人物）详情。
 * @param {number|string} id - 人物 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Object>} 人物详情对象。
 */
export async function getPersonDetail(id, opts) {
  const personId = requiredId(id)
  return bgmGet(`/v0/persons/${personId}`, null, null, opts?.isChina)
}

/**
 * 获取制作人员参与的条目列表。
 * @param {number|string} id - 人物 ID。
 * @param {Object} [opts] - 选项。
 * @param {boolean} [opts.isChina] - 是否使用国内代理。
 * @returns {Promise<Array<Object>>} 人物参与条目列表。
 */
export async function getPersonSubjects(id, opts) {
  const personId = requiredId(id)
  return bgmGet(`/v0/persons/${personId}/subjects`, null, null, opts?.isChina)
}
