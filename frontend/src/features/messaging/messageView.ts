import type {
  Message,
  OutgoingMessage,
  DeliveryStore,
  SendStatus,
} from '../../types/message'

export interface MessageView {
  record?: Message
  key: string
  messageId?: string
  clientMessageId: string
  senderId: string
  content: string
  createdAt: string
  mine: boolean
  status?: SendStatus
  deliveredTo: string[]
}

export function toMessageViews(
  conversationId: string,
  currentUserId: string,
  messages: Message[],
  outgoing: Record<string, OutgoingMessage>,
  deliveries: DeliveryStore,
): MessageView[] {
  const confirmed = new Set(
    messages
      .filter((message) => message.sender_id === currentUserId)
      .map((message) => message.client_message_id),
  )

  const views: MessageView[] = messages.map((message) => {
    const mine = message.sender_id === currentUserId

    return {
      record: message,
      key: mine
        ? message.client_message_id
        : message.id,
      messageId: message.id,
      clientMessageId: message.client_message_id,
      senderId: message.sender_id,
      content: message.content,
      createdAt: message.created_at,
      mine,
      status: mine ? 'accepted' : undefined,
      deliveredTo: Object.keys(
        deliveries[message.id] ?? {},
      ),
    }
  })

  for (const item of Object.values(outgoing)) {
    const payload = item.payload

    if (
      payload.conversation_id !== conversationId ||
      confirmed.has(payload.client_message_id)
    ) {
      continue
    }

    views.push({
      key: payload.client_message_id,
      messageId: item.message_id,
      clientMessageId: payload.client_message_id,
      senderId: currentUserId,
      content: payload.content,
      createdAt: item.created_at,
      mine: true,
      status: item.status,
      deliveredTo: item.message_id
        ? Object.keys(deliveries[item.message_id] ?? {})
        : [],
    })
  }

  // Confirmed messages already follow the business sequence.
  return views
}
