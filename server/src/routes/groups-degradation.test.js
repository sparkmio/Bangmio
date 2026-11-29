import { afterEach, describe, expect, it, vi } from 'vitest'
import app from './groups.js'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('uses the member and discussion pagers without mixing page types or counts', async () => {
  const pager = (page, pages) => `<div class="page_inner"><span class="p_edge">(
    ${page} / ${pages})</span></div>`
  const members = ids => '<ul id="memberUserList">' + ids.map(id =>
    `<li class="user"><strong><a href="/user/${id}">用户</a></strong></li>`).join('') + '</ul>'
  const topics = ids => '<table class="topic_list">' + ids.map(id =>
    `<tr class="topic"><td class="subject"><a href="/group/topic/${id}">话题</a></td></tr>`).join('') + '</table>'
  const upstream = vi.fn(async target => {
    const url = new URL(target)
    if (!url.pathname.endsWith('/members')) return new Response(topics([10, 11]))
    return new Response('<h2>小组长</h2><div>' + members([99]) + '</div>' +
      '<h2>小组成员</h2><div>' + (url.search ? members([5]) : members([1, 2])) + '</div>' +
      (url.search ? pager(3, 3) : pager(1, 3)))
  })
  vi.stubGlobal('fetch', upstream)

  const response = await app.request('/pager-fixture/stats', {}, {})
  await expect(response.json()).resolves.toEqual({
    data: { member_count: 5, topic_count: 2 }, degraded: false
  })
  const cached = await app.request('/pager-fixture/stats?kind=members', {}, {})
  await expect(cached.json()).resolves.toEqual({ data: { member_count: 5 }, degraded: false })
  expect(upstream).toHaveBeenCalledTimes(3)
})

it('does not assign a total when an upstream pager repeats the first page', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(`
    <ul id="memberUserList"><li class="user"><strong><a href="/user/1">用户</a></strong></li></ul>
    <div class="page_inner"><span class="p_edge">(1 / 8)</span></div>`)))
  const response = await app.request('/repeated-pager-fixture/stats?kind=members', {}, {})
  await expect(response.json()).resolves.toEqual({ data: { member_count: null }, degraded: true })
})

describe('group discovery fallback', () => {
  it('serves the last successful topics as degraded data after upstream failure', async () => {
    vi.useFakeTimers()
    const html = `<!doctype html><table class="topic_list"><tbody><tr>
      <td><a href="/group/topic/321">可用话题</a></td>
      <td><a href="/group/forum">站务论坛</a></td>
      <td><a href="/user/tester">测试用户</a></td><td>(12)</td>
    </tr></tbody></table>`
    const upstream = vi.fn().mockImplementation(async () => new Response(html))
    vi.stubGlobal('fetch', upstream)

    const firstResponse = await app.request('/discover', {}, {})
    expect(firstResponse.status).toBe(200)
    await expect(firstResponse.json()).resolves.toMatchObject({
      data: [expect.objectContaining({ id: '321', title: '可用话题' })],
      degraded: false
    })

    vi.setSystemTime(Date.now() + 6 * 60 * 1000)
    upstream.mockRejectedValue(new Error('upstream unavailable'))

    const fallbackResponse = await app.request('/discover', {}, {})
    expect(fallbackResponse.status).toBe(200)
    await expect(fallbackResponse.json()).resolves.toMatchObject({
      data: [expect.objectContaining({ id: '321', title: '可用话题' })],
      degraded: true
    })
    expect(upstream.mock.calls.length).toBe(3)
  })

  it('does not cache a degraded group list as a successful result', async () => {
    vi.stubGlobal('caches', undefined)
    const upstream = vi.fn().mockResolvedValue(
      new Response(`<html><body><h1>暂时不可用</h1><div>${'x'.repeat(600)}</div></body></html>`)
    )
    vi.stubGlobal('fetch', upstream)

    const first = await app.request('/', {}, { CF_IP_COUNTRY: 'CN' })
    const firstCallCount = upstream.mock.calls.length
    expect(first.status).toBe(200)
    await expect(first.json()).resolves.toMatchObject({ degraded: true })

    const second = await app.request('/', {}, { CF_IP_COUNTRY: 'CN' })
    expect(second.status).toBe(200)
    expect(upstream.mock.calls.length).toBeGreaterThan(firstCallCount)
  })
})
