import { invoke } from '@tauri-apps/api/core'
import { getServerUrl } from '../config/server'
import { apiRequest } from './client'
import {
  setSessionToken,
  clearSessionToken,
} from '../auth/session'

import { getClientDevice, installationId } from '../platform/device'

export interface AuthUser {
  id: string
  username: string
  display_name: string
  role: string
}

export interface LoginRequest {
  username: string
  password: string
}

interface TokenLoginResponse extends AuthUser {
  token: string
  token_type: 'Bearer'
}

export async function login(
  data: LoginRequest,
): Promise<AuthUser> {
  const result = await apiRequest<TokenLoginResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      ...data,
      ...getClientDevice(),
      client_key: await invoke<string>('client_public_key',{server:getServerUrl()}),
      installation_id: await installationId(),
      auth_mode: 'bearer',
    }),
  })

  if (typeof result.token !== 'string' || !result.token || result.token_type !== 'Bearer') {
    throw new Error('Invalid login token response')
  }
  await setSessionToken(result.token)

  return {
    id: result.id,
    username: result.username,
    display_name: result.display_name,
    role: result.role,
  }
}

export function getCurrentUser() {
  return apiRequest<AuthUser>('/auth/me')
}

export async function logout() {
  const result = await apiRequest<{ message: string }>(
    '/auth/logout',
    {
      method: 'POST',
    },
  )

  await clearSessionToken()

  return result
}
export interface SessionInfo {
  id: string
  client_type: string
  device_name: string | null
  user_agent: string | null
  created_at: string
  last_active_at: string
  expires_at: string
  is_current: boolean
}

export function listSessions() {
  return apiRequest<SessionInfo[]>('/auth/sessions')
}

export function revokeSession(sessionId: string) {
  return apiRequest<{ message: string }>(
    `/auth/sessions/${sessionId}`,
    { method: 'DELETE' },
  )
}
