export type AuthMode = 'cookie' | 'bearer'

const AUTH_MODE: AuthMode =
  import.meta.env.VITE_AUTH_MODE === 'bearer'
    ? 'bearer'
    : 'cookie'

let sessionToken: string | null = null

export function getAuthMode(): AuthMode {
  return AUTH_MODE
}

export function getSessionToken(): string | null {
  return sessionToken
}

export function setSessionToken(token: string): void {
  sessionToken = token
}

export function clearSessionToken(): void {
  sessionToken = null
}