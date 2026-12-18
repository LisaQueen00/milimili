import { invoke, isTauri } from '@tauri-apps/api/core'
import { getServerUrl } from '../config/server'

export class CredentialStorageError extends Error {
  readonly operation: 'save' | 'load' | 'delete'
  readonly detail: unknown

  constructor(
    operation: 'save' | 'load' | 'delete',
    detail: unknown,
  ) {
    super(`Secure credential storage failed: ${operation}`)

    this.name = 'CredentialStorageError'
    this.operation = operation
    this.detail = detail
  }
}

let sessionToken: string | null = null

export function getSessionToken(): string | null {
  return sessionToken
}

// Keep keyring changes and their corresponding file-session changes in login order.
let pending = Promise.resolve()
function serialize(operation: () => Promise<void>) {
  const result = pending.then(operation)
  pending = result.catch(() => undefined)
  return result
}

export function restoreSessionToken() {
  return serialize(restore)
}

async function restore(): Promise<void> {
  if (!isTauri()) return

  try {
    sessionToken = await invoke<string | null>(
      'credential_load',
      {
        serverUrl: getServerUrl(),
      },
    )
  } catch (error) {
    throw new CredentialStorageError('load', error)
  }
}

export function setSessionToken(token: string) {
  return serialize(() => save(token))
}

async function save(
  token: string,
): Promise<void> {
  if (isTauri()) {
    try {
      await invoke('credential_save', {
        serverUrl: getServerUrl(),
        token,
      })
    } catch (error) {
      throw new CredentialStorageError('save', error)
    }
  }

  sessionToken = token
}

export function clearSessionToken() {
  sessionToken = null
  return serialize(clear)
}

async function clear(): Promise<void> {
  sessionToken = null

  if (isTauri()) {
    try {
      await invoke('credential_delete', {
        serverUrl: getServerUrl(),
      })
    } catch (error) {
      throw new CredentialStorageError('delete', error)
    }
  }
}
