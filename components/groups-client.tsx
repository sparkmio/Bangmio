'use client'

import { BangumiImage } from '@/components/bangumi-image'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './auth-provider'
import { apiFetch } from '@/lib/api'
import { uniqueById } from '@/lib/unique-by-id'

type Group = {
  id: number | string
  name?: string
  title?: string
  avatar?: string
  icon?: string
  description?: string
  summary?: string
  member_count?: number | string | null
  topic_count?: number | string | null
  members?: unknown
  topics?: unknown
}
type Topic = {
  id?: number | string
  topic_id?: number | string
  title?: string
  group_name?: string
  author?: string
  last_reply_time?: string
  reply_count?: number | string | null
  replies?: unknown
  group?: { name?: string }
}

function text(value: unknown, fallback = ''): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value))
    return value
      .map(item => text(item))
      .filter(Boolean)
      .join(' / ')
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return text(
      record.name ?? record.title ?? record.label ?? record.text ?? record.value,
      fallback
    )
  }
  return fallback
}
function groupTitle(group: Group) {
  return text(group.name ?? group.title, '未命名小组')
}
function count(value: unknown): number | null {
  if (Array.isArray(value)) return value.length
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^\s*\d[\d,]*\s*$/.test(value))
    return Number(value.replace(/,/g, ''))
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return count(record.count ?? record.total ?? record.length)
  }
  return null
}
function memberLabel(value: unknown) {
  const number = count(value)
  // 成员数缺失或为 0 时多半是上游没给数据，不要用假数字误导用户，调用方直接不渲染。
  return number !== null && number > 0 ? `${number.toLocaleString()} 成员` : null
}
function replyLabel(value: unknown) {
  const number = count(value)
  return number !== null ? `${number} 回复` : '回复数暂不可用'
}
function validTopicId(value: unknown): string | null {
  const id = String(value ?? '').trim()
  if (!/^[1-9]\d*$/.test(id)) return null
  const number = Number(id)
  return Number.isSafeInteger(number) ? id : null
}
function normalizeGroup(value: unknown): Group | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const id = item.id ?? item.group_id ?? item.slug
  if (typeof id !== 'string' && typeof id !== 'number') return null
  if (!String(id).trim()) return null
  return {
    ...item,
    id: String(id).trim(),
    name: text(item.name ?? item.title, '未命名小组'),
    avatar: text(item.avatar ?? item.icon),
    description: text(item.description ?? item.desc ?? item.summary)
  } as Group
}
function normalizeTopic(value: unknown): Topic | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const id = validTopicId(item.id ?? item.topic_id)
  if (!id) return null
  return {
    ...item,
    id,
    title: text(item.title ?? item.name, '未命名话题'),
    group_name: text(
      item.group_name ?? (item.group as Record<string, unknown> | undefined)?.name,
      '小组'
    ),
    author: text(item.author ?? (item.creator as Record<string, unknown> | undefined)?.nickname),
    last_reply_time: text(item.last_reply_time ?? item.updated_at),
    reply_count: count(item.reply_count ?? item.replies)
  } as Topic
}
function arrayFrom(value: unknown, key?: string) {
  const source = Array.isArray(value)
    ? value
    : key && value && typeof value === 'object'
      ? (value as Record<string, unknown>)[key]
      : []
  return Array.isArray(source) ? source : []
}

function groupList(value: unknown, key?: string) {
  const groups = arrayFrom(value, key).map(normalizeGroup).filter((group): group is Group => !!group)
  return uniqueById(groups, group => group.id)
}

function isRetryableReadError(error: unknown) {
  const status = (error as { status?: number } | null)?.status
  return status === undefined || status === 408 || status === 429 || status >= 500
}

async function fetchGroupData(path: string, signal: AbortSignal) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const payload = await apiFetch<unknown>(path, { signal })
      if (payload?.degraded !== true || attempt === 1) return payload
    } catch (error) {
      if (signal.aborted || attempt === 1 || !isRetryableReadError(error)) throw error
    }

    await new Promise(resolve => window.setTimeout(resolve, 150))
  }
  throw new Error('小组数据暂时不可用')
}

function GroupAvatar({ title, source }: { title: string; source: string }) {
  const image = source.startsWith('//') ? `https:${source}` : source
  const [failedImage, setFailedImage] = useState('')
  const [loadedImage, setLoadedImage] = useState('')
  const canLoadImage = /^https?:\/\//i.test(image) && failedImage !== image

  return (
    <div
      className="community-group-avatar relative h-11 w-11 shrink-0 overflow-hidden rounded-full bg-base-200"
      aria-hidden="true"
    >
      <span className="absolute inset-0 flex items-center justify-center text-base-content/60">
        {title.slice(0, 1)}
      </span>
      {canLoadImage ? (
        <BangumiImage
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setLoadedImage(image)}
          onError={() => setFailedImage(image)}
          className={`absolute inset-0 h-full w-full object-cover ${loadedImage === image ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : null}
    </div>
  )
}

function GroupCard({ group, followed = false }: { group: Group; followed?: boolean }) {
  const title = groupTitle(group)
  const image = text(group.avatar || group.icon)
  return (
    <Link
      href={`/group/${encodeURIComponent(String(group.id))}`}
      className={`group-card card bg-base-100 border ${followed ? 'border-primary/20 hover:border-primary/50' : 'border-base-300'} hover:shadow-hover transition-all`}
    >
      <div className="card-body p-4">
        <div className="flex items-center gap-3">
          <GroupAvatar title={title} source={image} />
          <div className="min-w-0">
            <p className="font-semibold truncate">{title}</p>
            {text(group.description || group.summary) ? (
              <p className="community-group-description">
                {text(group.description || group.summary)}
              </p>
            ) : null}
            {memberLabel(group.member_count ?? group.members) ? (
              <span className="community-group-meta">
                {memberLabel(group.member_count ?? group.members)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </Link>
  )
}
function TopicList({ topics }: { topics: Topic[] }) {
  return (
    <div className="community-topics">
      {topics.map(topic => {
        const id = validTopicId(topic.id ?? topic.topic_id)
        if (!id) return null
        return (
          <Link
            href={`/group/topic/${encodeURIComponent(id)}`}
            className="community-topic-row"
            key={id}
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium line-clamp-2">{text(topic.title, '未命名话题')}</p>
              <div className="mt-1 flex items-center gap-x-2 gap-y-1 flex-wrap text-xs text-base-content/50">
                <span>{text(topic.group_name || topic.group?.name, '小组')}</span>
                {text(topic.author) ? <span>{text(topic.author)}</span> : null}
                {text(topic.last_reply_time) ? <span>{text(topic.last_reply_time)}</span> : null}
              </div>
            </div>
            <span className="community-reply-count">
              {replyLabel(topic.reply_count ?? topic.replies)}
            </span>
          </Link>
        )
      })}
    </div>
  )
}

export function GroupsClient({
  initialGroups,
  initialTopics,
  groupsFailed = false,
  topicsFailed = false,
  groupsDegraded = false,
  topicsDegraded = false
}: {
  initialGroups: unknown
  initialTopics: unknown
  groupsFailed?: boolean
  topicsFailed?: boolean
  groupsDegraded?: boolean
  topicsDegraded?: boolean
}) {
  const { ready, user, request } = useAuth()
  const initialGroupList = useMemo(
    () => groupList(initialGroups),
    [initialGroups]
  )
  const initialTopicList = useMemo(
    () => arrayFrom(initialTopics).map(normalizeTopic).filter(Boolean) as Topic[],
    [initialTopics]
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Group[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [followedGroups, setFollowedGroups] = useState<Group[]>([])
  const [followedError, setFollowedError] = useState('')
  const searchGeneration = useRef(0)
  const searchController = useRef<AbortController | null>(null)
  const followedGeneration = useRef(0)
  const groupsGeneration = useRef(0)
  const topicsGeneration = useRef(0)
  const groupsController = useRef<AbortController | null>(null)
  const topicsController = useRef<AbortController | null>(null)
  const initialRecoveryStarted = useRef(false)
  const [followedLoading, setFollowedLoading] = useState(true)
  const [allGroups, setAllGroups] = useState<Group[]>(initialGroupList)
  const [allGroupsLoading, setAllGroupsLoading] = useState(false)
  const [allGroupsError, setAllGroupsError] = useState(
    groupsFailed
      ? '小组列表加载失败，请点击刷新重试'
      : groupsDegraded
        ? '暂时显示上次可用的小组数据，内容可能不是最新。'
        : ''
  )
  const [hotTopics, setHotTopics] = useState<Topic[]>(initialTopicList)
  const [topicsLoading, setTopicsLoading] = useState(false)
  const [topicsError, setTopicsError] = useState(
    topicsFailed
      ? '热门话题加载失败，请点击刷新重试'
      : topicsDegraded
        ? '暂时显示上次成功获取的话题，内容可能不是最新。'
        : ''
  )
  const currentUsername = text(user?.username)
  const isSearching = Boolean(searchQuery.trim())

  const loadFollowedGroups = useCallback(async () => {
    const generation = ++followedGeneration.current
    if (!ready) {
      setFollowedLoading(true)
      return
    }
    if (!currentUsername) {
      setFollowedGroups([])
      setFollowedLoading(false)
      return
    }
    setFollowedLoading(true)
    setFollowedError('')
    try {
      const payload = await request<unknown>(
        `/user/${encodeURIComponent(currentUsername)}/groups`,
        {},
        { authenticate: false }
      )
      // The list response is sufficient for cards; do not fetch every group again.
      const groups = groupList(payload?.data)
      if (generation === followedGeneration.current) setFollowedGroups(groups)
    } catch {
      if (generation === followedGeneration.current)
        setFollowedError('参加的小组读取失败，请重试。')
    } finally {
      if (generation === followedGeneration.current) setFollowedLoading(false)
    }
  }, [currentUsername, ready, request])

  const searchGroups = useCallback(async () => {
    const generation = ++searchGeneration.current
    searchController.current?.abort()
    const keyword = searchQuery.trim()
    if (!keyword) {
      setSearchResults([])
      setSearchError('')
      setSearchLoading(false)
      return
    }
    const controller = new AbortController()
    searchController.current = controller
    setSearchLoading(true)
    setSearchError('')
    try {
      const payload = await apiFetch<unknown>(
        '/groups/search?keyword=' + encodeURIComponent(keyword),
        { signal: controller.signal }
      )
      if (generation === searchGeneration.current)
        setSearchResults(
          groupList(payload?.data, 'results')
        )
    } catch (error) {
      if (generation !== searchGeneration.current || controller.signal.aborted) return
      setSearchResults([])
      setSearchError(error instanceof Error ? error.message : '搜索失败')
    } finally {
      if (generation === searchGeneration.current) setSearchLoading(false)
    }
  }, [searchQuery])
  const loadAllGroups = useCallback(async () => {
    groupsController.current?.abort()
    const controller = new AbortController()
    groupsController.current = controller
    const generation = ++groupsGeneration.current
    setAllGroupsLoading(true)
    setAllGroupsError('')
    try {
      const payload = await fetchGroupData('/groups', controller.signal)
      if (generation !== groupsGeneration.current) return
      const groups = groupList(payload?.data, 'groups')
      setAllGroups(groups)
      setAllGroupsError(
        payload?.degraded === true
          ? groups.length
            ? '暂时显示可用的小组数据，内容可能不是最新。'
            : '小组数据暂时不可用，请点击刷新重试。'
          : ''
      )
    } catch (error) {
      if (generation === groupsGeneration.current && !controller.signal.aborted)
        setAllGroupsError(error instanceof Error ? error.message : '小组列表加载失败')
    } finally {
      if (generation === groupsGeneration.current) setAllGroupsLoading(false)
    }
  }, [])
  const loadHotTopics = useCallback(async () => {
    topicsController.current?.abort()
    const controller = new AbortController()
    topicsController.current = controller
    const generation = ++topicsGeneration.current
    setTopicsLoading(true)
    setTopicsError('')
    try {
      const payload = await fetchGroupData('/groups/discover', controller.signal)
      if (generation !== topicsGeneration.current) return
      const topics = arrayFrom(payload?.data, 'topics')
        .map(normalizeTopic)
        .filter(Boolean) as Topic[]
      setHotTopics(topics)
      setTopicsError(
        payload?.degraded === true
          ? topics.length
            ? '暂时显示可用的话题，内容可能不是最新。'
            : '话题数据暂时不可用，请点击刷新重试。'
          : ''
      )
    } catch (error) {
      if (generation === topicsGeneration.current && !controller.signal.aborted)
        setTopicsError(error instanceof Error ? error.message : '热门话题加载失败')
    } finally {
      if (generation === topicsGeneration.current) setTopicsLoading(false)
    }
  }, [])
  useEffect(() => {
    if (!ready) return
    setFollowedGroups([])
    void loadFollowedGroups()
    return () => {
      followedGeneration.current += 1
    }
  }, [loadFollowedGroups, ready])
  useEffect(() => {
    searchGeneration.current += 1
    searchController.current?.abort()
    setSearchResults([])
    setSearchError('')
    setSearchLoading(Boolean(searchQuery.trim()))
    if (!searchQuery.trim()) return
    const timer = window.setTimeout(() => void searchGroups(), 300)
    return () => {
      window.clearTimeout(timer)
      searchGeneration.current += 1
      searchController.current?.abort()
    }
  }, [searchQuery, searchGroups])
  useEffect(() => {
    if (initialRecoveryStarted.current) return
    initialRecoveryStarted.current = true
    if (groupsFailed || groupsDegraded) void loadAllGroups()
    if (topicsFailed || topicsDegraded) void loadHotTopics()
  }, [groupsDegraded, groupsFailed, loadAllGroups, loadHotTopics, topicsDegraded, topicsFailed])
  useEffect(
    () => () => {
      groupsGeneration.current += 1
      topicsGeneration.current += 1
      groupsController.current?.abort()
      topicsController.current?.abort()
    },
    []
  )

  return (
    <div className="community-home">
      <div className="community-heading">
        <div>
          <div className="eyebrow">BANGMIO / COMMUNITY</div>
          <h1>小组与讨论</h1>
          <p className="text-sm text-base-content/50 mt-1">
            查看参加的小组，参与讨论，发现新的兴趣。
          </p>
        </div>
        <div className="community-search">
          <input
            value={searchQuery}
            onChange={event => {
              searchGeneration.current += 1
              searchController.current?.abort()
              setSearchQuery(event.target.value)
            }}
            onKeyDown={event => {
              if (event.key === 'Enter') void searchGroups()
            }}
            type="search"
            placeholder="搜索感兴趣的小组"
            aria-label="搜索小组"
            className="input input-bordered input-sm w-48"
          />
          <button
            className="btn btn-sm btn-primary"
            disabled={searchLoading}
            type="button"
            onClick={() => void searchGroups()}
          >
            {searchLoading ? '搜索中' : '搜索'}
          </button>
        </div>
      </div>
      {isSearching ? (
        <section aria-labelledby="group-search-heading">
          <div className="flex items-center justify-between mb-4">
            <h2 id="group-search-heading" className="text-lg font-bold">
              搜索结果
            </h2>
            <button
              className="btn btn-xs btn-ghost"
              type="button"
              onClick={() => setSearchQuery('')}
            >
              返回小组首页
            </button>
          </div>
          {searchLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="h-24 rounded-xl skeleton" />
              ))}
            </div>
          ) : searchResults.length ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {searchResults.map(group => (
                <GroupCard group={group} key={group.id} />
              ))}
            </div>
          ) : (
            <div className="panel empty-state">
              <h3>{searchError || '未找到匹配的小组'}</h3>
              <p>换个关键词再试试。</p>
            </div>
          )}
        </section>
      ) : (
        <div className="community-layout">
          <section className="community-followed">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-bold">我参加的小组</h2>
                {currentUsername ? (
                  <p className="text-xs text-base-content/50 mt-1">{currentUsername} 参加的小组</p>
                ) : null}
              </div>
              <button
                className="btn btn-xs btn-ghost"
                disabled={followedLoading}
                type="button"
                onClick={() => void loadFollowedGroups()}
              >
                刷新
              </button>
            </div>
            {followedError ? (
              <p role="alert" className="community-error">
                {followedError}
              </p>
            ) : null}
            {followedLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {Array.from({ length: 3 }, (_, index) => (
                  <div key={index} className="h-24 rounded-xl skeleton" />
                ))}
              </div>
            ) : followedError && !followedGroups.length ? (
              <div className="panel empty-state">
                <h3>暂时无法读取参加的小组</h3>
                <p>这不代表你没有关注的小组，请点击上方刷新重试。</p>
              </div>
            ) : followedGroups.length ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {followedGroups.map(group => (
                  <GroupCard followed group={group} key={group.id} />
                ))}
              </div>
            ) : (
              <div className="panel empty-state compact-empty">
                <h3>{currentUsername ? '还没有参加小组' : '登录后查看参加的小组'}</h3>
                <p>
                  {currentUsername
                    ? '去下方发现感兴趣的小组。'
                    : '登录并绑定 Bangumi，查看你参加的小组。'}
                </p>
                {!currentUsername ? (
                  <Link className="button primary" href="/login?redirect=/groups">
                    登录后查看
                  </Link>
                ) : null}
              </div>
            )}
          </section>
          <section className="community-discussions">
            <div className="flex items-end justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-bold">正在讨论</h2>
                <p className="text-xs text-base-content/50 mt-1">来自 Bangumi 小组发现页。</p>
              </div>
              <button
                className="btn btn-xs btn-ghost"
                disabled={topicsLoading}
                type="button"
                onClick={() => void loadHotTopics()}
              >
                刷新
              </button>
            </div>
            {topicsError && hotTopics.length ? <p role="alert">{topicsError}</p> : null}
            <div className="card bg-base-100 border border-base-300 overflow-hidden">
              {topicsLoading ? (
                <div className="p-4 space-y-3">
                  {Array.from({ length: 6 }, (_, index) => (
                    <div key={index} className="h-12 skeleton rounded-lg" />
                  ))}
                </div>
              ) : hotTopics.length ? (
                <TopicList topics={hotTopics} />
              ) : (
                <div className="p-8 text-center text-sm text-base-content/50">
                  {topicsError || '暂无热门帖子。'}
                </div>
              )}
            </div>
          </section>
          <section className="community-directory">
            <div className="flex items-end justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-bold">发现小组</h2>
                <p className="text-xs text-base-content/50 mt-1">继续探索其他小组。</p>
              </div>
              <button
                className="btn btn-xs btn-ghost"
                disabled={allGroupsLoading}
                type="button"
                onClick={() => void loadAllGroups()}
              >
                刷新
              </button>
            </div>
            {allGroupsError && allGroups.length ? <p role="alert">{allGroupsError}</p> : null}
            {allGroupsLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {Array.from({ length: 8 }, (_, index) => (
                  <div key={index} className="h-24 rounded-xl skeleton" />
                ))}
              </div>
            ) : allGroups.length ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {allGroups.map(group => (
                  <GroupCard group={group} key={group.id} />
                ))}
              </div>
            ) : (
              <div className="panel empty-state">
                <h3>{allGroupsError || '暂无小组数据'}</h3>
                <p>可以点击刷新重新获取。</p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
