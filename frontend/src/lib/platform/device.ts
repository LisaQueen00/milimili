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