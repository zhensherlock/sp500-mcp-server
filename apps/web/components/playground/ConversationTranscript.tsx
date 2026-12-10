'use client'

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { ArrowDown } from 'lucide-react'
import { Bubble, BubbleContent } from '@workspace/ui/components/bubble'
import { Button } from '@workspace/ui/components/button'
import { Message, MessageContent } from '@workspace/ui/components/message'
import { useMessageScroller } from '@workspace/ui/components/message-scroller'

export function UserMessage({ children }: { children: ReactNode }) {
  return (
    <Message align="end">
      <MessageContent>
        <Bubble variant="muted" align="end">
          <BubbleContent asChild>
            <article className="whitespace-pre-wrap">{children}</article>
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  )
}

export function FollowLatestMessage({ messageId }: { messageId?: string }) {
  const { scrollToEnd } = useMessageScroller()
  const previousMessageId = useRef(messageId)

  useLayoutEffect(() => {
    if (previousMessageId.current === messageId) {
      return
    }
    previousMessageId.current = messageId
    // Start following new input without the spacer used by scrollAnchor.
    if (messageId) {
      scrollToEnd({ behavior: 'auto' })
    }
  }, [messageId, scrollToEnd])

  return null
}

// The scroller's built-in button can stay hidden in follow mode while autoScroll is disabled.
export function ResumeAutoScroll({
  viewport,
  content,
  onResume,
}: {
  viewport: RefObject<HTMLDivElement | null>
  content: RefObject<HTMLDivElement | null>
  onResume: () => void
}) {
  const { scrollToEnd } = useMessageScroller()
  const [hasMore, setHasMore] = useState(false)
  useLayoutEffect(() => {
    const area = viewport.current
    if (!area || !content.current) {
      return
    }
    const measure = () => setHasMore(area.scrollHeight - area.clientHeight - area.scrollTop > 8)
    const observer = new ResizeObserver(measure)
    observer.observe(area)
    observer.observe(content.current)
    area.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
      observer.disconnect()
      area.removeEventListener('scroll', measure)
    }
  }, [viewport, content])

  return hasMore ? (
    <Button
      type="button"
      aria-label="Scroll to bottom"
      variant="outline"
      size="icon"
      className="absolute inset-s-1/2 bottom-4 -translate-x-1/2 rounded-full shadow-sm"
      onClick={() => {
        // scrollToEnd also sets the follow mode from the provider's current autoScroll prop.
        flushSync(onResume)
        scrollToEnd({ behavior: 'smooth' })
      }}
    >
      <ArrowDown />
    </Button>
  ) : null
}
