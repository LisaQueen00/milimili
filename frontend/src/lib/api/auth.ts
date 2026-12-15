import { apiRequest } from './client'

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

export function login(data: LoginRequest) {
  return apiRequest<AuthUser>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function getCurrentUser() {
  return apiRequest<AuthUser>('/auth/me')
}

export function logout() {
  return apiRequest<{ message: string }>('/auth/logout', {
    method: 'POST',
  })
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
