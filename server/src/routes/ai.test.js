import { afterEach, describe, expect, it, vi } from 'vitest'
import app from './ai.js'

describe('AI chat route', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('does not expose an unconfigured service', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await app.request(
      '/chat',
      { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: '你好' }] }) },
      {}
    )
    expect(response.status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends bounded HTML to StepFun with low reasoning and returns only the final answer', async () => {
    const html = '<article><h1>示例动画</h1></article>'
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '你好，我能帮你查找番剧资料。', reasoning: 'fixture' } }]
          }),
          { status: 200 }
        )
      )
    vi.stubGlobal('fetch', fetchMock)
    const response = await app.request(
      '/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: '介绍一下这部动画' }],
          context: html + 'a'.repeat(7000)
        })
      },
      { STEPFUN_API_KEY: 'test-key' }
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      code: 200,
      data: { message: '你好，我能帮你查找番剧资料。' }
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.stepfun.com/v1/chat/completions',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer test-key' })
      })
    )
    const request = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(request).toMatchObject({ model: 'step-3.7-flash', reasoning_effort: 'low' })
    expect(request.messages[0]).toMatchObject({ role: 'system' })
    expect(request.messages[0].content).not.toContain(html)
    expect(JSON.parse(request.messages[1].content)).toEqual({
      question: '介绍一下这部动画',
      pageHtml: html + 'a'.repeat(7000 - html.length)
    })
  })

  it('uses the same provider for suggestions', async () => {
    const suggestions = ['这部动画应该从哪一季开始看？']
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ choices: [{ message: { content: JSON.stringify(suggestions) } }] })
    )
    vi.stubGlobal('fetch', fetchMock)
    const response = await app.request(
      '/suggestions',
      { method: 'POST', body: JSON.stringify({}) },
      { STEPFUN_API_KEY: 'test-key' }
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ code: 200, data: { suggestions } })
    const request = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(request).toMatchObject({ model: 'step-3.7-flash', reasoning_effort: 'low' })
    expect(request.messages[1].content).toContain('只返回 JSON 数组')
  })
})
