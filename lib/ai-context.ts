const DETAIL_PATH = /^\/(anime|person|character)\/\d+\/?$/
const MAX_HTML_LENGTH = 6000
const MAX_NODES = 2000
const OMIT = [
  'form, input, textarea, select, button, script, style, template, noscript',
  'nav, iframe, object, embed, canvas, svg, details:not([open])',
  '[hidden], [inert], [aria-hidden="true"], [data-ai-private]',
  '.bm-detail-collection-wrap, .bm-collection-editor, .bm-watch-progress-card, .bm-ai-panel'
].join(', ')
const HTML_TAGS = new Set(
  'article section h1 h2 h3 h4 h5 h6 p ul ol li dl dt dd table caption thead tbody tr td th blockquote a strong em b i code pre time span'.split(
    ' '
  )
)
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }

export function isPublicDetailPath(pathname: string) {
  return DETAIL_PATH.test(pathname)
}

function hidden(element: Element) {
  const style = window.getComputedStyle(element)
  return (
    style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
  )
}

function serializeText(value: string, limit: number) {
  let html = ''
  for (const char of value.slice(0, limit).replace(/\s+/g, ' ')) {
    const escaped = ESCAPES[char] ?? char
    if (html.length + escaped.length > limit) break
    html += escaped
  }
  return html
}

/** Capture only the rendered public detail sections when the user sends a message. */
export function pageContext() {
  if (typeof document === 'undefined' || !isPublicDetailPath(window.location.pathname)) return ''
  let remainingNodes = MAX_NODES

  function serialize(node: Node, limit: number, depth = 0): string {
    if (limit <= 0 || remainingNodes-- <= 0 || depth > 40) return ''
    if (node.nodeType === Node.TEXT_NODE) return serializeText(node.textContent || '', limit)
    if (!(node instanceof HTMLElement) || node.matches(OMIT) || hidden(node)) return ''

    const tag = node.localName
    if (tag === 'br') return limit >= 4 ? '<br>' : ''
    const keepTag = HTML_TAGS.has(tag)
    const tagLength = keepTag ? tag.length * 2 + 5 : 0
    let content = ''
    for (const child of node.childNodes) {
      if (remainingNodes <= 0 || content.length >= limit - tagLength) break
      content += serialize(child, limit - tagLength - content.length, depth + 1)
    }
    if (!keepTag || !content.trim()) return content
    return `<${tag}>${content}</${tag}>`
  }

  let html = ''
  for (const root of document.querySelectorAll<HTMLElement>('main [data-ai-public]')) {
    if (html.length >= MAX_HTML_LENGTH || remainingNodes <= 0) break
    if (root.closest(OMIT)) continue
    // display:none on an ancestor is not reflected in the root's computed display.
    let ancestor = root.parentElement
    while (ancestor && !hidden(ancestor)) ancestor = ancestor.parentElement
    if (ancestor) continue
    html += serialize(root, MAX_HTML_LENGTH - html.length)
  }
  return html.trim()
}
