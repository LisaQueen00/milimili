import { useState } from 'react'
import { Avatar } from '../../components/Avatar'
import { Button, ListItem, Input } from '../../components/ui'
import { addGroupMember } from '../../lib/api/conversations'
import type { ConversationView } from '../../types/conversation'
import type { ContactUser } from '../../types/user'

interface Props {
  room: ConversationView
  contacts: ContactUser[]
  onComplete: () => void
  onCancel: () => void
}

export function GroupInvite({
  room,
  contacts,
  onComplete,
  onCancel,
}: Props) {
  const [query, setQuery] = useState('')
  const [invited, setInvited] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const memberIds = new Set([
    ...room.members.map((member) => member.user_id),
    ...invited,
  ])

  const keyword = query.trim().toLowerCase()

  const candidates = contacts.filter(
    (contact) =>
      !memberIds.has(contact.id) &&
      (
        contact.display_name.toLowerCase().includes(keyword) ||
        contact.username.toLowerCase().includes(keyword)
      ),
  )

  async function invite(contact: ContactUser) {
    if (busy) return

    setBusy(true)
    setError('')

    try {
      await addGroupMember(room.id, contact.id)
      setInvited((previous) => [...previous, contact.id])
    } catch {
      setError(`无法邀请 ${contact.display_name}，请稍后重试`)
    } finally {
      setBusy(false)
    }
  }

  function close() {
    if (invited.length) {
      onComplete()
    } else {
      onCancel()
    }
  }

  return (
    <div className="space-y-3">
      <h3 className="px-3 pt-3 font-semibold">
        邀请成员
      </h3>

      <Input
        search
        placeholder="搜索可邀请成员"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      <div className="max-h-72 space-y-1 overflow-auto">
        {candidates.map((contact) => (
          <ListItem
            key={contact.id}
            disabled={busy}
            onClick={() => void invite(contact)}
          >
            <Avatar userId={contact.id} size={36} />

            <div className="min-w-0 flex-1">
              <div className="truncate">
                {contact.display_name}
              </div>
              <div className="truncate text-xs text-muted">
                @{contact.username}
              </div>
            </div>

            <span className="text-sm text-accent">
              邀请
            </span>
          </ListItem>
        ))}

        {!candidates.length && (
          <p className="py-6 text-center text-sm text-muted">
            暂无可邀请成员
          </p>
        )}
      </div>

      {invited.length > 0 && (
        <p role="status" className="px-3 text-sm text-accent">
          已成功邀请 {invited.length} 位成员
        </p>
      )}

      {error && (
        <p role="alert" className="px-3 text-sm text-error">
          {error}
        </p>
      )}

      <Button disabled={busy} onClick={close}>
        {invited.length ? '完成' : '关闭'}
      </Button>
    </div>
  )
}
