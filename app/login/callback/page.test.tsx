import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import LoginCallbackPage from './page'

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  setAuth: vi.fn(),
  params: 'code=test-code&state=test-state'
}))
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.params),
  useRouter: () => ({ replace: mocks.replace })
}))
vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ setAuth: mocks.setAuth }) }))

let root: Root
let container: HTMLDivElement

async function render() {
  await act(async () => {
    root.render(
      <StrictMode>
        <LoginCallbackPage />
      </StrictMode>
    )
  })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', vi.fn())
  container = document.createElement('div')
  root = createRoot(container)
  mocks.params = 'code=test-code&state=test-state'
  localStorage.setItem('bangmio_oauth_flow', 'login')
  localStorage.setItem('bangmio_oauth_redirect', '/watching')
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  localStorage.clear()
})

it('exchanges a one-time code once across Strict Mode replays and renders', async () => {
  let respond!: (response: Response) => void
  vi.mocked(fetch).mockReturnValue(
    new Promise<Response>(resolve => {
      respond = resolve
    })
  )
  await render()
  await render()
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/user/oauth-callback',
    expect.objectContaining({
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      body: JSON.stringify({ code: 'test-code', state: 'test-state' })
    })
  )
  const user = { id: 42, username: 'verified' }
  await act(async () => respond(Response.json({ data: { user, authenticated: true } })))
  expect(mocks.setAuth).toHaveBeenCalledExactlyOnceWith('', user, 'bangumi')
  expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/watching')
  expect(localStorage.getItem('bangmio_oauth_redirect')).toBeNull()
})

it('shows a temporary failure without resubmitting the code or trusting stale data', async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: '稍后重新发起登录' }, { status: 503 }))
  await render()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(mocks.setAuth).not.toHaveBeenCalled()
  expect(mocks.replace).not.toHaveBeenCalled()
  expect(container.textContent).toContain('稍后重新发起登录')
  expect(container.querySelector('a[href="/login?mode=bangumi"]')).not.toBeNull()
})

it('requires a state before sending any code', async () => {
  mocks.params = 'code=test-code'
  await render()
  expect(fetch).not.toHaveBeenCalled()
  expect(container.textContent).toContain('授权回调缺少必要参数')
})
