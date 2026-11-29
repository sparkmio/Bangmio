import Link from 'next/link'
import type { Metadata } from 'next'
import { cache } from 'react'
import { requiredPageData } from '@/lib/page-data'
import { SectionHeading } from '@/components/ui'
import { DiscussionComposer } from '@/components/discussion-composer'
import { communityProfile } from '@/lib/community'
import { GroupCounts } from '@/components/group-counts'
import { RichText } from '@/components/rich-text'

function validGroupId(id: string) {
  return Boolean(id && id.length <= 80 && !/[\\/?#]/.test(id))
}

const getGroup = cache((id: string) => requiredPageData<any>(`/groups/${encodeURIComponent(id)}`))

export async function generateMetadata({
  params
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  if (!validGroupId(id)) return { title: '小组' }
  const group = await getGroup(id).catch(() => null)
  return { title: group ? groupTitle(group) : '小组' }
}

function safeText(value: unknown, fallback = ''): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value))
    return value
      .map(item => safeText(item))
      .filter(Boolean)
      .join(' / ')
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    return safeText(item.name ?? item.title ?? item.nickname ?? item.content ?? item.body, fallback)
  }
  return fallback
}

function groupTitle(group: any) {
  return safeText(group.name ?? group.title, '未命名小组')
}

function topicHref(topic: any) {
  const id = String(topic.id || topic.topic_id || '').trim()
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
    ? `/group/topic/${encodeURIComponent(id)}`
    : null
}

function countValue(value: unknown, fallback: number | string = '—') {
  if (typeof value === 'number' && Number.isFinite(value)) return value.toLocaleString()
  if (typeof value === 'string' && /^\s*\d[\d,]*\s*$/.test(value))
    return Number(value.replace(/,/g, '')).toLocaleString()
  if (Array.isArray(value)) return value.length
  if (value && typeof value === 'object') {
    const candidate = (value as any).count ?? (value as any).total ?? (value as any).length
    if (typeof candidate === 'number' && Number.isFinite(candidate))
      return candidate.toLocaleString()
    if (typeof candidate === 'string' && /^\s*\d[\d,]*\s*$/.test(candidate))
      return Number(candidate.replace(/,/g, '')).toLocaleString()
  }
  return fallback
}
export default async function GroupDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!validGroupId(id))
    return (
      <div className="panel empty-state">
        <h3>小组地址不合法</h3>
        <p>请返回小组列表重新选择。</p>
      </div>
    )
  const group = await getGroup(id)

  const topics = Array.isArray(group.topics)
    ? group.topics
    : Array.isArray(group.topic_list)
      ? group.topic_list
      : []
  const title = groupTitle(group)
  const description = safeText(
    group.desc ?? group.description ?? group.summary,
    '这是一个等待大家一起补充内容的兴趣小组。'
  )

  return (
    <div className="group-detail-page">
      <header className="panel group-detail-hero">
        <div className="group-detail-mark" aria-hidden="true">
          {typeof (group.avatar ?? group.icon) === 'string' &&
          /^https?:\/\//i.test(group.avatar ?? group.icon) ? (
            <img src={group.avatar ?? group.icon} alt="" />
          ) : (
            title.slice(0, 1)
          )}
        </div>
        <div className="group-detail-copy">
          <div className="eyebrow">Community group</div>
          <h1>{title}</h1>
          <RichText value={description} />
        </div>
        <div className="group-detail-stats" aria-label="小组数据">
          <GroupCounts
            id={id}
            memberCount={countValue(group.member_count ?? group.members, '')}
            topicCount={countValue(group.topic_count ?? group.topics_count, '')}
            loadedTopics={topics.length}
          />
          <span>
            <b>{typeof group.created_at === 'string' ? group.created_at.slice(0, 10) : '公开'}</b>
            <small>{typeof group.created_at === 'string' ? '创建于' : '访问权限'}</small>
          </span>
        </div>
      </header>

      <section className="group-topic-section">
        <SectionHeading
          eyebrow="Discussions"
          title="小组话题"
          description="浏览正在进行的讨论，和同好一起接着聊。"
          href="/groups"
          action="返回小组"
        />
        {topics.length ? (
          <div className="topic-list panel">
            {topics.map((topic: any) => {
              const href = topicHref(topic)
              if (!href) return null
              const id = String(topic.id || topic.topic_id)
              return (
                <Link className="topic-row" href={href} key={id}>
                  {(() => {
                    const profile = communityProfile(topic)
                    return (
                      <span className="topic-avatar">
                        {profile.avatar ? (
                          <img src={profile.avatar} alt="" loading="lazy" />
                        ) : (
                          profile.name.slice(0, 1)
                        )}
                      </span>
                    )
                  })()}
                  {(() => {
                    const profile = communityProfile(topic)
                    return (
                      <span className="topic-row-copy">
                        <strong>{safeText(topic.title ?? topic.name, '未命名话题')}</strong>
                        <small>
                          {profile.name} · {countValue(topic.replies ?? topic.reply_count)} 回复
                        </small>
                      </span>
                    )
                  })()}
                  <span className="topic-row-arrow" aria-hidden="true">
                    →
                  </span>
                </Link>
              )
            })}
          </div>
        ) : (
          <div className="panel empty-state">
            <div className="empty-icon">✦</div>
            <h3>暂无话题</h3>
            <p>来发起小组的第一个讨论吧。</p>
          </div>
        )}
        <DiscussionComposer groupId={id} mode="group-topic" />
      </section>
    </div>
  )
}
