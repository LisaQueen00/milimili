import type { MilimiliDatabase } from './database'
import type { OutgoingMessage } from '../../types/message'

export async function saveOutgoing(
  db: MilimiliDatabase,
  message: OutgoingMessage,
): Promise<void> {
  await db.outgoing.put(message)
}

export async function loadOutgoing(
  db: MilimiliDatabase,
): Promise<Record<string, OutgoingMessage>> {
  const records = await db.outgoing.toArray()

  return Object.fromEntries(
    records.map((record) => [
      record.payload.client_message_id,
      record.status === 'sending'
        ? {
            ...record,
            status: 'unknown' as const,
            error: '上次发送结果未确认',
          }
        : record,
    ]),
  )
}

export async function removeOutgoing(
  db: MilimiliDatabase,
  clientMessageId: string,
): Promise<void> {
  await db.outgoing.delete(clientMessageId)
}
