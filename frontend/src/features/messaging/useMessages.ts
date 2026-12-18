import { clearConversationHistory } from '../../lib/storage/history'
import {
  loadUnread,

  markConversationRead,
} from '../../lib/storage/unread'
import type { UnreadStore } from './unread'
import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { socket } from '../../lib/realtime/socket'

import {

  acknowledgeMessage,
} from '../../lib/realtime/messages'

import { MilimiliDatabase } from '../../lib/storage/database'
import { persist } from '../../lib/storage/inbox'
import { syncReceipts, transmit } from '../../lib/storage/transmit'
import { clientId, encrypt, decrypt } from '../../lib/crypto/envelope'
import { releaseDownloads, startTransfers } from '../../lib/resources/tasks'
import {

  loadMessages,
} from '../../lib/storage/messages'
import {
  saveOutgoing,
  loadOutgoing,

} from '../../lib/storage/outgoing'
import {
  saveDelivery,
  loadDeliveries,
} from '../../lib/storage/deliveries'

import type { MessageStore } from './messageStore'
import type {
  Message, EncryptedEvent,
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
    const stopTransfers = startTransfers(db, currentUserId)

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
              records.filter(record => !record.payload.target_message_id).map((record) => [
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
      error() {
        if (storage.current !== context) return

        context.ready = false

        console.error('Local database error')
        setStorageError('无法读取本地聊天记录')
      },
    })

    async function onMessage(event: EncryptedEvent) {
      try {
        await initialization
        if (!isActive(context)) return
        const message = await decrypt(currentUserId, event)
        if (!isActive(context)) return
        const viewing = activeConversation.current === message.conversation_id &&
          document.visibilityState === 'visible' && document.hasFocus()
        const saved = await persist(db, currentUserId, message, viewing, undefined, event)
        if (!isActive(context)) return
        if (saved.notify) {
          try {
            notificationHandler.current?.(message)
          } catch {
            console.warn('Message notification failed')
          }
        }
        const ack = await acknowledgeMessage(message.id, saved.outcome)
        if (ack.ok && message.attachments && isActive(context)) await releaseDownloads(db, message.id)
        if (!ack.ok && isActive(context)) setStorageError('消息确认未完成，请检查连接')
      } catch {
        if (isActive(context)) setStorageError('消息解密、保存或确认失败，将等待重新投递')
      }
    }

    async function onDelivered(event: MessageDeliveredEvent) {
      try {
        await initialization

        if (storage.current !== context) return

        await saveDelivery(db, event)
      } catch {
        if (storage.current === context) {
          console.error('Delivery storage failed')
          setStorageError('送达回执保存失败')
        }
      }
    }

    let busy = false
    async function resume() {
      if (busy || !socket.connected || !isActive(context)) return
      busy = true
      try {
        await initialization
        const items = await db.outgoing.where('status').anyOf('unknown', 'sending')
          .filter(item => !!item.envelope && (item.retryAt ?? 0) <= Date.now()).limit(8).toArray()
        for (const item of items) {
          if (!isActive(context) || !socket.connected) break
          await transmit(db, currentUserId, item, () => isActive(context))
        }
      } catch {
        if (isActive(context)) setStorageError('待发消息恢复失败')
      } finally {
        busy = false
      }
    }

    async function recover() {
      void resume()
      try {
        await initialization
        const ids = await db.messages.filter(m => !!m.reliable && m.sender_id === currentUserId &&
          Date.parse(m.created_at) > Date.now() - 37 * 86400000).primaryKeys()
        for (let i = 0; i < ids.length && isActive(context); i += 100) {
          await syncReceipts(db, ids.slice(i, i + 100), () => isActive(context))
        }
        if (isActive(context)) await db.pendingUpdates.where('expires_at').below(new Date().toISOString()).delete()
        if (isActive(context)) await db.processed.where('until').below(Date.now()).delete()
      } catch {
        if (isActive(context)) setStorageError('送达状态同步失败，请重新连接')
      }
    }

    const timer = window.setInterval(resume, 3000)
    socket.on('connect', recover)
    if (socket.connected) void recover()
    socket.on('conversation:event', onMessage)
    socket.on('message:delivered', onDelivered)

    return () => {
      storage.current = null
      stopTransfers()
      context.ready = false

      socket.off('conversation:event', onMessage)
      socket.off('message:delivered', onDelivered)

      socket.off('connect', recover)
      window.clearInterval(timer)
      subscription.unsubscribe()
      db.close()
    }
  }, [currentUserId])

  async function send(
    conversationId: string,
    content: string,
  ): Promise<boolean> {
    const context = storage.current
    const text = content.trim()

    if (
      !context?.ready ||
      !text ||
      text.length > 4096
    ) {
      return false
    }

    const payload: SendMessagePayload = {
      client_message_id: clientId(),
      conversation_id: conversationId,
      type: 'text',
      content: text,
    }

    try {
      const envelope = await encrypt(currentUserId, payload)
      if (!isActive(context)) return false
      const item: OutgoingMessage = {
        payload, envelope, status: socket.connected ? 'sending' : 'unknown',
        created_at: new Date().toISOString(), retryAt: socket.connected ? Date.now() + 15000 : 0,
      }
      await saveOutgoing(context.db, item)
      if (isActive(context) && socket.connected) {
        void transmit(context.db, currentUserId, item, () => isActive(context))
          .catch(() => { if (isActive(context)) setStorageError('发送状态保存失败') })
      }
      return true
    } catch {
      if (isActive(context)) setStorageError('消息加密或保存失败，尚未发送')
      return false
    }
  }

  async function retry(clientMessageId: string) {
    const context = storage.current
    if (!context?.ready || !socket.connected) return
    try {
      const item = await context.db.outgoing.get(clientMessageId)
      if (!item || !isActive(context) || item.status !== 'unknown') return
      if (!item.envelope) {
        if (window.confirm('升级前发送结果未知，重新发送可能重复。继续吗？') &&
            await send(item.payload.conversation_id, item.payload.content)) {
          await context.db.outgoing.delete(clientMessageId)
        }
        return
      }
      await transmit(context.db, currentUserId, item, () => isActive(context))
    } catch {
      if (isActive(context)) setStorageError('无法重新发送消息')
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
    } catch {
      if (isActive(context)) {
        console.error('History cleanup failed')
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
    } catch {
      if (isActive(context)) {
        console.error('Unread update failed')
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
