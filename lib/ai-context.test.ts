import { afterEach, describe, expect, it } from 'vitest'
import { pageContext } from './ai-context'
afterEach(() => {
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
})
describe('AI page context', () => {
  it('preserves public HTML structure from the active tab and excludes private or hidden content', () => {
    window.history.replaceState(null, '', '/anime/1')
    document.body.innerHTML = `
      <main>
        <section data-ai-public>
          <h1 id="title">公开条目</h1>
          <section id="tab"><h2>简介</h2><p>作品 &amp; 剧情</p></section>
          <section data-ai-private>我的评分和短评</section>
          <div class="bm-watch-progress-card">我的观看进度</div>
          <p hidden>隐藏标签</p>
          <p style="display:none">CSS 隐藏正文</p>
          <p aria-hidden="true">隐藏辅助内容</p>
          <form><p>输入提示</p><input value="secret"></form>
          <script>secretScript</script>
          <a href="/anime/1?token=secret" data-user="secret">条目链接</a>
        </section>
        <section>未标注的页面内容</section>
        <div hidden><div data-ai-public>隐藏上层节点</div></div>
      </main>
    `
    expect(pageContext().replace(/ +/g, ' ')).toBe(
      '<section> <h1>公开条目</h1> <section><h2>简介</h2><p>作品 &amp; 剧情</p></section> <a>条目链接</a> </section>'
    )
    document.querySelector('#tab')!.innerHTML = '<h2>角色列表</h2><ul><li>主要角色</li></ul>'
    expect(pageContext()).toContain('<h2>角色列表</h2><ul><li>主要角色</li></ul>')
    expect(pageContext()).not.toContain('简介')
  })
  it('limits the escaped HTML without cutting tags or character references', () => {
    window.history.replaceState(null, '', '/person/1?private=query')
    document.body.innerHTML = '<main><section data-ai-public><p></p></section></main>'
    document.querySelector('p')!.textContent = '<&'.repeat(5000)
    const html = pageContext()
    expect(html.length).toBeGreaterThan(5900)
    expect(html.length).toBeLessThanOrEqual(6000)
    expect(html).toMatch(/^<section><p>(?:&lt;|&amp;)+<\/p><\/section>$/)
    expect(html).not.toContain('private=query')
  })
  it.each(['/settings', '/profile', '/', '/login', '/anime/1/talkbox'])(
    'does not capture private/list routes %s',
    path => {
      window.history.replaceState(null, '', path)
      document.body.innerHTML = '<main><section data-ai-public>private info</section></main>'
      expect(pageContext()).toBe('')
    }
  )
})
