import { MediaContext } from '../../lib/a2ui/media'
import {useFiles} from './useFiles'
import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronUp,
  ChevronDown,
  X,
  PanelRight,
  SendHorizontal,
  Paperclip,
  Smile,
  Search,
} from 'lucide-react'
import { Header, IconButton, Input } from '../../components/ui'
import { Avatar } from '../../components/Avatar'
import { MessageBubble } from './MessageBubble'
import { messageDateKey, formatMessageDate } from './messageTime'
import type { ConversationView } from '../../types/conversation'
import type { MessageView } from './messageView'

export type Draft = {
  text: string
}

type Props = {
  account: string
  chat: ConversationView
  back: () => void
  details: () => void
  draft: Draft
  edit: (value: Draft) => void
  messages: MessageView[]
  connected: boolean
  send: (content: string) => Promise<boolean>
  retry: (clientMessageId: string) => void
  jump?: { messageKey: string; query: string } | null
}

export function Thread({
  chat,
  back,
  details,
  draft,
  edit,
  messages: existing,
  account,
  connected,
  send,
  retry,
  jump,
}: Props) {
  const files=useFiles(account,chat.id)
  const messages:MessageView[]=[...existing,...files.pending.filter(t=>!existing.some(m=>m.key===t.id)).map(t=>({
    key:t.id,clientMessageId:t.id,senderId:account,mine:true,content:t.caption??'',createdAt:t.created!,
    status:'sending' as const,deliveredTo:[]
  }))]
  const [submitting, setSubmitting] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const submittingRef = useRef(false)
  const [search, setSearch] = useState<string | null>(
    jump?.query ?? null,
  )

  const [position, setPosition] = useState(() => {
    if (!jump) return 0

    const initialMatches = messages.filter((message) =>
      message.content.toLowerCase().includes(jump.query.toLowerCase()),
    )

    return Math.max(
      0,
      initialMatches.findIndex(
        (message) => message.key === jump.messageKey,
      ),
    )
  })

  const keyword = search?.trim() ?? ''

  const matches = keyword
    ? messages.filter((message) =>
        message.content.toLowerCase().includes(keyword.toLowerCase()),
      )
    : []

  const activePosition = matches.length
    ? position % matches.length
    : 0

  const target = matches[activePosition]?.key

  function step(delta: number) {
    if (!matches.length) return

    setPosition(
      (activePosition + delta + matches.length) % matches.length,
    )
  }

  const group = chat.type === 'group'
  const hasMessages = messages.length > 0
  const stream = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = stream.current
    if (!el || !hasMessages || search !== null) return

    let lastTop = 0
    function scrollToBottom() {
      if (!el) return
      el.scrollTop = el.scrollHeight
      lastTop = el.scrollTop
    }

    scrollToBottom()

    let pinned = true
    function trackScroll() {
      if (!el) return
      // A queued scroll event can arrive after asynchronous content has grown.
      // Only upward movement leaves follow mode, not an increased bottom gap.
      const top = el.scrollTop
      const atBottom = el.scrollHeight - top - el.clientHeight <= 1
      // A shrinking card can clamp the reader to a temporary bottom.
      if (top > lastTop && atBottom) pinned = true
      else if (top < lastTop && !atBottom) pinned = false
      lastTop = top
    }
    el.addEventListener('scroll', trackScroll)
    // Appends resize the same list. Keep the reader’s follow state across them.
    const observer = new ResizeObserver(() => {
      if (pinned && el.scrollHeight - el.clientHeight > el.scrollTop + 1) scrollToBottom()
    })
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => {
      el.removeEventListener('scroll', trackScroll)
      observer.disconnect()
    }
  }, [chat.id, hasMessages, search])

  useLayoutEffect(() => {
    if (!target) return

    const element = stream.current?.querySelector(
      `[data-message-key="${CSS.escape(target)}"]`,
    )

    element?.scrollIntoView({ block: 'center' })
  }, [target, keyword, messages.length])

  useLayoutEffect(() => {
    const el = input.current
    if (!el) return

    el.style.height = 'auto'
    el.style.height = Math.max(24, el.scrollHeight) + 'px'
  }, [draft.text])

  async function submit() {
    if (submittingRef.current || !!files.busy || (!draft.text.trim() && !files.has)) {
      return
    }

    submittingRef.current = true
    setSubmitting(true)

    try {
      if (await (files.has?files.send(draft.text):send(draft.text))) {
        edit({ text: '' })
        setEmojiOpen(false)
      }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
      input.current?.focus()
    }
  }

  return (
    <>
      <Header>
        <IconButton
          className="desktop:hidden"
          title="返回"
          onClick={back}
        >
          <ArrowLeft />
        </IconButton>

        <button
          className="mr-auto flex min-w-0 items-center gap-3 rounded-lg text-left hover:bg-hover active:bg-active"
          onClick={details}
        >
          <Avatar userId={chat.avatarId} />

          <span className="min-w-0">
            <b className="block truncate font-semibold">
              {chat.displayName}
            </b>
            <small className="block text-xs font-normal text-muted">
              {group ? `${chat.members.length} 位成员` : '私聊'}
            </small>
          </span>
        </button>

        <IconButton
          title="搜索聊天记录"
          aria-expanded={search !== null}
          onClick={() => {
            setPosition(0)
            setSearch(search === null ? '' : null)
          }}
        >
          <Search />
        </IconButton>

        <IconButton title="会话详情" onClick={details}>
          <PanelRight />
        </IconButton>
      </Header>

      {search !== null && (
        <div className="bg-surface px-4 pb-3">
          <Input
            search
            autoFocus
            placeholder="搜索聊天记录"
            value={search}
            onChange={(e) => {
              setPosition(0)
              setSearch(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return

              if (e.key === 'Enter') {
                step(e.shiftKey ? -1 : 1)
              }

              if (e.key === 'Escape') {
                setSearch(null)
              }
            }}
          >
            {keyword && (
              <span role="status" className="shrink-0 text-sm tabular-nums">
                {matches.length ? activePosition + 1 : 0}/{matches.length}
              </span>
            )}

            <IconButton
              title="上一条"
              size="small"
              disabled={matches.length < 2}
              onClick={() => step(-1)}
            >
              <ChevronUp />
            </IconButton>

            <IconButton
              title="下一条"
              size="small"
              disabled={matches.length < 2}
              onClick={() => step(1)}
            >
              <ChevronDown />
            </IconButton>

            <IconButton
              title="关闭搜索"
              size="small"
              onClick={() => setSearch(null)}
            >
              <X />
            </IconButton>
          </Input>
        </div>
      )}

      <div
        ref={stream}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-3 desktop:px-[clamp(24px,2.4vw,52px)]"
      >
        {!messages.length ? (
          <p className="m-auto rounded-full bg-surface-variant px-4 py-2 text-sm text-muted">
            暂无消息
          </p>
        ) : (
          <div className="mt-auto shrink-0">
            {messages.map((message, index) => (
              <Fragment key={message.key}>
                {(index === 0 ||
                  messageDateKey(messages[index - 1].createdAt) !==
                  messageDateKey(message.createdAt)) && (
                  <div className="mx-auto mb-4 w-fit rounded-full bg-surface-variant px-4 py-1 text-xs text-muted">
                    {formatMessageDate(message.createdAt)}
                  </div>
                )}
              <MediaContext.Provider value={(kind,id)=>files.component(message,kind,id)}>
              <MessageBubble
                message={message}
                highlightQuery={keyword}
                selected={target === message.key}
                group={group}
                connected={connected}
                senderName={
                  chat.members.find(
                    (member) => member.user_id === message.senderId,
                  )?.display_name ?? '未知成员'
                }
                retry={() => retry(message.clientMessageId)}
              >{files.cards(message)}</MessageBubble>
              </MediaContext.Provider>
              </Fragment>
            ))}
          </div>
        )}
      </div>

      <footer className="relative mx-2 mb-[max(8px,env(safe-area-inset-bottom))] shrink-0 rounded-xl border border-border bg-surface p-1.5 shadow-xs focus-within:border-outline focus-within:ring-1 focus-within:ring-outline desktop:mx-[clamp(24px,2.4vw,52px)] desktop:mb-6 desktop:p-2.5">
        {files.tray}
        {emojiOpen && (
          <div className="absolute right-0 bottom-full z-20 mb-2 grid grid-cols-6 gap-1 rounded-xl border border-border bg-surface p-2 shadow-lg">
            {[
              '😀', '😂', '🥰', '🤗', '😊', '😋',
              '😭', '😳', '😴', '🤔', '😎', '🥺',
              '👍', '🙏', '👏', '❤️', '💕', '✨',
              '🌷', '🎉', '🍓', '🐱', '🐾', '🌙',
            ].map((emoji) => (
              <button
                key={emoji}
                type="button"
                disabled={submitting}
                className="size-10 rounded-lg text-xl hover:bg-hover active:bg-active"
                onClick={() => {
                  if (draft.text.length + emoji.length <= 4096) {
                    edit({ text: draft.text + emoji })
                  }
                  setEmojiOpen(false)
                  input.current?.focus()
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1 desktop:gap-3">
          <IconButton title="添加附件" disabled={!files.enabled || submitting} onClick={files.pick}>
            <Paperclip />
          </IconButton>

          <textarea
            ref={input}
            onPaste={files.paste}
            aria-label="输入消息"
            className="max-h-36 min-w-0 flex-1 resize-none overflow-y-auto rounded-md outline-none text-base desktop:text-[15px]"
            rows={1}
            placeholder={connected ? '输入消息…' : '离线，恢复连接后发送'}
            value={draft.text}
            maxLength={4096}
            readOnly={submitting}
            onChange={(e) => edit({ text: e.target.value })}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                matchMedia('(min-width: 768px)').matches
              ) {
                e.preventDefault()
                submit()
              }
            }}
          />

          <IconButton
            title="表情"
            disabled={submitting}
            aria-expanded={emojiOpen}
            onClick={() => setEmojiOpen((value) => !value)}
          >
            <Smile />
          </IconButton>

          <IconButton
            title="发送"
            variant="primary"
            disabled={submitting || !!files.busy || (!draft.text.trim() && !files.has)}
            onClick={submit}
          >
            <SendHorizontal />
          </IconButton>
        </div>
      </footer>
    </>
  )
}
