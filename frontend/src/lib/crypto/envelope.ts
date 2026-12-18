import type { Route } from '../../types/content'
import { apiRequest } from '../api/client'
import { getServerUrl } from '../config/server'
import type { EncryptedEvent, Envelope, Message, SendMessagePayload } from '../../types/message'

import { checkProtocol, maxContentBytes, pack, unpack } from './compression'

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
  const result = await apiRequest<{ user_id: string; key_id: string; key: string; socket_protocol: number }>(
    '/auth/chat-key', { method: 'POST', signal, cache: 'no-store', redirect: 'error' },
  )
  if (result.user_id !== account) throw new Error('账号已变更')
  await checkProtocol(result.socket_protocol)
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

function params(key: ChatKey, iv: Uint8Array<ArrayBuffer>, cid: string, mid: string, sender: string, version: number, route: Route) {
  return {
    name: 'AES-GCM', iv, tagLength: 128,
    additionalData: encoder.encode(JSON.stringify(version !== 1
      ? [version, key.id, cid, mid, sender, route.operation ?? 'message.create',
        route.target_message_id ?? null, route.revision ?? 0, route.source_action_id ?? null, route.closed ?? false]
      : [1, key.id, cid, mid, sender])),
  }
}

export async function encrypt(account: string, payload: SendMessagePayload): Promise<Envelope> {
  const key = keyFor(account)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = encoder.encode(JSON.stringify({
    version: 1, operation: payload.operation ?? 'message.create', type: payload.type ?? 'text',
    content: payload.content, ui: payload.ui, mode: payload.mode,
    action: payload.action, feedback: payload.feedback,
  }))
  const plaintext = await pack(body)
  const version = plaintext === body ? 2 : 3
  const ciphertext = await crypto.subtle.encrypt(
    params(key, iv, payload.conversation_id, payload.client_message_id, account, version, payload), key.key, plaintext,
  )
  return {
    protocol_version: version, key_id: key.id, nonce: encode(iv),
    ciphertext: encode(new Uint8Array(ciphertext)),
  }
}

export async function decrypt(account: string, event: EncryptedEvent): Promise<Message> {
  const key = keyFor(account)
  const { envelope, ...metadata } = event
  if (![1, 2, 3].includes(envelope.protocol_version) || envelope.key_id !== key.id ||
      envelope.ciphertext.length > 43692) throw new Error('消息版本或密钥不匹配')
  const iv = decode(envelope.nonce)
  if (iv.length !== 12) throw new Error('无效的消息参数')
  const bytes = await crypto.subtle.decrypt(
    params(key, iv, event.conversation_id, event.client_message_id, event.sender_id, envelope.protocol_version, event),
    key.key, decode(envelope.ciphertext),
  )
  const invalid: Message = { ...metadata, type: 'text', content: '无效消息', invalid: true }
  let body
  try {
    const plain = envelope.protocol_version === 3 ? await unpack(bytes) : bytes
    if (envelope.protocol_version !== 1 && plain.byteLength > maxContentBytes) return invalid
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain))
  } catch {
    return invalid
  }
  if (typeof body?.content !== 'string' || !body.content.trim() || body.content.length > 4096) return invalid
  if (envelope.protocol_version === 1 && body.type !== 'text') return invalid
  if (envelope.protocol_version !== 1 && (body.version !== 1 ||
      body.operation !== (event.operation ?? 'message.create'))) return invalid
  const message = { ...metadata, content: body.content, reliable: true }
  if (!event.target_message_id && (body.type === 'text' || body.type === 'rich_text')) {
    return { ...message, type: body.type }
  }
  if (body.type !== 'a2ui') return invalid
  // A failed chunk load is transient. Never convert it into a terminal ACK.
  const { operationBody, normalize } = await import('../a2ui/runtime')
  if (event.target_message_id) {
    try {
      return { ...message, ...operationBody(event.operation, body) }
    } catch {
      return invalid
    }
  }
  if (!body.ui || typeof body.ui !== 'object') return invalid
  try {
    return { ...message, type: 'a2ui', ui: normalize(body.ui) }
  } catch {
    return { ...message, type: 'a2ui', ui: { version: 'unsupported', messages: [], degraded: true } }
  }
}
