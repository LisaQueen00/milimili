import { invoke, isTauri } from '@tauri-apps/api/core'
import { getServerUrl } from '../config/server'

export type AuthMode = 'cookie' | 'bearer'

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

const AUTH_MODE: AuthMode =
  isTauri() || import.meta.env.VITE_AUTH_MODE === 'bearer'
    ? 'bearer'
    : 'cookie'

let sessionToken: string | null = null

function usesSecureStorage(): boolean {
  return isTauri() && AUTH_MODE === 'bearer'
}

export function getAuthMode(): AuthMode {
  return AUTH_MODE
}

export function getSessionToken(): string | null {
  return sessionToken
}

export async function restoreSessionToken(): Promise<void> {
  if (!usesSecureStorage()) return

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

export async function setSessionToken(
  token: string,
): Promise<void> {
  if (usesSecureStorage()) {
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

export async function clearSessionToken(): Promise<void> {
  sessionToken = null

  if (usesSecureStorage()) {
    try {
      await invoke('credential_delete', {
        serverUrl: getServerUrl(),
      })
    } catch (error) {
      throw new CredentialStorageError('delete', error)
    }
  }
}