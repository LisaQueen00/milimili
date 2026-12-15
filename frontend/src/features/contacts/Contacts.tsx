import { useState } from 'react'
import { MessageCircle, UsersRound, X } from 'lucide-react'
import type { ContactUser } from '../../types/user'
import { Avatar } from '../../components/Avatar'
import {
  Button,
  Header,
  IconButton,
  Input,
  ListItem,
  SettingRow,
} from '../../components/ui'
import { matchesContact } from './utils'


type ContactProps = {
  contacts: ContactUser[]
  loading: boolean
  error: string
  reload: () => void
  select: (id: string) => void
  create: () => void
}



export function Contacts({
  contacts,
  loading,
  error,
  reload,
  select,
  create,
  query,
  selected,
}: {
  query: string
  selected?: string | null
} & ContactProps) {
  const matches = contacts.filter((contact) =>
    matchesContact(contact, query),
  )

  return (
    <>
      <ListItem onClick={create}>
        <UsersRound />
        创建群聊
      </ListItem>

      {loading ? (
        <p className="py-6 text-center text-sm text-muted">
          正在加载联系人…
        </p>
      ) : error ? (
        <div className="space-y-3 py-6 text-center">
          <p className="text-sm text-error">{error}</p>
          <Button onClick={reload}>重试</Button>
        </div>
      ) : (
        <>
          {matches.map((contact) => (
            <ListItem
              key={contact.id}
              aria-current={selected === contact.id}
              onClick={() => select(contact.id)}
            >
              <Avatar userId={contact.id} />
              {contact.display_name}
            </ListItem>
          ))}

          {!matches.length && (
            <p className="py-6 text-center text-sm text-muted">
              {query.trim() ? '没有找到联系人' : '暂无联系人'}
            </p>
          )}
        </>
      )}
    </>
  )
}

export function Picker({
  close,
  ...props
}: ContactProps & { close: () => void }) {
  const [query, setQuery] = useState('')

  return (
    <div className="flex max-h-[85dvh] flex-col max-desktop:max-h-dvh">
      <Header>
        <span className="mr-auto">新建聊天</span>
        <IconButton title="关闭选择器" onClick={close}>
          <X />
        </IconButton>
      </Header>

      <div className="mx-4 mb-3">
        <Input
          autoFocus
          search
          type="search"
          placeholder="搜索联系人"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="space-y-1 overflow-auto px-3 pb-4">
        <Contacts query={query} {...props} />
      </div>
    </div>
  )
}

export function Profile({
  contact,
  send,
  muted,
  mute,
  blocked,
  block,
  messagingReady = false,
}: {
  contact: ContactUser
  send: () => void
  muted: boolean
  mute: () => void
  blocked: boolean
  block: () => void
  messagingReady?: boolean
}) {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-5 overflow-auto p-5">
      <section className="rounded-xl bg-surface-variant p-5">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar userId={contact.id} size={72} />

          <div className="mr-auto">
            <h2 className="text-xl font-semibold">
              {contact.display_name}
            </h2>
            <span className="mt-1 inline-block rounded-full bg-surface px-3 py-1 text-xs text-accent">
              家庭成员
            </span>
          </div>

          <Button onClick={send} disabled={!messagingReady}>
            <MessageCircle />
            发送消息
          </Button>
        </div>

        <div className="mt-5 border-t border-border pt-4">
          <h3 className="mb-1 text-sm text-muted">用户名</h3>
          @{contact.username}
        </div>
      </section>

      <section className="divide-y divide-border overflow-hidden rounded-xl bg-surface-variant">
        <SettingRow
          title="消息免打扰"
          desc="不提醒此成员的私聊消息"
          checked={muted}
          toggle={mute}
        />
        <SettingRow
          title="屏蔽成员"
          desc="不接收此成员新发来的私聊及群聊消息，仅在当前设备生效"
          checked={blocked}
          toggle={block}
        />
      </section>
    </div>
  )
}