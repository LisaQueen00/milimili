import { messageWidth } from '../../lib/a2ui/layout'
import { MessageContent } from './MessageContent'
import { lazy, Suspense, useState } from 'react'
import { formatMessageTime } from './messageTime'
import {
  Check,
  CheckCheck,
  Copy,
  Clock,
  CircleAlert,
  CircleX,
} from 'lucide-react'
import { Avatar } from '../../components/Avatar'
import type { MessageView } from './messageView'

const StructuredMessage = lazy(() => import('./StructuredMessage'))

export function MessageBubble({
  message,
  senderName,
  group,
  connected,
  retry,
  children,
  highlightQuery = '',
  selected = false,
}: {
  message: MessageView
  senderName: string
  group: boolean
  connected: boolean
  children?: React.ReactNode
  retry: () => void
  highlightQuery?: string
  selected?: boolean
}) {
  const { mine, status, deliveredTo } = message
  const [copyStatus, setCopyStatus] = useState('')

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopyStatus('已复制')
    } catch {
      setCopyStatus('复制失败，请手动复制')
    }

    setTimeout(() => setCopyStatus(''), 1800)
  }

  const time = formatMessageTime(message.createdAt)

  return (
    <div
      data-message-key={message.key}
      className={`group relative mb-4 flex shrink-0 items-start gap-2 desktop:gap-3 ${
        mine ? 'flex-row-reverse' : ''
      }`}
    >
      {!mine && group && (
        <Avatar userId={message.senderId} size={36} />
      )}

      <div
        className={`min-w-0 ${messageWidth(message.record?.ui)} rounded-lg py-2.5 text-[length:var(--message-size,15px)] leading-relaxed wrap-anywhere shadow-xs ${
          selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-background' : ''
        } ${
          mine
            ? 'rounded-tr-sm bg-outgoing text-on-outgoing'
            : 'rounded-tl-sm bg-incoming text-on-incoming'
        }`}
      >
        {!mine && group && (
          <strong className="mb-1 block text-[13px] font-semibold text-accent">
            {senderName}
          </strong>
        )}

        {message.record && message.record.type !== 'text' ? (
          <Suspense fallback={message.content}>
            <StructuredMessage message={message.record} />
          </Suspense>
        ) : <span className="whitespace-pre-wrap">
          <MessageContent
            text={message.content}
            query={highlightQuery}
          />
        </span>}

        {children}
        <span className="float-right mt-1.5 ml-3 inline-flex items-center gap-1 text-xs text-muted tabular-nums">
          <time>{time}</time>

          {mine && (
            <>
              {status === 'sending' && (
                <Clock size={15} aria-label="发送中" />
              )}

              {status === 'accepted' &&
                (deliveredTo.length > 0 ? (
                  <CheckCheck
                    size={16}
                    className="text-accent"
                    aria-label="已送达至少一位接收者"
                  />
                ) : (
                  <Check size={16} aria-label="已接受" />
                ))}

              {status === 'unknown' && (
                <button
                  title="发送结果未知，点击重试"
                  aria-label="重试发送"
                  disabled={!connected}
                  onClick={retry}
                  className="text-error disabled:opacity-50"
                >
                  <CircleAlert size={16} />
                </button>
              )}

              {status === 'failed' && (
                <CircleX
                  size={16}
                  className="text-error"
                  aria-label="发送失败"
                />
              )}
            </>
          )}
        </span>
      </div>

      <button
        type="button"
        title="复制消息"
        aria-label="复制消息"
        onClick={() => void copyMessage()}
        className="grid size-8 shrink-0 self-center place-items-center rounded-full text-muted hover:bg-hover focus-visible:opacity-100 desktop:opacity-0 desktop:group-hover:opacity-100"
      >
        <Copy size={16} />
      </button>

      {copyStatus && (
        <span
          role="status"
          className="absolute -top-7 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-surface px-3 py-1 text-xs text-muted shadow-sm"
        >
          {copyStatus}
        </span>
      )}
    </div>
  )
}
