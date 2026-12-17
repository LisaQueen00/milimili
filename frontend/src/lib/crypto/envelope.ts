import { apiRequest } from '../api/client'
import { getServerUrl } from '../config/server'
import type { EncryptedEvent, Envelope, Message, SendMessagePayload } from '../../types/message'

interface ChatKey {
  account: string
  server: string
  id: string
  key: CryptoKey
}

let current: ChatKey | undefined
const encoder = new TextEncoder()

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0))
  if (encode(bytes) !== value) throw new Error('无效的编码')
  return bytes
}

export function activeAccount() {
  return current?.account
}

export function clearKey() {
  current = undefined
}

export async function prepareKey(account: string, signal: AbortSignal) {
  if (!window.isSecureContext || !crypto.subtle) throw new Error('需要安全连接')
  const server = getServerUrl()
  const result = await apiRequest<{ user_id: string; key_id: string; key: string }>(
    '/auth/chat-key', { method: 'POST', signal, cache: 'no-store', redirect: 'error' },
  )
  if (result.user_id !== account) throw new Error('账号已变更')
  const bytes = decode(result.key)
  try {
    if (bytes.length !== 32) throw new Error('密钥不可用')
    const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
    if (!signal.aborted) current = { account, server, key, id: result.key_id }
  } finally {
    bytes.fill(0)
  }
}

function keyFor(account: string): ChatKey {
  if (!current || current.server !== getServerUrl() || current.account !== account) {
    throw new Error('请重新登录')
  }
  return current
}

// UUIDv7 timestamp lets the server refuse stale requests after metadata expires.
export function clientId(): string {
  const id = crypto.randomUUID()
  const time = Date.now().toString(16).padStart(12, '0')
  return time.slice(0, 8) + '-' + time.slice(8) + '-7' + id.slice(15)
}

function params(key: ChatKey, iv: Uint8Array<ArrayBuffer>, cid: string, mid: string, sender: string) {
  return {
    name: 'AES-GCM', iv, tagLength: 128,
    additionalData: encoder.encode(JSON.stringify([1, key.id, cid, mid, sender])),
  }
}

export async function encrypt(account: string, payload: SendMessagePayload): Promise<Envelope> {
  const key = keyFor(account)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = encoder.encode(JSON.stringify({ type: 'text', content: payload.content }))
  const ciphertext = await crypto.subtle.encrypt(
    params(key, iv, payload.conversation_id, payload.client_message_id, account), key.key, body,
  )
  return {
    protocol_version: 1, key_id: key.id, nonce: encode(iv),
    ciphertext: encode(new Uint8Array(ciphertext)),
  }
}

export async function decrypt(account: string, event: EncryptedEvent): Promise<Message> {
  const key = keyFor(account)
  const { envelope, ...metadata } = event
  if (envelope.protocol_version !== 1 || envelope.key_id !== key.id ||
      envelope.ciphertext.length > 43692) throw new Error('消息版本或密钥不匹配')
  const iv = decode(envelope.nonce)
  if (iv.length !== 12) throw new Error('无效的消息参数')
  const bytes = await crypto.subtle.decrypt(
    params(key, iv, event.conversation_id, event.client_message_id, event.sender_id),
    key.key, decode(envelope.ciphertext),
  )
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (body?.type !== 'text' || typeof body.content !== 'string' ||
      !body.content.trim() || body.content.length > 4096) throw new Error('无效的消息内容')
  return { ...metadata, type: 'text', content: body.content, reliable: true }
}
