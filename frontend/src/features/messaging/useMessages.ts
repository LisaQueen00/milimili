import { clearConversationHistory } from '../../lib/storage/history'
import {
  loadUnread,
  addUnread,
  markConversationRead,
} from '../../lib/storage/unread'
import type { UnreadStore } from './unread'
import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { socket } from '../../lib/realtime/socket'

import {
  sendMessage,
  acknowledgeMessage,
} from '../../lib/realtime/messages'

import { MilimiliDatabase } from '../../lib/storage/database'
import { loadPreference } from '../../lib/storage/preferences'
import {
  saveMessage,
  loadMessages,
} from '../../lib/storage/messages'
import {
  saveOutgoing,
  loadOutgoing,
  removeOutgoing,
} from '../../lib/storage/outgoing'
import {
  saveDelivery,
  loadDeliveries,
} from '../../lib/storage/deliveries'

import type { MessageStore } from './messageStore'
import type {
  Message,
  OutgoingMessage,
  SendMessagePayload,
  DeliveryStore,
  MessageDeliveredEvent,
} from '../../types/message'

interface StorageContext {
  db: MilimiliDatabase
  ready: boolean
}

export function useMessages(
  currentUserId: string,
  activeConversationId: string | null,
  onUnreadMessage?: (message: Message) => void,
) {
  const notificationHandler = useRef(onUnreadMessage)

  useEffect(() => {
    notificationHandler.current = onUnreadMessage
  }, [onUnreadMessage])

  const [unread, setUnread] = useState<UnreadStore>({})
  const activeConversation = useRef(activeConversationId)

  useEffect(() => {
    activeConversation.current = activeConversationId
  }, [activeConversationId])
  const storage = useRef<StorageContext | null>(null)

  const [messages, setMessages] = useState<MessageStore>({})
  const [outgoing, setOutgoing] = useState<
    Record<string, OutgoingMessage>
  >({})
  const [deliveries, setDeliveries] =
    useState<DeliveryStore>({})
  const [storageError, setStorageError] = useState('')

  function isActive(context: StorageContext) {
    return storage.current === context
  }

  useEffect(() => {
    const db = new MilimiliDatabase(currentUserId)
    const context: StorageContext = { db, ready: false }

    storage.current = context

    // 恢复上次未完成的发送状态
    const initialization = db.transaction(
      'rw',
      db.outgoing,
      async () => {
        const recovered = await loadOutgoing(db)
        await db.outgoing.bulkPut(Object.values(recovered))
      },
    )

    // 持续观察数据库变化，并同步到 React
    const subscription = liveQuery(async () => {
      await initialization

      return db.transaction(
        'r',
        [db.messages, db.outgoing, db.deliveries, db.preferences],
        async () => {
          const records = await db.outgoing.toArray()

          return {
            messages: await loadMessages(db),
            outgoing: Object.fromEntries(
              records.map((record) => [
                record.payload.client_message_id,
                record,
              ]),
            ),
            deliveries: await loadDeliveries(db),
            unread: await loadUnread(db),
          }
        },
      )
    }).subscribe({
      next(snapshot) {
        if (storage.current !== context) return

        context.ready = true

        setMessages(snapshot.messages)
        setOutgoing(snapshot.outgoing)
        setDeliveries(snapshot.deliveries)
        setUnread(snapshot.unread)
      },
      error(error: unknown) {
        if (storage.current !== context) return

        context.ready = false

        console.error('Local database error:', error)
        setStorageError('无法读取本地聊天记录')
      },
    })

    async function onMessage(message: Message) {
      try {
        await initialization

        if (storage.current !== context) return

        let shouldNotify = false

        const accepted = await db.transaction(
          'rw',
          [db.messages, db.outgoing, db.preferences],
          async () => {
            const mine = message.sender_id === currentUserId

            if (!mine) {
              const blocked = await loadPreference<
                Record<string, boolean>
              >(db, 'blocked', {})

              if (blocked[message.sender_id]) {
                return false
              }
            }

            const existing = await db.messages.get(message.id)

            await saveMessage(db, message)

            const viewing =
              activeConversation.current === message.conversation_id &&
              document.visibilityState === 'visible' &&
              document.hasFocus()

            if (
              !existing &&
              message.sender_id !== currentUserId &&
              !viewing
            ) {
              await addUnread(db, message.conversation_id)
              shouldNotify = true
            }

            if (message.sender_id === currentUserId) {
              await removeOutgoing(
                db,
                message.client_message_id,
              )
            }

            return true
          },
        )

        if (!accepted || storage.current !== context) return

        if (shouldNotify) {
          try {
            notificationHandler.current?.(message)
          } catch (error) {
            console.warn('Message notification failed:', error)
          }
        }
      } catch (error) {
        if (storage.current === context) {
          console.error('Message storage failed:', error)
          setStorageError('消息保存失败')
        }

        return
      }

      if (storage.current !== context) return

      if (message.sender_id !== currentUserId) {
        try {
          const result = await acknowledgeMessage(message.id)

          if (!result.ok) {
            console.warn('Message ACK rejected:', result.error)
          }
        } catch (error) {
          console.warn('Message ACK failed:', error)
        }
      }
    }

    async function onDelivered(event: MessageDeliveredEvent) {
      try {
        await initialization

        if (storage.current !== context) return

        await saveDelivery(db, event)
      } catch (error) {
        if (storage.current === context) {
          console.error('Delivery storage failed:', error)
          setStorageError('送达回执保存失败')
        }
      }
    }

    socket.on('conversation:event', onMessage)
    socket.on('message:delivered', onDelivered)

    return () => {
      storage.current = null
      context.ready = false

      socket.off('conversation:event', onMessage)
      socket.off('message:delivered', onDelivered)

      subscription.unsubscribe()
      db.close()
    }
  }, [currentUserId])

  async function transmit(
    context: StorageContext,
    payload: SendMessagePayload,
  ) {
    const { db } = context
    const key = payload.client_message_id

    if (!isActive(context)) return

    let changes: Partial<OutgoingMessage>

    try {
      const result = await sendMessage(payload)

      changes = result.ok
        ? {
            status: 'accepted',
            message_id: result.message_id,
            error: undefined,
          }
        : {
            status: 'failed',
            error: result.error,
          }
    } catch {
      changes = {
        status: 'unknown',
        error: '未能确认消息发送结果',
      }
    }

    if (!isActive(context)) return

    try {
      await db.transaction('rw', db.outgoing, async () => {
        const item = await db.outgoing.get(key)

        // 正式消息可能已经到达，发送记录也可能已被清理
        if (!item || item.status === 'accepted') return

        await saveOutgoing(db, {
          ...item,
          ...changes,
        })
      })
    } catch (error) {
      if (isActive(context)) {
        console.error('Outgoing storage failed:', error)
        setStorageError('发送状态保存失败')
      }
    }
  }

  async function send(
    conversationId: string,
    content: string,
  ): Promise<boolean> {
    const context = storage.current
    const text = content.trim()

    if (
      !context?.ready ||
      !socket.connected ||
      !text ||
      text.length > 4096
    ) {
      return false
    }

    const payload: SendMessagePayload = {
      client_message_id: crypto.randomUUID(),
      conversation_id: conversationId,
      type: 'text',
      content: text,
    }

    try {
      // 先持久化发送记录，再执行网络请求
      await saveOutgoing(context.db, {
        payload,
        status: 'sending',
        created_at: new Date().toISOString(),
      })
    } catch (error) {
      if (isActive(context)) {
        console.error('Outgoing storage failed:', error)
        setStorageError('消息保存失败，尚未发送')
      }

      return false
    }

    if (!isActive(context)) return false

    void transmit(context, payload)

    return true
  }

  async function retry(clientMessageId: string) {
    const context = storage.current

    if (!context?.ready || !socket.connected) return

    const { db } = context

    try {
      const payload = await db.transaction(
        'rw',
        db.outgoing,
        async () => {
          const item = await db.outgoing.get(clientMessageId)

          if (!item || item.status !== 'unknown') {
            return null
          }

          await saveOutgoing(db, {
            ...item,
            status: 'sending',
            error: undefined,
          })

          return item.payload
        },
      )

      if (payload && isActive(context)) {
        void transmit(context, payload)
      }
    } catch (error) {
      if (isActive(context)) {
        console.error('Retry storage failed:', error)
        setStorageError('无法重新发送消息')
      }
    }
  }

  async function clearHistory(
    conversationId: string,
  ): Promise<boolean> {
    const context = storage.current

    if (!context?.ready) return false

    try {
      await clearConversationHistory(
        context.db,
        conversationId,
      )

      return isActive(context)
    } catch (error) {
      if (isActive(context)) {
        console.error('History cleanup failed:', error)
        setStorageError('无法清空聊天记录')
      }

      return false
    }
  }

  async function markRead(conversationId: string) {
    const context = storage.current
    if (!context?.ready) return

    try {
      await markConversationRead(context.db, conversationId)
    } catch (error) {
      if (isActive(context)) {
        console.error('Unread update failed:', error)
        setStorageError('无法更新未读状态')
      }
    }
  }

  return {
    unread,
    markRead,
    clearHistory,
    messages,
    outgoing,
    deliveries,
    send,
    retry,
    storageError,
  }
}
