'use client'

import { useCallback } from 'react'

type ReplyActionProps = {
  author: string
  floor?: string | number
  primary?: boolean
}

export function ReplyAction({ author, floor, primary }: ReplyActionProps) {
  const handleClick = useCallback(() => {
    window.dispatchEvent(new CustomEvent('bangmio:reply-target', { detail: { author, floor } }))
    document
      .getElementById('reply-composer')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [author, floor])

  return (
    <button
      className={primary ? 'button primary' : 'reply-action'}
      type="button"
      onClick={handleClick}
      aria-label={primary ? undefined : `回复 ${author}`}
    >
      {primary ? '回复这条话题' : '回复'}
    </button>
  )
}
