import Dexie, { type Table } from 'dexie'
import type {
  Message,
  OutgoingMessage,
  MessageDeliveredEvent,
} from '../../types/message'

import { getServerUrl } from '../config/server'

export interface LocalPreference {
  key: string
  value: unknown
}

export class MilimiliDatabase extends Dexie {
  messages!: Table<Message, string>
  outgoing!: Table<OutgoingMessage, string>
  deliveries!: Table<
    MessageDeliveredEvent,
    [string, string]
  >
  preferences!: Table<LocalPreference, string>

  constructor(userId: string) {
    const serverKey = encodeURIComponent(getServerUrl())

    super(`milimili-${serverKey}-${userId}`)
    this.version(1).stores({
      messages:
        'id, conversation_id, [conversation_id+sequence]',
      outgoing:
        'payload.client_message_id, payload.conversation_id, status',
      deliveries:
        '[message_id+recipient_id], message_id, conversation_id',
      preferences:
        'key',
    })
  }
}
