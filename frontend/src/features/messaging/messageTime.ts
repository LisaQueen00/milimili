export function formatMessageTime(value: string): string {
  return new Date(value).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function messageDateKey(value: string): string {
  const date = new Date(value)

  return [
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
  ].join('-')
}

export function formatMessageDate(value: string): string {
  const date = new Date(value)
  const today = new Date()
  const yesterday = new Date(today)

  yesterday.setDate(yesterday.getDate() - 1)

  const key = messageDateKey(value)

  if (key === messageDateKey(today.toISOString())) {
    return '今天'
  }

  if (key === messageDateKey(yesterday.toISOString())) {
    return '昨天'
  }

  return date.toLocaleDateString('zh-CN', {
    year: date.getFullYear() === today.getFullYear()
      ? undefined
      : 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

export function formatConversationTime(value: string): string {
  const date = new Date(value)
  const today = new Date()
  const yesterday = new Date(today)

  yesterday.setDate(yesterday.getDate() - 1)

  const key = messageDateKey(value)

  if (key === messageDateKey(today.toISOString())) {
    return formatMessageTime(value)
  }

  if (key === messageDateKey(yesterday.toISOString())) {
    return '昨天'
  }

  return date.toLocaleDateString('zh-CN', {
    year: date.getFullYear() === today.getFullYear()
      ? undefined
      : 'numeric',
    month: 'numeric',
    day: 'numeric',
  })
}
