import { parseHTML } from 'linkedom'
import { BGM_USER_AGENT } from '../config.js'
import { logWarn } from '../utils/logger.js'
import { parseProviderInteger } from '../utils/validation.js'
import { getClient, getOfficialUserById } from './bangumi.js'
import { BGM_OFFICIAL_OAUTH_BASE, getBangumiTokenUserId } from './oauth.js'

const usernamePattern = /^[a-zA-Z0-9_-]{1,64}$/

function invalidProfile() {
  return Object.assign(new Error('Unverified Bangumi profile'), { name: 'InvalidProfileError' })
}

// Only expose identity and display fields, including for the legacy /user/{id} response.
function profileFields(profile, expectedId) {
  const id = parseProviderInteger(profile?.id)
  const username = profile?.username
  if (
    !id ||
    (expectedId !== undefined && id !== expectedId) ||
    typeof username !== 'string' ||
    !usernamePattern.test(username)
  )
    throw invalidProfile()

  const user = { id, username }
  for (const field of ['nickname', 'sign']) {
    if (typeof profile[field] === 'string') user[field] = profile[field]
  }
  if (profile.avatar && typeof profile.avatar === 'object') {
    user.avatar = {}
    for (const size of ['large', 'medium', 'small']) {
      if (typeof profile.avatar[size] === 'string') user.avatar[size] = profile.avatar[size]
    }
  }
  const group = parseProviderInteger(profile.user_group ?? profile.usergroup)
  if (group) user.user_group = group
  return user
}

function temporaryFailure(error) {
  if (error?.name === 'UnexpectedRedirectError') return false
  const status = error?.response?.status
  if (status != null) return status === 408 || status === 429 || (status >= 500 && status < 600)
  return ['TimeoutError', 'AbortError', 'NetworkError', 'TypeError'].includes(error?.name)
}

export function invalidBangumiToken(error) {
  return error?.code === 'invalid_token' || [401, 403].includes(error?.response?.status)
}

// If the whole API host is down, the official website maps numeric UIDs to
// canonical usernames. Never forward a token or follow the Location header.
async function websiteProfile(id) {
  const response = await fetch(`${BGM_OFFICIAL_OAUTH_BASE}/user/${id}`, {
    headers: { 'User-Agent': BGM_USER_AGENT, Accept: 'text/html' },
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(2000)
  })
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {})
    const location = response.headers.get('Location') || ''
    const username = /^(?:https:\/\/bgm\.tv)?\/user\/([a-zA-Z0-9_-]{1,64})\/?$/.exec(location)?.[1]
    if (![301, 302].includes(response.status) || !username || /^\d+$/.test(username))
      throw invalidProfile()
    return { id, username }
  }

  // Unrenamed accounts have no redirect. Require the official numeric profile
  // header, not an arbitrary link or text from a user's posts or a challenge page.
  const { document } = parseHTML(await response.text())
  const name = document.querySelector('#headerProfile .nameSingle .name')
  if (
    name?.querySelector('a')?.getAttribute('href') !== `/user/${id}` ||
    name.querySelector('small')?.textContent.trim() !== `@${id}`
  )
    throw invalidProfile()
  return { id, username: String(id) }
}

// grantUserId is only ever taken from the server-to-server token exchange.
// A browser token without a fresh grant needs independent proof via token_status.
export async function loadBangumiProfile(token, isChina, grantUserId) {
  if (!token || /\s/.test(token))
    throw Object.assign(new Error('Invalid token'), { code: 'invalid_token' })
  const startedAt = Date.now()
  let me
  try {
    me = await getClient(token, isChina).get('/v0/me')
  } catch (error) {
    if (!temporaryFailure(error)) throw error
    const id = grantUserId ?? (await getBangumiTokenUserId(token))
    if (!Number.isSafeInteger(id) || id <= 0) throw invalidProfile()
    let data
    let recovery = 'official_api'
    try {
      data = await getOfficialUserById(id)
    } catch (lookupError) {
      if (!temporaryFailure(lookupError)) throw invalidProfile()
      recovery = 'official_site'
      data = await websiteProfile(id)
    }
    const profile = profileFields(data, id)
    logWarn('Bangumi OAuth profile recovered', {
      recovery,
      errorName: error?.name,
      upstreamStatus: error?.response?.status,
      durationMs: Date.now() - startedAt
    })
    return profile
  }
  return profileFields(me, grantUserId)
}
