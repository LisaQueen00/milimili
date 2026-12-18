export const socketProtocol = import.meta.env.VITE_RESOURCES === '1' ? 4 : 3
export const maxContentBytes = 30720
const headerSize = 3
const gzip = 1

export class ProtocolError extends Error {}

// Both envelope versions have equal JSON overhead. Include GCM tag and Base64 padding.
function encodedSize(length: number) {
  return 4 * Math.ceil((length + 16) / 3)
}

export async function pack(body: Uint8Array<ArrayBuffer>) {
  const length = body.length
  if (length > maxContentBytes) throw Error('内容过大')
  if (length < 512 || typeof CompressionStream === 'undefined') return body
  try {
    const stream = new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))
    const compressed = await new Response(stream).arrayBuffer()
    const size = headerSize + compressed.byteLength
    const minimum = Math.max(64, Math.ceil(length / 10))
    if (length - size < minimum || encodedSize(length) - encodedSize(size) < minimum) return body
    const result = new Uint8Array(size)
    result[0] = gzip
    new DataView(result.buffer).setUint16(1, length)
    result.set(new Uint8Array(compressed), headerSize)
    return result
  } catch {
    return body
  }
}

async function inflate(input: Uint8Array<ArrayBuffer>, length: number) {
  const output = new Uint8Array(length)
  const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  let offset = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.length > length - offset) {
        await reader.cancel()
        throw Error('解压超限')
      }
      output.set(value, offset)
      offset += value.length
    }
  } finally {
    reader.releaseLock()
  }
  if (offset !== length) throw Error('解压长度不符')
  return output
}

export function unpack(bytes: ArrayBuffer) {
  const header = new DataView(bytes)
  const length = header.getUint16(1)
  if (header.getUint8(0) !== gzip || !length || length > maxContentBytes ||
      bytes.byteLength <= headerSize || bytes.byteLength >= length) throw Error('压缩头无效')
  return inflate(new Uint8Array(bytes, headerSize), length)
}

export async function checkProtocol(version: unknown) {
  if (version !== socketProtocol) throw new ProtocolError('消息协议不兼容，请配套升级服务器和客户端')
  const empty = Uint8Array.of(31, 139, 8, 0, 0, 0, 0, 0, 0, 3, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0)
  try {
    await inflate(empty, 0)
    for (const suffix of [[1], empty]) {
      if (await inflate(Uint8Array.of(...empty, ...suffix), 0).then(() => true, () => false)) {
        throw Error('不支持严格校验')
      }
    }
  } catch {
    throw new ProtocolError('当前运行环境缺少严格 gzip 解压支持，请升级系统或 WebView')
  }
}
