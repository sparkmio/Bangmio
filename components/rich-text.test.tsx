import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { RichText } from './rich-text'

it('renders source links and preserves brackets and surrounding punctuation', () => {
  const html = renderToStaticMarkup(<RichText value={String.raw`
[Bangumi](http://bgm.tv/) [FAQ\]](<https://example.org/A_(B)>)
（https://example.org/a）。 (https://example.org/A_(B)).
[unsafe](javascript:alert(1))
`} />)
  const node = document.createElement('div')
  node.innerHTML = html
  expect([...node.querySelectorAll('a')].map(anchor => [
    anchor.textContent, anchor.getAttribute('href')
  ])).toEqual([
    ['Bangumi', 'http://bgm.tv/'], ['FAQ]', 'https://example.org/A_(B)'],
    ['https://example.org/a', 'https://example.org/a'],
    ['https://example.org/A_(B)', 'https://example.org/A_(B)']
  ])
  expect(node.textContent).toContain('（https://example.org/a）。')
})
