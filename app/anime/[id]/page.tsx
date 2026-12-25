import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { AnimeDetail } from '@/components/anime-detail'
import { displayName, imageUrl } from '@/lib/api'
import { apiFetchServer } from '@/lib/api-server'
import { detailTabFrom } from '@/lib/detail-tabs'
import type { Subject } from '@/lib/types'

const loadDetail = cache((id: string) => apiFetchServer<Subject>(`/anime/${id}`))

function displayValue(value: unknown) {
  if (Array.isArray(value))
    return value.map(item => (typeof item === 'string' ? item : JSON.stringify(item))).join(' / ')
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return value ? JSON.stringify(value) : ''
}

export async function generateMetadata({
  params
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) notFound()
  const response = await loadDetail(id).catch(() => null)
  const subjectTitle = response?.data ? displayName(response.data) : `番剧 ${id}`
  const description =
    response?.data?.summary?.replace(/\s+/g, ' ').trim().slice(0, 180) ||
    '查看番组资料、评分、收藏和讨论。'
  const cover = imageUrl(response?.data?.images)
  return {
    title: { absolute: `${subjectTitle} · Bangmio` },
    description,
    openGraph: {
      type: 'website',
      siteName: 'Bangmio',
      locale: 'zh_CN',
      title: subjectTitle,
      description,
      url: `/anime/${id}`,
      images: [{ url: cover || '/icons/icon-512.png', alt: subjectTitle }]
    }
  }
}

export default async function AnimeDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ tab?: string | string[] }>
}) {
  const { id } = await params
  const { tab } = (await searchParams) ?? {}
  const initialTab = detailTabFrom(Array.isArray(tab) ? tab[0] : tab)
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) notFound()
  const detail = await loadDetail(id).catch((error: Error & { status?: number }) => {
    if (error.status === 404) notFound()
    throw error
  })
  if (!detail.data) throw new Error('条目资料返回异常，请重试')

  const subject = detail.data
  const staleData = detail.stale === true || detail.degraded === true
  const infobox = Array.isArray(subject.infobox)
    ? subject.infobox.filter(item => item?.key && displayValue(item.value))
    : []

  return (
    <div data-ai-public data-bangmio-cache="public" data-bangmio-degraded={staleData}>
      <AnimeDetail
        subject={subject}
        staleData={staleData}
        infobox={infobox}
        initialTab={initialTab}
      />
    </div>
  )
}
