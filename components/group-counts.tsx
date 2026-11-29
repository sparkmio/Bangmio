'use client'

import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api'

type Counts = { member_count?: number | null; topic_count?: number | null }

export function GroupCounts({
  id,
  memberCount,
  topicCount,
  loadedTopics
}: {
  id: string
  memberCount: number | string
  topicCount: number | string
  loadedTopics: number
}) {
  const [result, setResult] = useState<{ id: string; counts: Counts }>()
  const needsMembers = memberCount === ''
  const needsTopics = topicCount === ''

  useEffect(() => {
    if (!needsMembers && !needsTopics) return
    const controller = new AbortController()
    const query = needsMembers && needsTopics ? '' : needsMembers ? '?kind=members' : '?kind=forum'
    void apiFetch<Counts>(`/groups/${encodeURIComponent(id)}/stats${query}`, {
      signal: controller.signal
    })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ id, counts: data || {} })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ id, counts: {} })
      })
    return () => controller.abort()
  }, [id, needsMembers, needsTopics])

  const counts = result?.id === id ? result.counts : undefined
  const members = needsMembers ? counts?.member_count?.toLocaleString() : memberCount
  const topics = needsTopics ? counts?.topic_count?.toLocaleString() : topicCount

  return (
    <>
      <span>
        <b>{members ?? (counts ? '暂无总数' : '加载中')}</b>
        <small>成员</small>
      </span>
      <span>
        <b>{topics ?? `已加载 ${loadedTopics} 条`}</b>
        <small>{topics == null ? '话题 · 当前列表' : '话题'}</small>
      </span>
    </>
  )
}
