'use client'

import { BangumiImage } from '@/components/bangumi-image'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { EpisodeList } from './episode-list'
import { DataUnavailable } from './data-unavailable'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CollectionEditor } from './collection-button'
import { AnimeGrid } from './anime-card'
import { RichText } from './rich-text'
import { apiFetch as requestApi, displayName, imageUrl, imageUrls } from '@/lib/api'
import { detailTabFrom, type DetailTabKey } from '@/lib/detail-tabs'
import {
  doubanSearchTitles,
  extractOtherRatingIds,
  externalSearchTitle,
  externalSearchTitles
} from '@/lib/other-rating-ids'
import { animeDetailRetryKey } from '@/lib/anime-detail-recovery'
import type { ApiResult, ImageSet, Subject } from '@/lib/types'

type Credit = {
  id?: number
  name?: string
  name_cn?: string
  relation?: string
  role?: string
  type?: number
  order?: number
  career?: string[]
  images?: ImageSet
}
type InfoboxItem = { key?: string; value?: unknown }
type Props = {
  subject: Subject
  staleData?: boolean
  infobox: InfoboxItem[]
  /** 由 URL ?tab= 决定、在 Dock 里切换的当前板块 */
  initialTab?: TabKey
}

function DetailList<T>({
  path,
  label,
  showWhileLoading = false,
  children
}: {
  path: string
  label: string
  showWhileLoading?: boolean
  children: (items: T[]) => ReactNode
}) {
  const [items, setItems] = useState<T[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void requestApi<T[]>(path, { signal: controller.signal, credentials: 'omit' })
      .then(response => {
        if (!Array.isArray(response.data)) throw new Error('Invalid detail list')
        if (!controller.signal.aborted) setItems(response.data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [path, attempt])

  return (
    <>
      {failed ? (
        <DataUnavailable
          label={label}
          retry={() => {
            setFailed(false)
            setAttempt(value => value + 1)
          }}
        />
      ) : !items ? (
        <p role="status">正在加载{label}…</p>
      ) : null}
      {items || showWhileLoading ? children(items || []) : null}
    </>
  )
}
type TabKey = DetailTabKey
type DoubanData = {
  id?: string | number
  title?: string
  rate?: string | number
  url?: string
  release_year?: string | number
  types?: string[]
  episodes_count?: number
  short_comment?: { content?: string } | null
}
type DoubanComment = {
  user?: string
  rating?: number
  time?: string
  useful?: number
  content?: string
}
type DoubanReview = DoubanComment & { title?: string }
type ExternalRating = { id?: string; score?: number | null; votes?: number | null; url?: string }
type OtherRatings = {
  mal?: ExternalRating | null
  imdb?: ExternalRating | null
}
type WikipediaResult = { title?: string; description?: string; extract?: string; url?: string }
type MusicResult = {
  id?: number | string
  name?: string
  name_cn?: string
  artists?: string | string[]
  album?: string
  url?: string
  cover?: string
  relation?: string
}
type BilibiliData = {
  title?: string
  url?: string
  cover?: string
  score?: number | null
  episodes?: number
}

export function valueText(value: unknown): string {
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join(' / ')
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  const preferred =
    record.v ?? record.value ?? record.name ?? record.title ?? record.text ?? record.content
  if (preferred !== undefined) return valueText(preferred)
  return Object.values(record).map(valueText).filter(Boolean).join(' / ')
}

function importantInfobox(infobox: InfoboxItem[]) {
  const important =
    /原作|导演|监督|系列构成|脚本|音乐|人物设定|角色设计|制作|制作公司|放送|首播|发行|集数|话数|时长|地区|语言|类型|出版社/i
  return infobox.filter(item => important.test(String(item.key || ''))).slice(0, 8)
}

async function apiFetch<T>(path: string) {
  const payload = await requestApi<T>(path)
  return payload.data as T
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
      <span className="w-1 h-5 rounded-full bg-primary" />
      {children}
    </h2>
  )
}

function Empty({ children = '暂无资料' }: { children?: ReactNode }) {
  return <div className="py-10 text-center text-sm text-base-content/40">{children}</div>
}

function creditImportance(item: Credit, index: number) {
  const relation = `${item.relation || ''} ${item.role || ''}`.toLowerCase()
  if (/(主角|主人公|男主|女主|主役|protagonist|main)/i.test(relation)) return 0
  if (/(配角|主要|supporting|main cast)/i.test(relation)) return 1
  return 10 + (Number.isFinite(Number(item.order)) ? Number(item.order) : index)
}

function Credits({ items, kind }: { items: Credit[]; kind: 'character' | 'person' }) {
  const [expanded, setExpanded] = useState(false)
  if (!items.length) return <Empty>暂无{kind === 'character' ? '角色' : '制作人员'}资料</Empty>
  const sorted = items
    .map((item, index) => ({ item, priority: creditImportance(item, index) }))
    .sort((a, b) => a.priority - b.priority)
  return (
    <>
      <div className="bm-credit-grid">
        {sorted.slice(0, expanded ? sorted.length : 32).map(({ item }, index) => {
          const name = item.name_cn || item.name || '未命名'
          const image = imageUrl(item.images)
          const identity =
            item.relation ||
            item.role ||
            item.career?.[0] ||
            (kind === 'character' ? '角色' : '制作人员')
          return (
            <Link
              href={`/${kind}/${item.id || index}`}
              key={item.id || `${name}-${index}`}
              className="bm-credit-card"
            >
              <div className="bm-credit-photo">
                {image ? (
                  <BangumiImage src={image} alt={name} loading="lazy" decoding="async" />
                ) : (
                  <span>{name.slice(0, 1)}</span>
                )}
              </div>
              <div className="bm-credit-copy">
                <strong>{name}</strong>
                <small>{identity}</small>
              </div>
            </Link>
          )
        })}
      </div>
      {sorted.length > 32 ? (
        <button
          type="button"
          className="btn btn-ghost mt-4"
          aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}
        >
          {expanded ? '收起' : `展开全部 ${sorted.length} 项`}
        </button>
      ) : null}
    </>
  )
}

function StarRating({ score, size = 'text-base' }: { score?: number; size?: string }) {
  const value = Math.max(0, Math.min(5, Number(score || 0) / 2))
  return (
    <span className={`bm-star-rating ${size}`} role="img" aria-label={`${value.toFixed(1)} / 5 星`}>
      <span className="bm-star-rating-base" aria-hidden="true">
        ★★★★★
      </span>
      <span
        className="bm-star-rating-fill"
        aria-hidden="true"
        style={{ width: `${(value / 5) * 100}%` }}
      >
        ★★★★★
      </span>
    </span>
  )
}

function RatingChart({ subject }: { subject: Subject }) {
  const counts = subject.rating?.count || {}
  const scores = Array.from({ length: 10 }, (_, index) => 10 - index)
  const values = scores.map(score => Number(counts[score] || 0))
  const max = Math.max(0, ...values)
  const total = Number(subject.rating?.total || values.reduce((sum, value) => sum + value, 0))
  return (
    <article className="bm-rating-chart-card" aria-label="评分分布">
      <header>
        <div>
          <h3>评分分布</h3>
          <p>{total.toLocaleString()} 人评分</p>
        </div>
        <strong>{subject.rating?.score ? Number(subject.rating.score).toFixed(1) : '—'}</strong>
      </header>
      <div className="bm-rating-chart-bars">
        {scores.map((score, index) => {
          const count = values[index]
          const height = max ? Math.max(5, (count / max) * 100) : 0
          return (
            <div
              className="bm-rating-chart-column"
              key={score}
              title={score + ' 分：' + count + ' 人'}
            >
              <span className="bm-rating-chart-count">{count || ''}</span>
              <div className="bm-rating-chart-bar-track">
                <span className="bm-rating-chart-bar" style={{ height: height + '%' }} />
              </div>
              <small>{score}</small>
            </div>
          )
        })}
      </div>
      <div className="bm-rating-chart-caption">
        <StarRating score={subject.rating?.score} size="text-sm" />
        <span>10 分制</span>
      </div>
    </article>
  )
}

function CollectionChart({ subject }: { subject: Subject }) {
  const collection = subject.collection || {}
  const items: Array<[string, string, string]> = [
    ['wish', '想看', 'text-blue-400'],
    ['doing', '在追', 'text-emerald-400'],
    ['collect', '看过', 'text-primary'],
    ['dropped', '弃番', 'text-red-400']
  ]
  return (
    <div className="rounded-xl bg-base-200/40 p-5">
      <h3 className="font-semibold text-sm text-base-content/80 mb-4">收藏统计</h3>
      <div className="grid grid-cols-2 gap-3">
        {items.map(([key, label, color]) => (
          <div key={key} className="text-center p-3 rounded-lg bg-base-300/30">
            <p className={`text-xl font-bold ${color}`}>
              {Number(collection[key] || 0).toLocaleString()}
            </p>
            <p className="text-xs mt-1 text-base-content/40">{label}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

function ExternalLinks({
  subject,
  douban,
  bilibili
}: {
  subject: Subject
  douban?: DoubanData | null
  bilibili?: BilibiliData | null
}) {
  const title = displayName(subject)
  const links: Array<[string, string]> = [
    ['Bangumi 条目', `https://bangumi.tv/subject/${subject.id}`],
    ['豆瓣', douban?.url || `https://www.douban.com/search?q=${encodeURIComponent(title)}`],
    ['网易云音乐', `https://music.163.com/#/search/m/?s=${encodeURIComponent(title)}`],
    [
      'B 站',
      bilibili?.url || `https://search.bilibili.com/bangumi?keyword=${encodeURIComponent(title)}`
    ],
    [
      'girigirilove',
      `https://ani.girigirilove.com/search/-------------.html?wd=${encodeURIComponent(title)}`
    ],
    ['萌娘百科', `https://zh.moegirl.org.cn/index.php?search=${encodeURIComponent(title)}`]
  ]
  return (
    <section>
      <SectionTitle>外部链接</SectionTitle>
      <div className="flex flex-wrap gap-2">
        {links.map(([label, href]) => (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm btn-ghost border border-base-300/70"
          >
            {label} ↗
          </a>
        ))}
      </div>
      <p className="text-xs text-base-content/35 mt-3">
        外部网站内容由对应站点提供，本站只保留跳转入口。
      </p>
    </section>
  )
}

function EmbedFrame({
  src,
  title,
  fallbackHref = src
}: {
  src: string
  title: string
  fallbackHref?: string
}) {
  const [html, setHtml] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setHtml('')
    setFailed(false)
    void fetch(src, { headers: { Accept: 'text/html' }, signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      })
      .then(value => setHtml(value))
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setFailed(true)
      })
    return () => controller.abort()
  }, [src])

  if (failed)
    return (
      <div className="rounded-xl border border-base-300 bg-base-200/30 p-6 text-center">
        <p className="text-sm text-base-content/50 mb-3">页面暂时无法嵌入</p>
        <a
          className="btn btn-sm btn-primary"
          href={fallbackHref}
          target="_blank"
          rel="noopener noreferrer"
        >
          打开原页面 ↗
        </a>
      </div>
    )
  if (!html)
    return (
      <div className="bm-embed-loading" role="status">
        正在加载页面…
      </div>
    )
  return (
    <iframe
      title={title}
      srcDoc={html}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      className="bm-embed-frame w-full rounded-xl border border-base-300 bg-white"
      loading="lazy"
    />
  )
}

function CoverImage({ src, alt = '' }: { src?: string; alt?: string }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) return <span aria-hidden="true">♫</span>
  return (
    <BangumiImage
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  )
}

function OtherRatingsPanel({ subject }: { subject: Subject }) {
  const searchTitle = externalSearchTitle(subject)
  const searchTitles = useMemo(() => externalSearchTitles(subject), [subject])
  const year = String(subject.air_date || subject.date || '').match(/(?:19|20)\d{2}/)?.[0] || ''
  const { malId, imdbId } = extractOtherRatingIds(subject.infobox || [])
  const [ratings, setRatings] = useState<OtherRatings | null>(null)
  const [loading, setLoading] = useState(true)
  const [failedSources, setFailedSources] = useState({ mal: false, imdb: false })
  const [retryAttempt, setRetryAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    if (!malId && !imdbId && !searchTitles.length) {
      setRatings(null)
      setLoading(false)
      setFailedSources({ mal: false, imdb: false })
      return
    }
    const query = new URLSearchParams()
    if (malId) query.set('mal_id', malId)
    if (imdbId) query.set('imdb_id', imdbId)
    for (const title of searchTitles) query.append('title', title)
    if (year) query.set('year', year)
    setLoading(true)
    setFailedSources({ mal: false, imdb: false })
    void requestApi<OtherRatings>(`/ratings/other?${query.toString()}`)
      .then(payload => {
        if (!alive) return
        setRatings(payload.data || null)
        setFailedSources({
          mal: payload.degradedSources?.mal ?? payload.degraded === true,
          imdb: payload.degradedSources?.imdb ?? payload.degraded === true
        })
      })
      .catch(() => {
        if (alive) setFailedSources({ mal: true, imdb: true })
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [malId, imdbId, searchTitles, year, retryAttempt])

  const providers = [
    {
      key: 'mal',
      name: 'MyAnimeList',
      mark: 'MAL',
      id: ratings?.mal?.id || malId,
      rating: ratings?.mal,
      entryUrl: malId ? `https://myanimelist.net/anime/${malId}` : '',
      searchUrl: searchTitle
        ? `https://myanimelist.net/anime.php?q=${encodeURIComponent(searchTitle)}`
        : 'https://myanimelist.net/anime.php'
    },
    {
      key: 'imdb',
      name: 'IMDb',
      mark: 'IMDb',
      id: ratings?.imdb?.id || imdbId,
      rating: ratings?.imdb,
      entryUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : '',
      searchUrl: searchTitle
        ? `https://www.imdb.com/find/?q=${encodeURIComponent(searchTitle)}`
        : 'https://www.imdb.com/search/title/'
    }
  ] as const
  const hasFailedSource = failedSources.mal || failedSources.imdb

  return (
    <div className="space-y-7">
      <section>
        <SectionTitle>跨站评分</SectionTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {providers.map(provider => (
            <article
              key={provider.key}
              className="rounded-xl border border-base-300 bg-base-200/35 p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="grid place-items-center w-10 h-10 rounded-lg bg-base-100 text-sm font-bold shrink-0">
                    {provider.mark}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-semibold truncate">{provider.name}</h3>
                    <p className="text-xs text-base-content/50">
                      {loading
                        ? provider.id
                          ? '正在获取评分…'
                          : '正在检索条目…'
                        : provider.rating?.score != null
                          ? provider.rating.votes == null
                            ? '平台用户评分'
                            : `${provider.rating.votes.toLocaleString()} 人评分`
                          : failedSources[provider.key]
                            ? '站内评分不可用，请前往原站'
                            : provider.id
                              ? '暂无评分'
                              : '未找到匹配条目'}
                    </p>
                  </div>
                </div>
                <strong className="text-2xl font-bold tabular-nums shrink-0">
                  {provider.rating?.score == null ? '—' : provider.rating.score.toFixed(1)}
                </strong>
              </div>
              <a
                className="btn btn-xs btn-ghost mt-3"
                href={provider.rating?.url || provider.entryUrl || provider.searchUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {provider.rating?.url || provider.entryUrl ? '查看条目 ↗' : '搜索条目 ↗'}
              </a>
            </article>
          ))}
        </div>
        {hasFailedSource ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-xs text-base-content/50">
              部分评分源暂时不可用，其他评分和详情页不受影响。
            </p>
            <button
              className="btn btn-xs btn-ghost"
              type="button"
              disabled={loading}
              onClick={() => setRetryAttempt(value => value + 1)}
            >
              {loading ? '重试中…' : '重试评分源'}
            </button>
          </div>
        ) : null}
      </section>
      <section>
        <SectionTitle>豆瓣资料</SectionTitle>
        <DoubanPanel subject={subject} />
      </section>
    </div>
  )
}

function DoubanPanel({ subject }: { subject: Subject }) {
  const title = displayName(subject)
  const searchTitles = useMemo(() => doubanSearchTitles(subject), [subject])
  const year = String(subject.air_date || subject.date || '').match(/(?:19|20)\d{2}/)?.[0] || ''
  const [loading, setLoading] = useState(true)
  const [details, setDetails] = useState<DoubanData | null>(null)
  const [summary, setSummary] = useState<{ intro?: string } | null>(null)
  const [comments, setComments] = useState<DoubanComment[]>([])
  const [reviews, setReviews] = useState<DoubanReview[]>([])
  useEffect(() => {
    let alive = true
    if (!searchTitles.length) {
      setLoading(false)
      setDetails(null)
      return () => {
        alive = false
      }
    }
    setLoading(true)
    setDetails(null)
    setSummary(null)
    setComments([])
    setReviews([])
    const query = new URLSearchParams()
    for (const name of searchTitles) query.append('name', name)
    if (year) query.set('year', year)
    void apiFetch<DoubanData>(`/douban/by-name?${query.toString()}`)
      .then(data => {
        if (!alive) return
        setDetails(data || null)
        if (!data?.id) return null
        return Promise.all([
          apiFetch<{ intro?: string }>(`/douban/${data.id}/summary`).catch(() => null),
          apiFetch<DoubanComment[]>(`/douban/${data.id}/comments`).catch(() => []),
          apiFetch<DoubanReview[]>(`/douban/${data.id}/reviews`).catch(() => [])
        ]).then(([nextSummary, nextComments, nextReviews]) => {
          if (!alive) return
          setSummary(nextSummary)
          setComments(nextComments || [])
          setReviews(nextReviews || [])
        })
      })
      .catch(() => {
        if (alive) setDetails(null)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [searchTitles, year])
  if (loading) return <Empty>正在加载豆瓣资料…</Empty>
  if (!details?.id)
    return (
      <div className="text-center py-10">
        <p className="text-sm text-base-content/40 mb-3">未找到豆瓣条目</p>
        <a
          className="btn btn-sm btn-ghost"
          href={`https://www.douban.com/search?q=${encodeURIComponent(title)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          前往豆瓣搜索 ↗
        </a>
      </div>
    )
  const stars = Math.min(5, Math.max(0, Math.round(Number(details.rate || 0) / 2)))
  const doubanUrl = details.url || `https://www.douban.com/search?q=${encodeURIComponent(title)}`
  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-base-200/40 p-5">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="text-xl font-bold flex-1">{details.title || title}</h2>
          <span className="text-4xl font-black text-amber-500">{details.rate || '—'}</span>
          <span className="text-amber-400 tracking-widest">
            {'★'.repeat(stars)}
            {'☆'.repeat(5 - stars)}
          </span>
        </div>
        <p className="text-sm text-base-content/55 mt-2">
          {[
            details.release_year ? `${details.release_year} 年` : '',
            details.types?.join(' / '),
            details.episodes_count ? `${details.episodes_count} 集` : ''
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {summary?.intro || details.short_comment?.content ? (
          <div className="mt-4 border-l-4 border-amber-500/60 rounded-r-lg bg-base-100/60 p-4 text-sm">
            <RichText value={summary?.intro || details.short_comment?.content} />
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2 mt-5">
          <a
            className="btn btn-sm btn-primary"
            href={doubanUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            前往豆瓣查看 ↗
          </a>
          <a
            className="btn btn-sm btn-ghost"
            href={`/api/v1/douban/page/${details.id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            打开内嵌页面 ↗
          </a>
        </div>
      </div>
      {comments.length ? (
        <section>
          <SectionTitle>短评</SectionTitle>
          <div className="space-y-3">
            {comments.slice(0, 8).map((comment, index) => (
              <article key={`${comment.user}-${index}`} className="rounded-lg bg-base-200/40 p-3">
                <p className="text-xs text-base-content/50 mb-1">
                  {comment.user || '匿名用户'} {comment.time ? `· ${comment.time}` : ''}
                </p>
                <RichText value={comment.content} fallback="暂无内容。" />
              </article>
            ))}
          </div>
        </section>
      ) : null}
      {reviews.length ? (
        <section>
          <SectionTitle>长评</SectionTitle>
          <div className="space-y-3">
            {reviews.slice(0, 5).map((review, index) => (
              <article key={`${review.title}-${index}`} className="rounded-lg bg-base-200/40 p-4">
                <h3 className="font-medium">{review.title || '豆瓣长评'}</h3>
                <p className="text-xs text-base-content/50 my-1">
                  {review.user || '匿名用户'} {review.time ? `· ${review.time}` : ''}
                </p>
                <RichText value={review.content} fallback="暂无内容。" />
              </article>
            ))}
          </div>
        </section>
      ) : null}
      <EmbedFrame
        src={`/api/v1/douban/page/${details.id}`}
        title="豆瓣条目内嵌页面"
        fallbackHref={doubanUrl}
      />
    </div>
  )
}

function MusicPanel({ subject, musicRelations }: { subject: Subject; musicRelations: Subject[] }) {
  const title = displayName(subject)
  const [results, setResults] = useState<MusicResult[]>([])
  useEffect(() => {
    let alive = true
    void apiFetch<{ results?: MusicResult[] }>(`/music/search?q=${encodeURIComponent(title)}`)
      .then(data => {
        if (alive) setResults(data?.results || [])
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [title])
  const items: MusicResult[] = useMemo(() => {
    const relations = musicRelations.map(item => ({
      id: item.id,
      name: item.name,
      name_cn: item.name_cn,
      relation: String(item.relation || ''),
      cover: imageUrl(item.images)
    }))
    const seen = new Set(relations.map(item => `${item.name_cn || ''}|${item.name || ''}`))
    return [
      ...relations,
      ...results.filter(item => !seen.has(`${item.name_cn || ''}|${item.name || ''}`))
    ]
  }, [musicRelations, results])
  const platformLinks = (name: string) =>
    [
      ['网易云', itemUrl('netease', name)],
      ['QQ 音乐', itemUrl('qq', name)],
      ['B 站', itemUrl('bilibili', name)],
      ['Spotify', itemUrl('spotify', name)],
      ['YouTube', itemUrl('youtube', name)]
    ] as const
  if (!items.length)
    return (
      <div className="space-y-4">
        <Empty>暂无相关音乐</Empty>
        <div className="bm-music-search-links">
          {platformLinks(title).map(([label, href]) => (
            <a
              className="btn btn-sm btn-ghost"
              href={href}
              key={label}
              target="_blank"
              rel="noopener noreferrer"
            >
              {label}搜索 ↗
            </a>
          ))}
        </div>
      </div>
    )
  return (
    <div className="space-y-4">
      <div className="bm-music-grid">
        {items.slice(0, 18).map((item, index) => {
          const name = item.name_cn || item.name || '未命名音乐'
          const artists = Array.isArray(item.artists)
            ? item.artists.join(' / ')
            : item.artists || item.album || ''
          return (
            <article key={item.id || `${name}-${index}`} className="bm-music-card">
              <div className="bm-music-cover">
                <CoverImage src={item.cover} alt={name} />
              </div>
              <div className="bm-music-copy">
                <div className="bm-music-title-row">
                  <strong>{name}</strong>
                  {item.relation ? <span>{item.relation}</span> : null}
                </div>
                {artists ? <p>{artists}</p> : null}
                <div className="bm-music-links">
                  {platformLinks(name).map(([label, href]) => (
                    <a href={href} key={label} target="_blank" rel="noopener noreferrer">
                      {label}
                    </a>
                  ))}
                </div>
              </div>
            </article>
          )
        })}
      </div>
      <div className="bm-music-search-links">
        {platformLinks(title).map(([label, href]) => (
          <a
            className="btn btn-sm btn-ghost"
            href={href}
            key={label}
            target="_blank"
            rel="noopener noreferrer"
          >
            在{label}搜索更多 ↗
          </a>
        ))}
      </div>
    </div>
  )
}

function itemUrl(platform: string, query: string) {
  const encoded = encodeURIComponent(query)
  if (platform === 'netease') return `https://music.163.com/#/search/m/?s=${encoded}`
  if (platform === 'qq') return `https://y.qq.com/n/ryqq/search?w=${encoded}`
  if (platform === 'bilibili') return `https://search.bilibili.com/all?keyword=${encoded}`
  if (platform === 'spotify') return `https://open.spotify.com/search/${encoded}`
  return `https://www.youtube.com/results?search_query=${encoded}`
}

function StreamingPanel({ subject }: { subject: Subject }) {
  const title = displayName(subject)
  const [bilibili, setBilibili] = useState<BilibiliData | null>(null)
  useEffect(() => {
    let alive = true
    void apiFetch<BilibiliData>(`/bilibili/by-name?name=${encodeURIComponent(title)}`)
      .then(data => {
        if (alive) setBilibili(data || null)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [title])
  return (
    <div className="space-y-3">
      <a
        className="btn btn-primary w-full"
        href={
          bilibili?.url ||
          `https://search.bilibili.com/bangumi?keyword=${encodeURIComponent(title)}`
        }
        target="_blank"
        rel="noopener noreferrer"
      >
        {bilibili?.url ? `前往 B 站观看《${bilibili.title || title}》` : `在 B 站搜索《${title}》`}{' '}
        ↗
      </a>
      <a
        className="btn btn-outline w-full"
        href={`https://ani.girigirilove.com/search/-------------.html?wd=${encodeURIComponent(title)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        前往 girigirilove 搜索观看 ↗
      </a>
      <p className="text-xs text-base-content/35 text-center mt-4">
        点击跳转至第三方网站，本站不存储视频内容。
      </p>
    </div>
  )
}

function MoegirlPanel({ subject }: { subject: Subject }) {
  const names = useMemo(
    () => [...new Set([subject.name_cn, subject.name].filter(Boolean).map(String))],
    [subject.name_cn, subject.name]
  )
  const [loading, setLoading] = useState(true)
  const [pageName, setPageName] = useState('')
  useEffect(() => {
    let alive = true
    setLoading(true)
    setPageName('')
    const findPage = async () => {
      for (const name of names) {
        const data = await apiFetch<{ results?: Array<{ title?: string }> }>(
          `/moegirl/search?q=${encodeURIComponent(name)}`
        ).catch(() => null)
        const found = data?.results?.[0]?.title
        if (!found) continue
        if (alive) setPageName(found)
        return
      }
    }
    void findPage().finally(() => {
      if (alive) setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [names])
  if (loading) return <Empty>正在搜索萌娘百科…</Empty>
  const searchUrl = `https://zh.moegirl.org.cn/index.php?search=${encodeURIComponent(names[0] || '')}`
  if (!pageName)
    return (
      <div className="bm-reference-empty">
        <p>未找到萌娘百科条目</p>
        <a href={searchUrl} target="_blank" rel="noopener noreferrer">
          前往萌娘百科搜索 ↗
        </a>
      </div>
    )
  const moegirlUrl = `https://zh.moegirl.org.cn/${encodeURIComponent(pageName)}`
  return (
    <article className="bm-reference-card">
      <header>
        <h3>{pageName}</h3>
        <a href={moegirlUrl} target="_blank" rel="noopener noreferrer">
          原站词条 ↗
        </a>
      </header>
      <EmbedFrame
        src={`/api/v1/moegirl/page/${encodeURIComponent(pageName)}`}
        title={`${pageName} · 萌娘百科`}
        fallbackHref={moegirlUrl}
      />
    </article>
  )
}

function WikiPanel({ subject, infobox }: { subject: Subject; infobox: InfoboxItem[] }) {
  const names = useMemo(
    () => [...new Set([subject.name_cn, subject.name].filter(Boolean).map(String))],
    [subject.name_cn, subject.name]
  )
  const [loading, setLoading] = useState(true)
  const [article, setArticle] = useState<WikipediaResult | null>(null)
  const [isChina, setIsChina] = useState(false)
  const [geoReady, setGeoReady] = useState(false)
  useEffect(() => {
    let alive = true
    void apiFetch<{ isChina?: boolean }>(`/geo`)
      .then(data => {
        if (!alive) return
        setIsChina(data?.isChina === true)
        setGeoReady(true)
      })
      .catch(() => {
        if (alive) {
          setIsChina(true)
          setGeoReady(true)
        }
      })
    return () => {
      alive = false
    }
  }, [])
  useEffect(() => {
    if (!geoReady || isChina) return
    let alive = true
    setLoading(true)
    setArticle(null)
    const findArticle = async () => {
      for (const name of names) {
        const data = await apiFetch<{ results?: WikipediaResult[] }>(
          `/wikipedia/search?q=${encodeURIComponent(name)}`
        ).catch(() => null)
        const result = data?.results?.[0]
        if (!result?.title) continue
        if (alive) setArticle(result)
        return
      }
    }
    void findArticle().finally(() => {
      if (alive) setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [geoReady, isChina, names])
  const fallbackUrl =
    article?.url ||
    `https://zh.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(names[0] || '')}`
  const bangumiItems = infobox.slice(0, 14)
  return (
    <div className="space-y-5">
      <article className="bm-bangumi-wiki-card">
        <header>
          <div>
            <h3>Bangumi Wiki</h3>
            <p>来自 Bangumi 条目的资料</p>
          </div>
          <a
            href={`https://bangumi.tv/subject/${subject.id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            原条目 ↗
          </a>
        </header>
        {subject.summary ? <RichText value={subject.summary} /> : null}
        {bangumiItems.length ? (
          <dl>
            {bangumiItems.map((item, index) => (
              <div key={`${item.key}-${index}`}>
                <dt>{item.key || '资料'}</dt>
                <dd>{valueText(item.value)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="bm-reference-muted">暂无额外 Wiki 字段。</p>
        )}
      </article>
      <MoegirlPanel subject={subject} />
      {!geoReady ? (
        <div className="bm-reference-empty">
          <p>正在检测当前地区…</p>
        </div>
      ) : isChina ? (
        <div className="bm-reference-empty">
          <p>Wikipedia 在中国大陆地区不可用</p>
        </div>
      ) : loading ? (
        <Empty>正在搜索维基百科…</Empty>
      ) : article?.title ? (
        <article className="bm-reference-card">
          <header>
            <h3>{article.title}</h3>
            <a href={fallbackUrl} target="_blank" rel="noopener noreferrer">
              原站词条 ↗
            </a>
          </header>
          <EmbedFrame
            src={`/api/v1/wikipedia/page/${encodeURIComponent(article.title)}`}
            title={`${article.title} · Wikipedia`}
            fallbackHref={fallbackUrl}
          />
        </article>
      ) : (
        <div className="bm-reference-empty">
          <p>未找到维基百科条目</p>
          <a href={fallbackUrl} target="_blank" rel="noopener noreferrer">
            前往维基百科搜索 ↗
          </a>
        </div>
      )}
    </div>
  )
}

export function AnimeDetail({
  subject,
  staleData = false,
  infobox,
  initialTab = 'overview'
}: Props) {
  const searchParams = useSearchParams()
  const activeTab = searchParams ? detailTabFrom(searchParams.get('tab')) : initialTab
  const isOverview = activeTab === 'overview'
  const [collectionSubjectId, setCollectionSubjectId] = useState<number | null>(() =>
    isOverview ? subject.id : null
  )
  useEffect(() => {
    if (isOverview) setCollectionSubjectId(subject.id)
  }, [isOverview, subject.id])
  useEffect(() => {
    try {
      sessionStorage.removeItem(animeDetailRetryKey(subject.id))
    } catch {
      // Ignore disabled session storage; the detail page itself has loaded successfully.
    }
  }, [subject.id])
  // The displayed poster is only a few hundred pixels wide. Keep the larger
  // and smaller variants available if the preferred CDN derivative is missing.
  const posterCandidates = useMemo(
    () => imageUrls(subject.images, ['common', 'large', 'medium', 'grid']),
    [subject.images]
  )
  const [posterIndex, setPosterIndex] = useState(0)
  useEffect(() => setPosterIndex(0), [subject.id])
  const image = posterCandidates[posterIndex] || ''
  const title = displayName(subject)
  const typeLabel =
    subject.type === 2
      ? '动画'
      : subject.type === 1
        ? '书籍'
        : subject.type === 3
          ? '音乐'
          : subject.type === 4
            ? '游戏'
            : '条目'
  const detailPath = `/anime/${subject.id}`
  const infoboxItems = importantInfobox(infobox)
  const primaryMeta = [
    ['类型', typeLabel],
    ['首播', subject.air_date || subject.date || '未知'],
    ['集数', subject.eps || subject.eps_count || '未知'],
    ['排名', subject.rating?.rank ? `#${subject.rating.rank}` : '暂无']
  ]

  return (
    <div>
      <section
        className="bm-detail-hero -mx-4 md:-mx-8"
        data-layout={isOverview ? 'overview' : 'banner'}
      >
        <div className="bm-detail-hero-content max-w-5xl mx-auto px-4 md:px-8">
          <div className="bm-detail-poster">
            {image ? (
              <BangumiImage
                key={image}
                src={image}
                alt={title}
                onError={() => setPosterIndex(index => index + 1)}
                loading="eager"
                fetchPriority="high"
                decoding="async"
              />
            ) : (
              <span>{posterCandidates.length ? '封面暂时无法加载' : '暂无封面'}</span>
            )}
          </div>
          <div className="bm-detail-info-card">
            <h1 className="text-2xl sm:text-3xl font-bold mb-1 text-base-content break-words line-clamp-2">
              {title}
            </h1>
            {subject.name && subject.name_cn && subject.name_cn !== subject.name ? (
              <p className="text-sm text-base-content/50 mb-3">{subject.name}</p>
            ) : null}
            <div className="bm-detail-badges flex flex-wrap items-center gap-2">
              {subject.rating?.score ? (
                <span className="badge badge-lg gap-2 font-bold border-0 bg-amber-500/15 text-amber-400">
                  <StarRating score={subject.rating.score} size="text-base" />
                  <span>{Number(subject.rating.score).toFixed(1)}</span>
                  <span className="bm-detail-votes text-xs font-normal text-base-content/40">
                    ({subject.rating.total || 0}人)
                  </span>
                </span>
              ) : null}
              {subject.rating?.rank ? (
                <span className="badge badge-lg font-bold border-0 bg-primary/15 text-primary">
                  #{subject.rating.rank}
                </span>
              ) : null}
              <span className="badge badge-lg badge-ghost">{typeLabel}</span>
              {subject.eps ? (
                <span className="badge badge-lg badge-ghost">{subject.eps}话</span>
              ) : null}
            </div>
          </div>
          {isOverview || collectionSubjectId === subject.id ? (
            <div className="bm-detail-collection-wrap" hidden={!isOverview}>
              <CollectionEditor
                animeId={subject.id}
                subjectType={subject.type}
                totalEpisodes={subject.eps || subject.eps_count}
              />
            </div>
          ) : null}
        </div>
      </section>

      {/* 板块栏已经移到 Dock（返回 + 各板块），这里不再重复渲染 */}
      <div
        key={`${subject.id}:${activeTab}`}
        data-detail-tab={activeTab}
        className="bm-detail-tab-panel max-w-5xl mx-auto px-4 md:px-8 py-6"
      >
        {staleData ? (
          <p
            role="status"
            className="mb-5 rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-base-content/70"
          >
            上游数据暂时不可用，当前显示最近一次成功加载的内容，可能不是最新。
          </p>
        ) : null}
        {activeTab === 'overview' ? (
          <div className="space-y-6">
            <section>
              <SectionTitle>简介</SectionTitle>
              <RichText value={subject.summary} fallback="暂无简介。" />
              {subject.tags?.length ? (
                <div className="flex flex-wrap gap-2 mt-4">
                  {subject.tags.slice(0, 12).map(tag => (
                    <span className="badge badge-ghost" key={tag.name}>
                      {tag.name}
                    </span>
                  ))}
                </div>
              ) : null}
            </section>
            <div className="bm-detail-stats-grid">
              <RatingChart subject={subject} />
              <CollectionChart subject={subject} />
            </div>
            <section>
              <SectionTitle>条目信息</SectionTitle>
              <dl className="bm-detail-facts">
                {primaryMeta.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              {infoboxItems.length ? (
                <div className="bm-detail-production">
                  <h3>制作信息</h3>
                  <dl>
                    {infoboxItems.map((item, index) => (
                      <div key={`${item.key}-${index}`}>
                        <dt>{item.key || '资料'}</dt>
                        <dd>{valueText(item.value)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : null}
            </section>
            <section>
              <ExternalLinks subject={subject} />
            </section>
          </div>
        ) : activeTab === 'episodes' ? (
          <EpisodeList subjectId={subject.id} />
        ) : activeTab === 'characters' ? (
          <section>
            <SectionTitle>角色</SectionTitle>
            <DetailList<Credit> path={`${detailPath}/characters`} label="角色">
              {items => <Credits items={items} kind="character" />}
            </DetailList>
          </section>
        ) : activeTab === 'staff' ? (
          <section>
            <SectionTitle>制作人员</SectionTitle>
            <DetailList<Credit> path={`${detailPath}/persons`} label="制作人员">
              {items => <Credits items={items} kind="person" />}
            </DetailList>
          </section>
        ) : activeTab === 'relations' ? (
          <section>
            <SectionTitle>关联条目</SectionTitle>
            <DetailList<Subject> path={`${detailPath}/relations`} label="关联条目">
              {items => (
                <AnimeGrid subjects={items.filter(item => item.type !== 3)} empty="暂无关联条目" />
              )}
            </DetailList>
          </section>
        ) : activeTab === 'douban' ? (
          <OtherRatingsPanel subject={subject} />
        ) : activeTab === 'music' ? (
          <section>
            <SectionTitle>相关音乐</SectionTitle>
            <DetailList<Subject>
              path={`${detailPath}/relations`}
              label="关联音乐资料"
              showWhileLoading
            >
              {items => (
                <MusicPanel
                  subject={subject}
                  musicRelations={items.filter(item => item.type === 3)}
                />
              )}
            </DetailList>
          </section>
        ) : activeTab === 'streaming' ? (
          <section>
            <SectionTitle>在线观看</SectionTitle>
            <StreamingPanel subject={subject} />
          </section>
        ) : activeTab === 'wiki' ? (
          <section>
            <SectionTitle>Wiki</SectionTitle>
            <WikiPanel subject={subject} infobox={infobox} />
          </section>
        ) : activeTab === 'talkbox' ? (
          <section>
            <SectionTitle>吐槽箱</SectionTitle>
            <p className="text-sm text-base-content/60 mb-4">和同好聊聊这部作品。</p>
            <Link href={`/anime/${subject.id}/talkbox`} className="btn btn-primary">
              进入吐槽箱
            </Link>
          </section>
        ) : (
          <section>
            <SectionTitle>讨论版</SectionTitle>
            <p className="text-sm text-base-content/60 mb-4">浏览条目相关的长讨论。</p>
            <Link href={`/anime/${subject.id}/topics`} className="btn btn-primary">
              查看话题
            </Link>
          </section>
        )}
      </div>
    </div>
  )
}
