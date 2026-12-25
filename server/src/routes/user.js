import { parseHTML } from 'linkedom'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { getClient } from '../services/bangumi.js'
import { invalidBangumiToken, loadBangumiProfile } from '../services/bangumiProfile.js'
import { BGM_OFFICIAL_OAUTH_BASE, exchangeBangumiOAuthCode } from '../services/oauth.js'
import { fetchBangumiHTML, stripTags, unescapeHtml, parseNumber, fixUrl } from '../utils/http.js'
import { getOAuthCredentials } from '../utils/oauthConfig.js'
import { logError, logInfo } from '../utils/logger.js'
import {
  clearBangumiAccessCookie,
  clearBangumiRefreshCookie,
  getBangumiAccessToken,
  getBangumiRefreshToken,
  setBangumiAccessCookie,
  setBangumiRefreshCookie
} from '../utils/bangumiAuth.js'
import { upstreamError } from '../utils/errors.js'
import { parseBoundedInteger } from '../utils/validation.js'

const app = new Hono()
const OAUTH_STATE_COOKIE = 'bangmio_oauth_state'

for (const path of ['/auth', '/oauth-url', '/oauth-callback', '/refresh-token', '/me', '/logout']) {
  app.use(path, async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
}

function isChina(c) {
  return (c.env?.CF_IP_COUNTRY || '') === 'CN'
}

function redirectUri(c) {
  return c.env?.OAUTH_REDIRECT_URI || 'http://localhost:3001/login/callback'
}

function fetchPublicProfile(c, username, suffix = '') {
  const bases = isChina(c) ? ['https://bgm.lat', 'https://bgm.tv'] : ['https://bgm.tv', 'https://bgm.lat']
  return fetchBangumiHTML(bases, `/user/${userPathSegment(username)}${suffix}`)
}

/**
 * OAuth state cookie 需要在 www 与 apex 域名之间保持可见。
 * 线上回调地址固定为 bangmio.site，但用户可能从 www.bangmio.site 发起登录；
 * 不指定 Domain 时，浏览器会把 state cookie 限制在发起请求的那个主机，
 * 导致授权成功返回后校验 state 失败。
 */
function oauthCookieOptions(c, overrides = {}) {
  const callbackUrl = redirectUri(c)
  let domain
  try {
    const hostname = new URL(callbackUrl).hostname
    if (hostname === 'bangmio.site' || hostname.endsWith('.bangmio.site')) {
      domain = '.bangmio.site'
    }
  } catch {
    // 使用默认 host-only cookie；非法回调地址会在后续 OAuth 交换阶段被发现。
  }

  return {
    httpOnly: true,
    secure: callbackUrl.startsWith('https://'),
    sameSite: 'Lax',
    maxAge: 10 * 60,
    // The callback is initiated from /login/callback and then posts to the
    // API. Keep the cookie available regardless of Pages' function rewrite.
    path: '/',
    ...(domain ? { domain } : {}),
    ...overrides
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function userPathSegment(username) {
  return encodeURIComponent(String(username || ''))
}

const TIMELINE_TYPE_MAP = {
  collection: '收藏',
  wish: '想看',
  do: '在看',
  doing: '在看',
  on_hold: '搁置',
  dropped: '抛弃',
  progress: '进度',
  comment: '评论',
  create: '创建',
  blog: '日志',
  group_topic: '小组话题',
  status: '签名',
  mono: '人物',
  subject: '条目',
  index: '目录'
}

app.post('/auth', async c => {
  try {
    const token = String((await c.req.json()).token || '').trim()
    if (!token) return c.json({ data: null, error: '请输入 Access Token', code: 400 }, 400)
    const user = await loadBangumiProfile(token, isChina(c))
    setBangumiAccessCookie(c, token)
    if (getBangumiRefreshToken(c)) clearBangumiRefreshCookie(c)
    return c.json({ data: { user, authenticated: true }, code: 200 })
  } catch (err) {
    if (invalidBangumiToken(err)) {
      return c.json({ data: null, error: 'Token 无效，请检查', code: 401 }, 401)
    }
    return c.json({ data: null, error: 'Bangumi 资料服务暂时不可用，请稍后重试', code: 503 }, 503)
  }
})

app.get('/oauth-url', c => {
  const { appId } = getOAuthCredentials(c.env, '/user/oauth-url')
  const state = crypto.randomUUID()
  setCookie(c, OAUTH_STATE_COOKIE, state, oauthCookieOptions(c))
  const url = `${BGM_OFFICIAL_OAUTH_BASE}/oauth/authorize?client_id=${appId}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri(c))}&state=${encodeURIComponent(state)}`
  return c.json({ data: url })
})

app.post('/oauth-callback', async c => {
  const startedAt = Date.now()
  let failurePhase = 'read_callback'
  try {
    const { code, state } = await c.req.json()
    if (!code || !state) return c.json({ error: '缺少授权码或 state' }, 400)
    failurePhase = 'validate_state'
    const expectedState = getCookie(c, OAUTH_STATE_COOKIE)
    deleteCookie(c, OAUTH_STATE_COOKIE, oauthCookieOptions(c, { maxAge: 0 }))
    if (!expectedState || state !== expectedState) {
      return c.json({ error: '授权状态无效或已过期，请重新登录' }, 400)
    }
    failurePhase = 'exchange_code'
    const { appId, appSecret } = getOAuthCredentials(c.env, '/user/oauth-callback')
    const { accessToken, refreshToken, userId } = await exchangeBangumiOAuthCode({
      code,
      appId,
      appSecret,
      redirectUri: redirectUri(c)
    })
    failurePhase = 'load_profile'
    const user = await loadBangumiProfile(accessToken, isChina(c), userId)
    failurePhase = 'set_session_cookies'
    setBangumiAccessCookie(c, accessToken)
    if (refreshToken) setBangumiRefreshCookie(c, refreshToken)
    else if (getBangumiRefreshToken(c)) clearBangumiRefreshCookie(c)
    logInfo('Bangumi OAuth callback completed', { phase: 'complete', durationMs: Date.now() - startedAt })
    return c.json({ data: { user, authenticated: true } })
  } catch (err) {
    if (err?.code === 'provider_error') {
      logError('Bangumi OAuth token exchange failed', {
        status: err.providerStatus,
        error: ['invalid_client', 'invalid_grant'].includes(err.providerError) ? err.providerError : 'provider_error'
      })
      if (err.providerError === 'invalid_client') {
        return c.json(
          { error: 'Bangumi OAuth 配置无效，请确认 BGM_APP_ID、BGM_APP_SECRET 属于同一个应用' },
          502
        )
      }
      if (err.providerError === 'invalid_grant') {
        return c.json({ error: 'Bangumi 授权码无效或回调地址不匹配，请重新发起登录' }, 400)
      }
      return c.json(
        { error: 'Bangumi OAuth 授权码交换失败，请检查 App ID、App Secret 和回调地址配置' },
        502
      )
    }
    if (err?.code === 'network_error') {
      return c.json({ error: 'Bangumi OAuth 服务暂时不可用，请稍后重试' }, 502)
    }
    if (err?.message === 'OAuth 服务未配置') {
      return c.json(
        { error: '服务器未配置 BGM_APP_SECRET，请在 Cloudflare Worker 环境变量中添加' },
        503
      )
    }
    logError('Bangumi OAuth callback failed', {
      phase: failurePhase,
      errorName: err?.name,
      upstreamStatus: err?.response?.status,
      upstreamHost: err?.upstreamSource,
      causeName: err?.cause?.name
    })
    if (failurePhase === 'load_profile') {
      if (invalidBangumiToken(err)) return c.json({ error: 'Bangumi 未接受当前令牌，请重新授权' }, 401)
      return c.json({ error: 'Bangumi 暂时无法确认账号资料，请稍后重新发起登录' }, 503)
    }
    return c.json({ error: 'Bangumi OAuth 回调处理失败，请稍后重试' }, 500)
  }
})

app.post('/refresh-token', async c => {
  try {
    const body = await c.req.json().catch(() => ({}))
    const refreshToken = String(body?.refreshToken || getBangumiRefreshToken(c) || '').trim()
    if (!refreshToken) return c.json({ error: '缺少 refresh token' }, 400)
    const { appId, appSecret } = getOAuthCredentials(c.env, '/user/refresh-token')
    const { accessToken, refreshToken: returnedRefreshToken, userId } = await exchangeBangumiOAuthCode({
      code: refreshToken,
      appId,
      appSecret,
      redirectUri: redirectUri(c),
      grantType: 'refresh_token'
    })
    const newRefreshToken = returnedRefreshToken || refreshToken
    if (!accessToken) return c.json({ error: '刷新 Token 失败' }, 400)
    const user = await loadBangumiProfile(accessToken, isChina(c), userId)
    setBangumiAccessCookie(c, accessToken)
    setBangumiRefreshCookie(c, newRefreshToken)
    return c.json({ data: { user, authenticated: true } })
  } catch (err) {
    if (invalidBangumiToken(err) || err?.providerError === 'invalid_grant')
      return c.json({ error: '登录过期，请重新登录' }, 401)
    return c.json({ error: 'Bangumi 暂时无法刷新登录状态，请稍后重试' }, 503)
  }
})

app.get('/me', async c => {
  try {
    const token = getBangumiAccessToken(c)
    if (!token) return c.json({ error: '未登录' }, 401)
    const user = await loadBangumiProfile(token, isChina(c))
    return c.json({ data: user })
  } catch (err) {
    if (invalidBangumiToken(err)) return c.json({ error: '登录过期' }, 401)
    return c.json({ error: 'Bangumi 资料服务暂时不可用，请稍后重试' }, 503)
  }
})

app.post('/logout', c => {
  clearBangumiAccessCookie(c)
  clearBangumiRefreshCookie(c)
  return c.json({ data: { success: true }, code: 200 })
})

app.get('/:username/collections', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ error: '缺少用户名' }, 400)
    const offset = parseBoundedInteger(c.req.query('offset'), {
      min: 0,
      max: 10000000,
      fallback: 0
    })
    const limit = parseBoundedInteger(c.req.query('limit'), { min: 1, max: 100, fallback: 30 })
    if (offset === null || limit === null) return c.json({ error: '收藏列表参数不合法' }, 400)
    const client = getClient('', isChina(c))
    const data = await client.get('/v0/users/' + userPathSegment(username) + '/collections', {
      offset,
      limit
    })
    return c.json({ data: data.data || [], total: data.total || 0 })
  } catch (err) {
    const r = upstreamError(err.response?.status, err.response?.data, '获取用户收藏失败')
    return c.json({ error: r.error }, r.code)
  }
})

app.get('/:username/characters', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ error: '缺少用户名' }, 400)
    const token = getBangumiAccessToken(c)
    const client = token ? getClient(token, isChina(c)) : getClient('', isChina(c))
    const data = await client.get(`/v0/users/${userPathSegment(username)}/characters`, {
      limit: 10
    })
    return c.json({ data: data.data || [] })
  } catch {
    return c.json({ data: [] })
  }
})

app.get('/:username/persons', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ error: '缺少用户名' }, 400)
    const token = getBangumiAccessToken(c)
    const client = token ? getClient(token, isChina(c)) : getClient('', isChina(c))
    const data = await client.get(`/v0/users/${userPathSegment(username)}/persons`, { limit: 10 })
    return c.json({ data: data.data || [] })
  } catch {
    return c.json({ data: [] })
  }
})

app.get('/:username/indexes', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ error: '缺少用户名' }, 400)
    const token = getBangumiAccessToken(c)
    const client = token ? getClient(token, isChina(c)) : getClient('', isChina(c))
    // Bangumi v0 API 可能没有 /indexes，尝试调用，失败返回空数组
    const data = await client.get(`/v0/users/${userPathSegment(username)}/indexes`)
    return c.json({ data: data.data || [] })
  } catch {
    return c.json({ data: [] })
  }
})

app.get('/:username/friends', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ data: [] })
    const { html, url } = await fetchPublicProfile(c, username, '/friends')
    if (!html) return c.json({ data: [] })

    const friends = []
    const seen = new Set()
    // 按 <li 分割，每个好友块含 /user/{username} 链接 + avatar/sign
    const chunks = html.split(/<li\b/i)
    for (const chunk of chunks) {
      const linkMatch = chunk.match(/href="\/user\/([^"/?#]+)"/i)
      if (!linkMatch) continue
      const uname = linkMatch[1]
      if (uname === username || seen.has(uname)) continue
      seen.add(uname)

      // 昵称：取链接文本
      const nameRe = new RegExp(`href="/user/${escapeRegex(uname)}"[^>]*>([\\s\\S]*?)<\\/a>`, 'i')
      const nameMatch = chunk.match(nameRe)
      const nickname = nameMatch ? unescapeHtml(stripTags(nameMatch[1])) : uname

      // 头像
      const avatarMatch = chunk.match(/<img[^>]*src="([^"]+)"/i)
      const avatar = avatarMatch ? fixUrl(avatarMatch[1], new URL(url).origin) : ''

      // 签名
      const signMatch =
        chunk.match(/<p[^>]*class="[^"]*sign[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
        chunk.match(/class="sign"[^>]*>([\s\S]*?)<\//i)
      const sign = signMatch ? unescapeHtml(stripTags(signMatch[1])) : ''

      friends.push({ username: uname, nickname, avatar, sign })
      if (friends.length >= 30) break
    }

    return c.json({ data: friends })
  } catch {
    return c.json({ data: [] })
  }
})

app.get('/:username/groups', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ data: [] })
    let profile
    try {
      profile = await fetchPublicProfile(c, username, '/groups')
    } catch (error) {
      if (error?.status !== 404) throw error
      profile = await fetchPublicProfile(c, username, '/group')
    }
    const { document } = parseHTML(profile.html)
    const list = document.querySelector('#memberGroupList, #group ul, .groups ul')
    const groups = new Map()
    for (const card of list?.querySelectorAll('li') || []) {
      const groupLinks = [...card.querySelectorAll('a[href^="/group/"]')]
        .map(anchor => ({ anchor, id: /^\/group\/([^/?#]+)\/?$/.exec(anchor.getAttribute('href'))?.[1] }))
        .filter(({ id }) => id && !['all', 'discover', 'topic'].includes(id))
      if (new Set(groupLinks.map(({ id }) => id)).size !== 1) continue
      const entry = groupLinks.find(({ anchor }) => anchor.textContent.trim() && !/^\d+$/.test(anchor.textContent.trim()))
      if (!entry || groups.has(entry.id)) continue
      const name = entry.anchor.textContent.trim()
      const countText = card.querySelector('.group_member, .l, strong')?.textContent || ''
      const count = /([0-9][0-9,]*)\s*位?\s*成员/.exec(card.textContent) || /^\s*([0-9][0-9,]*)/.exec(countText)
      const avatar = fixUrl(card.querySelector('img[src]')?.getAttribute('src'), new URL(profile.url).origin)
      groups.set(entry.id, { id: entry.id, name, avatar, member_count: count ? parseNumber(count[1]) : null })
      if (groups.size === 30) break
    }
    return c.json({ data: [...groups.values()] })
  } catch {
    return c.json({ data: [] })
  }
})

app.get('/:username/timeline', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ data: [] })
    const { html } = await fetchPublicProfile(c, username, '/timeline')
    if (!html) return c.json({ data: [] })

    const items = []
    // 时间线项在 class 含 tml-item 的 li/div 中
    const chunks = html.split(/(?=<li[^>]*class="[^"]*tml-item)|(?=<div[^>]*class="[^"]*tml-item)/i)
    for (const chunk of chunks) {
      if (!/tml-item/i.test(chunk)) continue

      // 类型：从 tml-xxx class 提取并映射
      const typeMatch =
        chunk.match(/class="[^"]*tml-item\s+tml-(\w+)/i) || chunk.match(/class="[^"]*tml-(\w+)/i)
      const rawType = typeMatch ? typeMatch[1] : 'unknown'
      const type = TIMELINE_TYPE_MAP[rawType] || rawType

      // subject 链接
      const subMatch = chunk.match(/href="\/subject\/(\d+)"[^>]*>([^<]+)<\/a>/i)
      const subject_id = subMatch ? subMatch[1] : ''
      const subject_name = subMatch ? unescapeHtml(subMatch[2].trim()) : ''

      // 动作文本：提取内容中的纯文本
      const contentMatch =
        chunk.match(/<div[^>]*class="[^"]*tml-content[^"]*"[^>]*>([\s\S]*?)<\/div>/i) ||
        chunk.match(/<p[^>]*class="[^"]*tml-content[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
        chunk.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
      let action = ''
      if (contentMatch) {
        action = contentMatch[1]
          .replace(/<a[^>]*>[\s\S]*?<\/a>/gi, '')
          .replace(/<[^>]+>/g, '')
          .replace(/\s+/g, ' ')
          .trim()
      }

      // 时间
      const timeMatch =
        chunk.match(/class="[^"]*tml-time[^"]*"[^>]*>([^<]+)<\//i) ||
        chunk.match(/class="[^"]*time[^"]*"[^>]*>([^<]+)<\//i)
      const time = timeMatch ? unescapeHtml(stripTags(timeMatch[1])) : ''

      items.push({ type, subject_id, subject_name, action, time })
      if (items.length >= 20) break
    }

    return c.json({ data: items })
  } catch {
    return c.json({ data: [] })
  }
})

app.get('/:username/stats-yearly', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ data: [] })
    const { html } = await fetchPublicProfile(c, username)
    if (!html) return c.json({ data: [] })

    const stats = []
    const seenYears = new Set()

    // 方法1：尝试从 <script> 内嵌 JSON 提取 chart 数据
    const scriptChartMatch = html.match(/(?:yearlyChart|charts|chartData)\s*=\s*(\[[\s\S]*?\]);/i)
    if (scriptChartMatch) {
      try {
        const data = JSON.parse(scriptChartMatch[1])
        for (const item of data) {
          if (item && item.year && !seenYears.has(item.year)) {
            seenYears.add(item.year)
            stats.push({
              year: parseInt(item.year),
              want: item.want || item.wish || 0,
              collect: item.collect || 0,
              doing: item.do || item.doing || 0,
              on_hold: item.on_hold || item.onhold || 0,
              dropped: item.dropped || item.drop || 0
            })
          }
        }
      } catch {
        /* 忽略 JSON 解析失败 */
      }
    }

    // 方法2：查找 data-year 属性
    if (!stats.length) {
      const dataYearRegex =
        /data-year="(\d{4})"[^>]*\sdata-(?:want|wish)="(\d*)"[^>]*\sdata-collect="(\d*)"[^>]*\sdata-doing="(\d*)"[^>]*\sdata-on_hold="(\d*)"[^>]*\sdata-dropped="(\d*)"/gi
      let dym
      while ((dym = dataYearRegex.exec(html)) !== null) {
        const year = parseInt(dym[1])
        if (!seenYears.has(year)) {
          seenYears.add(year)
          stats.push({
            year,
            want: parseNumber(dym[2]),
            collect: parseNumber(dym[3]),
            doing: parseNumber(dym[4]),
            on_hold: parseNumber(dym[5]),
            dropped: parseNumber(dym[6])
          })
        }
      }
    }

    // 方法3：解析 /user/{username}/list/{year} 链接附近的数字
    if (!stats.length) {
      const yearRegex =
        /href="\/user\/[^"]+\/(?:list|anime-list)\/(\d{4})[^"]*"[^>]*>([\s\S]{0,300}?)<\/a>/gi
      let ym
      while ((ym = yearRegex.exec(html)) !== null) {
        const year = parseInt(ym[1])
        if (seenYears.has(year)) continue
        const content = ym[2]
        const nums = content.match(/(\d+)/g) || []
        if (nums.length > 0) {
          seenYears.add(year)
          stats.push({
            year,
            want: parseInt(nums[0]) || 0,
            collect: parseInt(nums[1]) || 0,
            doing: parseInt(nums[2]) || 0,
            on_hold: parseInt(nums[3]) || 0,
            dropped: parseInt(nums[4]) || 0
          })
        }
      }
    }

    // 方法4：查找 chart 元素中年份和数字
    if (!stats.length) {
      // 匹配 <span class="year">2024</span> ... <span class="num">12</span>
      const chartRegex =
        /class="[^"]*year[^"]*"[^>]*>\s*(\d{4})\s*<[\s\S]{0,200}?class="[^"]*(?:num|count|rate)[^"]*"[^>]*>\s*(\d+)/gi
      let cm
      while ((cm = chartRegex.exec(html)) !== null) {
        const year = parseInt(cm[1])
        if (year >= 2000 && year <= 2030 && !seenYears.has(year)) {
          seenYears.add(year)
          stats.push({
            year,
            want: 0,
            collect: parseInt(cm[2]) || 0,
            doing: 0,
            on_hold: 0,
            dropped: 0
          })
        }
      }
    }

    // 方法5：查找 "2024 年" + 数字的通用模式
    if (!stats.length) {
      const yearStatRegex = /(\d{4})\s*年[\s\S]{0,80}?(\d+)\s*(?:部|个|条)/gi
      let ysm
      while ((ysm = yearStatRegex.exec(html)) !== null) {
        const year = parseInt(ysm[1])
        if (year >= 2000 && year <= 2030 && !seenYears.has(year)) {
          seenYears.add(year)
          stats.push({
            year,
            want: 0,
            collect: parseInt(ysm[2]) || 0,
            doing: 0,
            on_hold: 0,
            dropped: 0
          })
        }
      }
    }

    return c.json({ data: stats })
  } catch {
    return c.json({ data: [] })
  }
})

app.get('/:username', async c => {
  try {
    const username = c.req.param('username')
    if (!username) return c.json({ error: '缺少用户名' }, 400)
    const token = getBangumiAccessToken(c)
    const client = token ? getClient(token, isChina(c)) : getClient('', isChina(c))
    const user = await client.get(`/v0/users/${userPathSegment(username)}`)
    return c.json({ data: user })
  } catch {
    return c.json({ data: null })
  }
})

export default app
