import { useCallback, useEffect, useState } from 'react'
import {
  listConversations,
  getConversation,
  listConversationMembers,
} from '../../lib/api/conversations'
import { socket } from '../../lib/realtime/socket'
import type { ConversationView } from '../../types/conversation'
import { toConversationView } from './conversationView'

export function useConversations(currentUserId: string) {
  const [conversations, setConversations] = useState<
    ConversationView[]
  >([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  const reload = useCallback(() => {
    setError('')
    setRevision((value) => value + 1)
  }, [])

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const items = await listConversations()

        const views = await Promise.all(
          items.map(async (conversation) => {
            const [detail, members] = await Promise.all([
              getConversation(conversation.id),
              listConversationMembers(conversation.id),
            ])

            return toConversationView(
              detail,
              members,
              currentUserId,
            )
          }),
        )

        if (!cancelled) {
          setConversations(views)
          setError('')
        }
      } catch {
        if (!cancelled) {
          setError('无法加载会话，请稍后重试')
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [currentUserId, revision])

  useEffect(() => {
    function synchronize() {
      reload()
    }

    socket.on('conversation:updated', synchronize)
    socket.on('connect', synchronize)

    return () => {
      socket.off('conversation:updated', synchronize)
      socket.off('connect', synchronize)
    }
  }, [reload])

  return {
    conversations,
    setConversations,
    loading,
    error,
    reload,
  }
}
