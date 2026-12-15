import { Highlight } from '../../features/messaging/SearchResults'
import { ChevronUp, ChevronDown } from 'lucide-react'
import { Header, IconButton, Input } from '../../components/ui'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  CheckCheck,
  Copy,
  PanelRight,
  Reply,
  Search,
  SendHorizontal,
  Smile,
  X,
  Paperclip,
} from 'lucide-react'
import { people, type Chat, type Message } from '../mock/data'
import { Avatar } from './Avatar'
import { Lake } from './Lake'

const quoteStyle =
  'truncate rounded-md border-l-[3px] border-accent bg-surface px-3 py-1.5 text-[13px] text-accent mb-1'
export type Draft = { text: string; reply?: Message; attachment?: File }
type Props = {
  chat: Chat
  back: () => void
  details: () => void
  send: (message: Message) => void
  jump: { index: number; query: string } | null
  draft: Draft
  edit: (value: Draft | undefined) => void
}
export function Thread({
  chat,
  back,
  details,
  send,
  draft,
  edit,
  jump,
}: Props) {
  const { text, reply, attachment } = draft
  const quote = reply
    ? people[reply.from] + '｜' + (reply.text || '[图片]')
    : undefined
  const [flash, setFlash] = useState(jump)
  const [position, setPosition] = useState(0)
  const [search, setSearch] = useState<string | null>(null)
  const keyword = search?.trim() || ''
  const matches = keyword
    ? chat.messages.flatMap((m, i) => (m.text.includes(keyword) ? [i] : []))
    : []
  const target = search === null ? flash?.index : matches[position]
  function step(delta: number) {
    if (matches.length)
      setPosition((position + delta + matches.length) % matches.length)
  }
  const [emoji, setEmoji] = useState(false)
  const [status, setStatus] = useState('')
  const [menu, setMenu] = useState(-1)
  const input = useRef<HTMLTextAreaElement>(null)
  const stream = useRef<HTMLDivElement>(null)
  const viewer = useRef<HTMLDialogElement>(null)
  const [photo, setPhoto] = useState('')
  const group = chat.members.length > 2
  useLayoutEffect(() => {
    const el = stream.current!
    // A mobile thread can mount while the list still hides it.
    if (el.clientHeight) {
      el.scrollTop = el.scrollHeight
      return
    }
    const observer = new ResizeObserver(() => {
      if (!el.clientHeight) return
      el.scrollTop = el.scrollHeight
      observer.disconnect()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [chat.messages.length])
  useLayoutEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(null), 1800)
    return () => clearTimeout(timer)
  }, [flash])
  useLayoutEffect(() => {
    if (target === undefined) return
    const bubble = stream.current?.querySelector(
      '[data-message="' + target + '"]',
    )
    const hit = bubble?.querySelector('mark') ?? bubble
    hit?.scrollIntoView({ block: 'center' })
  }, [target, keyword])
  useLayoutEffect(() => {
    const el = input.current!
    function size() {
      el.style.height = 'auto'
      el.style.height = Math.max(24, el.scrollHeight) + 'px'
      el.style.overflowY = el.scrollHeight > el.clientHeight ? 'auto' : 'hidden'
    }
    size()
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth) {
        width = el.clientWidth
        size()
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [text])
  function submit() {
    if (!text.trim() && !attachment) return
    const image = attachment ? URL.createObjectURL(attachment) : undefined

    send({
      from: 0,
      text: text.trim(),
      quote,
      image,
      time: new Date().toTimeString().slice(0, 5),
    })
    edit(undefined)
    setFlash(null)
    setEmoji(false)
    setSearch(null)
    input.current?.focus()
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('已复制')
    } catch {
      setStatus('无法访问剪贴板，请手动复制')
    }
    setTimeout(() => setStatus(''), 2200)
  }
  return (
    <>
      <Header>
        <IconButton className="desktop:hidden" title="返回" onClick={back}>
          <ArrowLeft />
        </IconButton>
        <button
          className="mr-auto flex min-w-0 items-center gap-3 rounded-lg text-left hover:bg-hover active:bg-active"
          onClick={details}
        >
          <Avatar id={chat.id} />
          <span className="min-w-0">
            <b className="block truncate font-semibold">{chat.name}</b>
            <small className="block text-xs font-normal text-muted">
              {group ? chat.members.length + ' 位成员' : '私聊'}
            </small>
          </span>
        </button>
        <IconButton
          title="搜索聊天记录"
          onClick={() => {
            setFlash(null)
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
              if (e.key === 'Enter' && !e.nativeEvent.isComposing)
                step(e.shiftKey ? -1 : 1)
              if (e.key === 'Escape') setSearch(null)
            }}
          >
            {keyword && (
              <span role="status" className="shrink-0 text-sm tabular-nums">
                {matches.length ? position + 1 : 0}/{matches.length}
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
              size="small"
              title="关闭搜索"
              onClick={() => setSearch(null)}
            >
              <X />
            </IconButton>
          </Input>
        </div>
      )}
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-3 desktop:px-[clamp(24px,2.4vw,52px)]"
        ref={stream}
        onClick={() => {
          setEmoji(false)
          setMenu(-1)
        }}
      >
        {chat.messages.map((m, i, list) => {
          const mine = m.from === 0
          return (
            <div key={i} className="shrink-0 first:mt-auto">
              {(!i || list[i - 1].day !== m.day) && (
                <div className="mx-auto mb-4 w-fit rounded-full bg-surface-variant px-4 py-1 text-xs text-muted">
                  {m.day || '今天'}
                </div>
              )}
              <div
                className={`group relative mb-4 flex items-start gap-2 desktop:gap-3 ${mine ? 'flex-row-reverse' : ''}`}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu(i)
                }}
              >
                {!mine && group && <Avatar id={m.from} size={36} />}
                <div
                  data-message={i}
                  className={`${target === i ? 'ring-2 ring-accent ring-offset-2 ring-offset-background' : ''} min-w-0 max-w-[82%] rounded-lg px-4 py-2.5 text-[length:var(--message-size,15px)] leading-relaxed wrap-anywhere shadow-xs desktop:max-w-[min(72%,700px)] ${mine ? 'rounded-tr-sm bg-outgoing text-on-outgoing' : 'rounded-tl-sm bg-incoming text-on-incoming'}`}
                  onClick={(e) => {
                    if (matchMedia('(max-width:767px)').matches) {
                      e.stopPropagation()
                      setMenu(menu === i ? -1 : i)
                    }
                  }}
                >
                  {!mine && group && (
                    <strong className="mb-1 block text-[13px] font-semibold text-accent">
                      {people[m.from]}
                    </strong>
                  )}
                  {m.quote && (
                    <blockquote className={quoteStyle}>{m.quote}</blockquote>
                  )}
                  {m.image && (
                    <button
                      className="my-1 block w-80 max-w-full overflow-hidden rounded-xl hover:brightness-95 active:brightness-90 [&>*]:max-h-[52dvh] [&>*]:w-full [&>*]:object-contain"
                      onClick={(e) => {
                        e.stopPropagation()
                        setPhoto(m.image!)
                        viewer.current?.showModal()
                      }}
                    >
                      {m.image === 'lake' ? (
                        <Lake />
                      ) : (
                        <img src={m.image} alt="图片" />
                      )}
                    </button>
                  )}
                  <span className="whitespace-pre-wrap">
                    <Highlight
                      text={m.text}
                      query={keyword || (flash?.index === i ? flash.query : '')}
                    />
                  </span>
                  <time className="float-right mt-1.5 ml-3 flex items-center gap-1 text-xs text-muted tabular-nums">
                    {m.time}
                    {mine && <CheckCheck className="text-accent" size={16} />}
                  </time>
                </div>
                <div
                  className={`shrink-0 self-center rounded-full bg-surface focus-within:opacity-100 desktop:group-hover:opacity-100 max-desktop:absolute max-desktop:bottom-[90%] max-desktop:z-10 max-desktop:shadow-md ${menu === i ? 'flex' : 'hidden desktop:flex desktop:opacity-0'}`}
                >
                  <IconButton
                    size="small"
                    title="引用回复"
                    onClick={() => {
                      edit({ ...draft, reply: m })
                      input.current?.focus()
                    }}
                  >
                    <Reply />
                  </IconButton>
                  {m.text && (
                    <IconButton
                      size="small"
                      title="复制"
                      onClick={() => copy(m.text)}
                    >
                      <Copy />
                    </IconButton>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {status && (
        <output className="self-center rounded-xl bg-surface p-2">
          {status}
        </output>
      )}
      <footer className="relative mx-2 mb-[max(8px,env(safe-area-inset-bottom))] shrink-0 rounded-xl border border-border bg-surface p-1.5 shadow-xs focus-within:border-outline focus-within:ring-1 focus-within:ring-outline desktop:mx-[clamp(24px,2.4vw,52px)] desktop:mb-6 desktop:p-2.5">
        {attachment && (
          <div className="flex items-center justify-between pl-3 text-sm text-muted">
            <span className="truncate">图片 · {attachment.name}</span>
            <IconButton
              title="移除图片"
              onClick={() => edit({ ...draft, attachment: undefined })}
            >
              <X />
            </IconButton>
          </div>
        )}
        {quote && (
          <div className="flex items-center justify-between pl-3">
            <blockquote className={quoteStyle}>{quote}</blockquote>
            <IconButton
              title="取消引用"
              onClick={() => edit({ ...draft, reply: undefined })}
            >
              <X />
            </IconButton>
          </div>
        )}
        {emoji && (
          <div className="absolute right-0 bottom-full z-20 grid grid-cols-5 rounded-lg bg-surface p-2 shadow-lg">
            {Array.from('😀😂🥰🤗👍🙏❤️🌷🎉🍓'.replace('️', '')).map((s) => (
              <button
                className="size-11 rounded-full text-xl hover:bg-hover active:bg-active"
                key={s}
                onClick={() => {
                  edit({ ...draft, text: text + s })
                  setEmoji(false)
                  input.current?.focus()
                }}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1 desktop:gap-3">
          <IconButton
            title="添加图片"
            onClick={() => document.getElementById('file')?.click()}
          >
            <Paperclip />
          </IconButton>
          <input
            hidden
            id="file"
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f?.type.startsWith('image/'))
                edit({ ...draft, attachment: f })
              e.target.value = ''
            }}
          />
          <textarea
            aria-label="输入消息"
            className="max-h-36 min-w-0 overflow-y-hidden flex-1 resize-none rounded-md outline-none text-base desktop:text-[15px]"
            ref={input}
            rows={1}
            placeholder="输入消息…"
            value={text}
            onChange={(e) => edit({ ...draft, text: e.target.value })}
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
          <IconButton title="表情" onClick={() => setEmoji(!emoji)}>
            <Smile />
          </IconButton>
          <IconButton
            title="发送"
            variant="primary"
            disabled={!text.trim() && !attachment}
            onClick={() => submit()}
          >
            <SendHorizontal />
          </IconButton>
        </div>
      </footer>
      <dialog
        className="w-4xl cursor-zoom-out rounded-xl [&>*]:max-h-[85dvh] [&>*]:w-full [&>*]:object-contain"
        ref={viewer}
        onClick={() => viewer.current?.close()}
      >
        {photo === 'lake' ? <Lake /> : <img src={photo} alt="图片预览" />}
      </dialog>
    </>
  )
}
