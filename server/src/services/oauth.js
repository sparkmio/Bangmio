// Credentials and OAuth grants are sent only to the official provider.
import { BGM_USER_AGENT } from '../config.js'
import { fetchWithTimeout } from '../utils/http.js'
import { logError } from '../utils/logger.js'
import { parseProviderInteger } from '../utils/validation.js'

export const BGM_OFFICIAL_OAUTH_BASE = 'https://bgm.tv'

function postOAuthForm(path, params, timeout) {
  return fetchWithTimeout(
    `${BGM_OFFICIAL_OAUTH_BASE}/oauth/${path}`,
    {
      method: 'POST',
      headers: {
        'User-Agent': BGM_USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: params.toString(),
      redirect: 'manual',
      cache: 'no-store'
    },
    timeout
  )
}

// Only used if /v0/me is unavailable and we don't have a UID from a fresh grant.
export async function getBangumiTokenUserId(accessToken) {
  const response = await postOAuthForm(
    'token_status',
    new URLSearchParams({ access_token: accessToken }),
    2500
  )
  const data = await response.json().catch(() => null)
  if (
    response.status === 401 ||
    response.status === 403 ||
    (response.status < 500 && data?.error === 'invalid_token')
  ) {
    throw Object.assign(new Error('Invalid Bangumi token'), { code: 'invalid_token' })
  }
  const userId = parseProviderInteger(data?.user_id)
  const expires = parseProviderInteger(data?.expires)
  if (
    !response.ok ||
    data?.error ||
    !userId ||
    !expires ||
    (data.access_token !== undefined && data.access_token !== accessToken)
  ) {
    throw Object.assign(new Error('Invalid Bangumi token status'), { name: 'TokenStatusError' })
  }
  if (expires <= Date.now() / 1000) {
    throw Object.assign(new Error('Expired Bangumi token'), { code: 'invalid_token' })
  }
  return userId
}

/**
 * 用授权码换取 Bangumi access token。
 * @param {{ code: string, appId: string, appSecret: string, redirectUri: string, grantType?: string }} input
 * @returns {Promise<{ accessToken: string, refreshToken: string, userId?: number }>} token 结果
 * @throws {Error & { code?: string, providerStatus?: number, providerError?: string }}
 */
export async function exchangeBangumiOAuthCode({
  code,
  appId,
  appSecret,
  redirectUri,
  grantType = 'authorization_code'
}) {
  const params = new URLSearchParams({
    grant_type: grantType,
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri
  })
  if (grantType === 'authorization_code') {
    params.set('code', code)
  } else {
    params.set('refresh_token', code)
  }

  try {
    const response = await postOAuthForm('access_token', params, 5000)
    if (
      response.status >= 500 ||
      response.status === 429 ||
      (response.status >= 300 && response.status < 400)
    ) {
      await response.body?.cancel().catch(() => {})
      throw Object.assign(new Error('Bangumi OAuth endpoint unavailable'), {
        name: 'OAuthUpstreamError'
      })
    }
    const data = await response.json().catch(() => ({}))
    const accessToken = data?.access_token
    if (response.ok && !data?.error && typeof accessToken === 'string' && accessToken.trim()) {
      const userId = parseProviderInteger(data.user_id)
      if (
        (data.user_id !== undefined && !userId) ||
        (data.expires_in !== undefined && !parseProviderInteger(data.expires_in))
      ) {
        throw Object.assign(new Error('Invalid Bangumi grant identity'), {
          name: 'InvalidGrantIdentityError'
        })
      }
      return {
        accessToken,
        refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
        ...(userId ? { userId } : {})
      }
    }

    const error = new Error(data?.error_description || data?.error || `HTTP ${response.status}`)
    error.code = 'provider_error'
    error.providerStatus = response.status
    error.providerError = data?.error || ''
    throw error
  } catch (err) {
    if (err?.code === 'provider_error') throw err
    logError('Bangumi OAuth endpoint request failed', { error: err?.name })
    throw Object.assign(new Error('Bangumi OAuth endpoint unavailable'), { code: 'network_error' })
  }
}
