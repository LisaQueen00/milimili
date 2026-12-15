export type UnreadStore = Record<string, number>

export function incrementUnread(
  store: UnreadStore,
  conversationId: string,
): UnreadStore {
  return {
    ...store,
    [conversationId]: (store[conversationId] ?? 0) + 1,
  }
}

export function clearUnread(
  store: UnreadStore,
  conversationId: string,
): UnreadStore {
  if (!store[conversationId]) return store

  const updated = { ...store }
  delete updated[conversationId]

  return updated
}

export function totalUnread(
  store: UnreadStore,
  mutedRooms: Record<string, boolean> = {},
): number {
  return Object.entries(store).reduce(
    (total, [id, count]) =>
      total + (mutedRooms[id] ? 0 : count),
    0,
  )
}
