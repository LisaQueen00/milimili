import type { ConversationView } from '../../types/conversation'
import type { MessageView } from './messageView'
import { ListItem } from '../../components/ui'
import { Avatar } from '../../components/Avatar'
import { formatMessageTime } from './messageTime'

export function Highlight({
  text,
  query,
}: {
  text: string
  query: string
}) {
  if (!query) return text

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'))

  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark
        key={i}
        className="rounded-sm bg-highlight text-on-highlight"
      >
        {part}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    ),
  )
}

export function SearchResults({
  rooms,
  query,
  enter,
  getMessages,
}: {
  rooms: ConversationView[]
  query: string
  enter: (id: string, messageKey?: string) => void
  getMessages: (conversationId: string) => MessageView[]
}) {
  const keyword = query.trim().toLowerCase()

  const conversations = rooms.filter((room) =>
    room.displayName.toLowerCase().includes(keyword),
  )

  const records = rooms.flatMap((room) =>
    getMessages(room.id)
      .filter((message) =>
        message.content.toLowerCase().includes(keyword),
      )
      .map((message) => ({ room, message })),
  ).sort(
    (a, b) =>
      Date.parse(b.message.createdAt) -
      Date.parse(a.message.createdAt),
  )

  return (
    <>
      <h2 className="px-3 py-2 text-sm font-medium text-muted">
        会话匹配 · {conversations.length}
      </h2>

      {conversations.map((room) => (
        <ListItem key={room.id} onClick={() => enter(room.id)}>
          <Avatar userId={room.avatarId} />
          <span className="truncate">
            <Highlight text={room.displayName} query={query} />
          </span>
        </ListItem>
      ))}

      <h2 className="px-3 py-2 text-sm font-medium text-muted">
        聊天记录匹配 · {records.length}
      </h2>

      {records.map(({ room, message }) => {
        const index = message.content.toLowerCase().indexOf(keyword)
        const start = Math.max(0, index - 15)

        const sender = message.mine
          ? '我'
          : room.members.find(
              (member) => member.user_id === message.senderId,
            )?.display_name ?? '未知成员'

        return (
          <ListItem
            key={`${room.id}-${message.key}`}
            onClick={() => enter(room.id, message.key)}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <b className="truncate font-medium">
                  {room.displayName}
                </b>
                <small className="ml-auto text-xs text-muted">
                  {formatMessageTime(message.createdAt)}
                </small>
              </div>

              <div className="text-sm text-muted">
                {sender}
              </div>

              <div className="line-clamp-2 wrap-anywhere text-sm">
                {start > 0 ? '…' : ''}
                <Highlight
                  text={message.content.slice(
                    start,
                    start + query.length + 80,
                  )}
                  query={query}
                />
              </div>
            </div>
          </ListItem>
        )
      })}

      {!conversations.length && !records.length && (
        <p className="py-8 text-center text-sm text-muted">
          没有找到会话或消息，换个关键词试试
        </p>
      )}
    </>
  )
}
