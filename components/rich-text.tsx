import type { ReactNode } from 'react'

const LINK_RE =
  /\[((?:\\.|[^\]\\])+)\]\(\s*(?:<(https?:\/\/[^\s<>]+)>|(https?:\/\/(?:\([^\s()]*\)|[^\s()<>])+))\s*\)|(https?:\/\/[^\s<>"'。，！？；：、）》】』」〉]+)/gi
const TRAILING_PUNCTUATION = /[.,!?;:]+$/

function bareDestination(value: string) {
  let href = value
  while (href) {
    if (TRAILING_PUNCTUATION.test(href)) {
      href = href.replace(TRAILING_PUNCTUATION, '')
    } else if (
      href.endsWith(')') &&
      (href.match(/\)/g)?.length || 0) > (href.match(/\(/g)?.length || 0)
    ) {
      href = href.slice(0, -1)
    } else break
  }
  return href
}

function lineParts(line: string): ReactNode[] {
  const parts: ReactNode[] = []
  let lastIndex = 0
  for (const match of line.matchAll(LINK_RE)) {
    const bareUrl = match[4]
    const href = bareUrl ? bareDestination(bareUrl) : match[2] || match[3]
    const label = bareUrl ? href : match[1].replace(/\\([\\\]])/g, '$1')
    const trailing = bareUrl?.slice(href.length)
    if (!URL.canParse(href)) continue
    if (match.index > lastIndex) parts.push(<span key={`text-${lastIndex}`}>{line.slice(lastIndex, match.index)}</span>)
    parts.push(<span key={`link-${match.index}`}><a href={href} target="_blank" rel="noopener noreferrer" className="text-link break-all">{label}</a>{trailing}</span>)
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < line.length) parts.push(<span key={`text-${lastIndex}`}>{line.slice(lastIndex)}</span>)
  return parts.length ? parts : [<span key="text-empty">{line}</span>]
}

export function RichText({ value, fallback = '暂无内容。' }: { value?: unknown; fallback?: string }) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  const content = text.trim() || fallback
  return <div className="rich-text">{content.split(/\r?\n/).map((line, index) => <p key={index}>{lineParts(line)}</p>)}</div>
}
