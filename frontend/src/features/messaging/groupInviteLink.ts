export function createGroupInviteLink(
  conversationId: string,
): string {
  const url = new URL(window.location.href)

  url.search = ''
  url.hash = ''
  url.searchParams.set('join', conversationId)

  return url.toString()
}

export function readGroupInviteLink(): string | null {
  const url = new URL(window.location.href)
  const id = url.searchParams.get('join')

  if (!id) return null

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

  return uuidPattern.test(id) ? id : null
}

export function clearGroupInviteLink() {
  const url = new URL(window.location.href)

  url.searchParams.delete('join')

  window.history.replaceState(
    window.history.state,
    '',
    url.toString(),
  )
}
