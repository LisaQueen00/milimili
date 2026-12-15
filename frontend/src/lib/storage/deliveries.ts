import type { MilimiliDatabase } from './database'
import type {
  DeliveryStore,
  MessageDeliveredEvent,
} from '../../types/message'

export async function saveDelivery(
  db: MilimiliDatabase,
  event: MessageDeliveredEvent,
): Promise<void> {
  await db.deliveries.put(event)
}

export async function loadDeliveries(
  db: MilimiliDatabase,
): Promise<DeliveryStore> {
  const records = await db.deliveries.toArray()

  const store: DeliveryStore = {}

  for (const event of records) {
    store[event.message_id] ??= {}
    store[event.message_id][event.recipient_id] = event
  }

  return store
}
