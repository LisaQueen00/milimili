import Dexie from 'dexie'
import { isTauri } from '@tauri-apps/api/core'
import {
  platform,
  version,
} from '@tauri-apps/plugin-os'

interface ClientDevice {
  client_type: 'web' | 'native' | 'mobile'
  device_name?: string
}

export function getClientDevice(): ClientDevice {
  if (!isTauri()) {
    return {
      client_type: 'web',
    }
  }

  const os = platform()

  const names: Record<string, string> = {
    ios: 'iOS',
    android: 'Android',
    macos: 'macOS',
    windows: 'Windows',
    linux: 'Linux',
  }

  const name = names[os] ?? os

  return {
    client_type:
      os === 'ios' || os === 'android'
        ? 'mobile'
        : 'native',

    device_name: `milimili · ${name} ${version()}`.trim().slice(0, 128),
  }
}

export async function installationId(): Promise<string> {
  const db = new Dexie('milimili-installation')
  db.version(1).stores({ identity: 'key' })
  const identity = db.table<{ key: string; id: string }, string>('identity')
  try {
    return await db.transaction('rw', identity, async () => {
      const stored = await identity.get('installation')
      if (stored) return stored.id
      const id = crypto.randomUUID()
      await identity.add({ key: 'installation', id })
      return id
    })
  } finally {
    db.close()
  }
}
