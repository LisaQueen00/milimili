import type { MilimiliDatabase } from './database'

export async function loadPreference<T>(
  db: MilimiliDatabase,
  key: string,
  fallback: T,
): Promise<T> {
  const record = await db.preferences.get(key)

  return record
    ? (record.value as T)
    : fallback
}

export async function savePreference<T>(
  db: MilimiliDatabase,
  key: string,
  value: T,
): Promise<void> {
  await db.preferences.put({
    key,
    value,
  })
}

export async function removePreference(
  db: MilimiliDatabase,
  key: string,
): Promise<void> {
  await db.preferences.delete(key)
}
