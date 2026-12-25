import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const { useSearchParams } = vi.hoisted(() => ({ useSearchParams: vi.fn() }))
vi.mock('next/navigation', () => ({ useSearchParams }))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  )
}))
vi.mock('./episode-list', () => ({ EpisodeList: () => <div>Episodes fixture</div> }))
vi.mock('./data-unavailable', () => ({ DataUnavailable: () => null }))
vi.mock('./collection-button', () => ({
  CollectionEditor: () => <div className="test-collection-editor">Collection fixture</div>
}))
vi.mock('./anime-card', () => ({ AnimeGrid: () => null }))
vi.mock('./rich-text', () => ({ RichText: () => <div>Summary fixture</div> }))

import { AnimeDetail, valueText } from './anime-detail'

let container: HTMLDivElement
let root: Root

const props = {
  subject: { id: 99, type: 2, name: 'Original title', name_cn: '中文标题', eps: 12 },
  infobox: []
}

beforeEach(() => {
  useSearchParams.mockReturnValue(null)
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ data: [] })))
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('anime detail collection placement', () => {
  it('renders the collection editor in the compact hero on overview', async () => {
    await act(async () => root.render(<AnimeDetail {...props} initialTab="overview" />))

    const hero = container.querySelector('.bm-detail-hero')!
    expect(hero.getAttribute('data-layout')).toBe('overview')
    const editor = container.querySelector('.test-collection-editor')!
    expect(hero.contains(editor)).toBe(true)
    expect(container.querySelectorAll('.test-collection-editor')).toHaveLength(1)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('switches directly between the banner and overview on tab navigation', async () => {
    await act(async () => root.render(<AnimeDetail {...props} initialTab="episodes" />))

    expect(container.querySelector('.test-collection-editor')).toBeNull()
    expect(container.querySelector('.bm-detail-hero')?.getAttribute('data-layout')).toBe('banner')
    expect(container.textContent).toContain('Episodes fixture')
    await act(async () => root.render(<AnimeDetail {...props} initialTab="overview" />))
    expect(container.querySelector('.bm-detail-hero')?.getAttribute('data-layout')).toBe('overview')
    expect(container.querySelector('.test-collection-editor')).not.toBeNull()
  })

  it('updates from the URL without resetting the already mounted collection editor', async () => {
    const view = <AnimeDetail {...props} />
    await act(async () => root.render(view))
    const editor = container.querySelector('.test-collection-editor')
    useSearchParams.mockReturnValue(new URLSearchParams('tab=characters'))
    await act(async () => root.render(<AnimeDetail {...props} />))
    expect(container.querySelector('[data-detail-tab="characters"]')).not.toBeNull()
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/anime/99/characters',
      expect.objectContaining({ credentials: 'omit' })
    )
    expect(editor?.closest('[hidden]')).not.toBeNull()
    useSearchParams.mockReturnValue(new URLSearchParams('tab=overview'))
    await act(async () => root.render(<AnimeDetail {...props} />))
    expect(container.querySelector('.test-collection-editor')).toBe(editor)
    expect(editor?.closest('[hidden]')).toBeNull()
  })
})

describe('Bangumi infobox values', () => {
  it('renders structured aliases as readable text instead of JSON', () => {
    expect(valueText([{ v: 'K-On!' }, { v: ['轻音少女', { value: 'けいおん!' }] }])).toBe(
      'K-On! / 轻音少女 / けいおん!'
    )
  })
})

describe('external rating recovery', () => {
  it('retries degraded sources on request', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      return {
        ok: true,
        json: async () =>
          url.includes('/ratings/other')
            ? { data: null, degraded: true, degradedSources: { mal: true, imdb: false } }
            : { data: {} }
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    await act(async () => root.render(<AnimeDetail {...props} initialTab="douban" />))
    const retry = [...container.querySelectorAll('button')].find(
      button => button.textContent === '重试评分源'
    )!
    expect(retry).toBeTruthy()

    await act(async () => retry.click())

    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/ratings/other'))
    ).toHaveLength(2)
  })
})
