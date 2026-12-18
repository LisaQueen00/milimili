import { isTauri } from '@tauri-apps/api/core'
import { TransferLab } from '../features/messaging/TransferLab'
import {
  prepareMessageSound,
  playMessageSound,
} from '../lib/notifications/sound'
import { formatConversationTime } from '../features/messaging/messageTime'
import { EyeOff } from 'lucide-react'
import { Trash2 } from 'lucide-react'
import {
  createGroupInviteLink,
  readGroupInviteLink,
  clearGroupInviteLink,
} from '../features/messaging/groupInviteLink'
import { GroupInvite } from '../features/messaging/GroupInvite'
import {
  requestNotificationPermission,
  notifyMessage,
  getNotificationPermissionError,
} from '../lib/notifications'
import type { Message } from '../types/message'
import { useEffect, useRef, useState } from 'react'
import { totalUnread } from '../features/messaging/unread'
import { useLocalPreference } from '../lib/storage/useLocalPreference'
import {
  ArrowLeft,
  BellOff,
  ContactRound,
  MessageCircle,
  MessagesSquare,
  Pin,
  Settings as Gear,
  SquarePen,
  X,
} from 'lucide-react'

import { AppShell } from './AppShell'
import { Avatar } from '../components/Avatar'
import {
  Button,
  IconButton,
  NavigationItem,
  ListItem,
  Header,
  Input,
} from '../components/ui'

import { Contacts, Picker, Profile } from '../features/contacts/Contacts'
import { useContacts } from '../features/contacts/useContacts'
import { matchesContact } from '../features/contacts/utils'
import { SearchResults } from '../features/messaging/SearchResults'
import { Thread, type Draft } from '../features/messaging/Thread'
import { useConversations } from '../features/messaging/useConversations'
import { Settings, Category } from '../features/settings/Settings'

import {
  createDirectConversation,
  createGroupConversation,
  addGroupMember,
  removeGroupMember,
  leaveGroup,
  dissolveGroup,
  joinGroup,
} from '../lib/api/conversations'

import { readTheme, saveTheme } from '../styles/themes'
import type { AuthUser } from '../lib/api/auth'
import type { ConversationView } from '../types/conversation'

import { useRealtime } from '../features/messaging/useRealtime'
import { useMessages } from '../features/messaging/useMessages'
import { toMessageViews } from '../features/messaging/messageView'
import { ConnectionIndicator } from '../features/messaging/ConnectionIndicator'

const tabs = ['消息', '联系人', '设置']

export default function MilimiliApp({
  user,
  onLogout,
}: {
  user: AuthUser
  onLogout: () => Promise<void>
}) {
  const [theme, setTheme] = useState(readTheme)
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState(false)
  const [width, setWidth] = useState(308)
  const [query, setQuery] = useState('')
  const [jump, setJump] = useState<{
    messageKey: string
    query: string
  } | null>(null)

  const [searchRevision, setSearchRevision] = useState(0)
  const [category, setCategory] = useState(0)

  const contactState = useContacts()
  const conversationState = useConversations(user.id)
  const { conversations, reload } = conversationState

  const [id, setId] = useState<string | null>(null)

  const [desktop, setDesktop] = useState(
    () => matchMedia('(min-width: 768px)').matches,
  )

  useEffect(() => {
    const media = matchMedia('(min-width: 768px)')

    function update() {
      setDesktop(media.matches)
    }

    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const activeConversationId =
    page === 0 && (desktop || open) ? id : null

  const messageState = useMessages(
    user.id,
    activeConversationId,
    handleMessageNotification,
  )

  const realtime = useRealtime(user.id)
  const [person, setPerson] = useState<string | null>(null)

  const chat = conversations.find((c) => c.id === id)
  const contact = contactState.contacts.find((c) => c.id === person)

  const [drafts, setDrafts, draftsState] =
    useLocalPreference<Record<string, Draft>>(user.id, 'drafts', {})
  const [blocked, setBlocked, blockedState] =
    useLocalPreference<Record<string, boolean>>(user.id, 'blocked', {})
  const [muted, setMuted, mutedState] =
    useLocalPreference<Record<string, boolean>>(user.id, 'muted', {})
  const [pinned, setPinned, pinnedState] =
    useLocalPreference<Record<string, boolean>>(user.id, 'pinned', {})
  const [mutedRooms, setMutedRooms, mutedRoomsState] =
    useLocalPreference<Record<string, boolean>>(user.id, 'mutedRooms', {})

  const [hiddenRooms, setHiddenRooms, hiddenRoomsState] =
    useLocalPreference<Record<string, boolean>>(
      user.id, 'hiddenRooms', {},
    )

  const [flags, setFlags, flagsState] = useLocalPreference(user.id, 'flags', [
    true,
    true,
    true,
    false,
    false,
    true,
    false,
  ])

  const picker = useRef<HTMLDialogElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [picking, setPicking] = useState(false)

  const [members, setMembers] = useState<string[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [inviting, setInviting] = useState(false)
  const [actionError, setActionError] = useState('')

  const [menu, setMenu] = useState<{
    x: number
    y: number
    room: ConversationView
  } | null>(null)

  useEffect(() => {
    function prepare() {
      void prepareMessageSound()
    }

    window.addEventListener('pointerdown', prepare)
    window.addEventListener('keydown', prepare)

    return () => {
      window.removeEventListener('pointerdown', prepare)
      window.removeEventListener('keydown', prepare)
    }
  }, [])

  function handleMessageNotification(message: Message) {
    setHiddenRooms((previous) => {
      if (!previous[message.conversation_id]) return previous

      const updated = { ...previous }
      delete updated[message.conversation_id]
      return updated
    })

    if (
      !flagsState.ready ||
      !mutedRoomsState.ready ||
      !mutedState.ready
    ) {
      return
    }

    if (mutedRooms[message.conversation_id]) return

    const room = conversations.find(
      (item) => item.id === message.conversation_id,
    )

    if (!room || isMuted(room)) return

    if (flags[1]) {
      playMessageSound()
    }

    if (!flags[0]) return

    const senderName = room.members.find(
      (member) => member.user_id === message.sender_id,
    )?.display_name ?? '成员'

    const title = room.type === 'group'
      ? room.displayName
      : senderName

    notifyMessage(
      title,
      room.type === 'group'
        ? `${senderName}: ${message.content}`
        : message.content,
    )
  }

  async function togglePreference(index: number) {
    if (index === 0 && !flags[0]) {
      try {
        const permission = await requestNotificationPermission()

        if (permission !== 'granted') {
          setActionError(
            getNotificationPermissionError(permission),
          )
          return
        }
      } catch (error) {
        console.warn('Notification permission failed:', error)
        setActionError('无法获取浏览器通知权限')
        return
      }
    }

    setActionError('')

    setFlags((previous) =>
      previous.map((value, i) =>
        i === index ? !value : value,
      ),
    )
  }

  function isMuted(room: ConversationView) {
    if (mutedRooms[room.id]) return true

    if (room.type !== 'direct') return false

    const peer = room.members.find(
      (member) => member.user_id !== user.id,
    )

    return !!(peer && muted[peer.user_id])
  }

  const effectiveMuted = Object.fromEntries(
    conversations.map((room) => [room.id, isMuted(room)]),
  )

  const accessibleUnread = Object.fromEntries(
    conversations.map((room) => [
      room.id,
      messageState.unread[room.id] ?? 0,
    ]),
  )

  const unreadCount = totalUnread(
    accessibleUnread,
    effectiveMuted,
  )

  const activeUnread = activeConversationId
    ? messageState.unread[activeConversationId] ?? 0
    : 0

  const markReadRef = useRef(messageState.markRead)
  const previousAccessibleIds = useRef<Set<string> | null>(null)

  useEffect(() => {
    markReadRef.current = messageState.markRead
  }, [messageState.markRead])

  useEffect(() => {
    if (!activeConversationId || !activeUnread) return

    function clearIfViewing() {
      if (
        document.visibilityState === 'visible' &&
        document.hasFocus() &&
        activeConversationId
      ) {
        void markReadRef.current(activeConversationId)
      }
    }

    clearIfViewing()

    window.addEventListener('focus', clearIfViewing)
    document.addEventListener('visibilitychange', clearIfViewing)

    return () => {
      window.removeEventListener('focus', clearIfViewing)
      document.removeEventListener(
        'visibilitychange',
        clearIfViewing,
      )
    }
  }, [activeConversationId, activeUnread])

  useEffect(() => {
    if (conversationState.loading || conversationState.error) {
      return
    }

    const accessibleIds = new Set(
      conversations.map((room) => room.id),
    )

    const previous = previousAccessibleIds.current
    previousAccessibleIds.current = accessibleIds

    if (previous) {
      for (const conversationId of previous) {
        if (!accessibleIds.has(conversationId)) {
          void markReadRef.current(conversationId)
        }
      }
    }
  }, [
    conversationState.loading,
    conversationState.error,
    conversations,
  ])

  const [previousConversations, setPreviousConversations] =
    useState<ConversationView[] | null>(null)

  if (
    !conversationState.loading &&
    !conversationState.error &&
    previousConversations !== conversations
  ) {
    setPreviousConversations(conversations)

    if (
      id &&
      previousConversations?.some((room) => room.id === id) &&
      !conversations.some((room) => room.id === id)
    ) {
      setId(null)
      setDetail(false)
      setInviting(false)

      if (page === 0) {
        setOpen(false)
      }
    }
  }

  const [pendingInvite, setPendingInvite] = useState(
    readGroupInviteLink,
  )
  const [joining, setJoining] = useState(false)
  const [inviteError, setInviteError] = useState('')

  async function acceptInvite() {
    if (!pendingInvite || joining) return

    setJoining(true)
    setInviteError('')

    try {
      await joinGroup(pendingInvite)

      const conversationId = pendingInvite

      clearGroupInviteLink()
      setPendingInvite(null)

      reload()
      enter(conversationId)
    } catch {
      setInviteError('无法加入群聊，群聊可能已解散或不可用')
    } finally {
      setJoining(false)
    }
  }

  function cancelInvite() {
    if (joining) return

    clearGroupInviteLink()
    setPendingInvite(null)
    setInviteError('')
  }

  const preferenceStates = [
    hiddenRoomsState,
    draftsState,
    blockedState,
    mutedState,
    pinnedState,
    mutedRoomsState,
    flagsState,
  ]

  const preferenceError =
    preferenceStates.find((state) => state.error)?.error

  const preferencesReady =
    preferenceStates.every((state) => state.ready)

  function getMessages(conversationId: string) {
    return toMessageViews(
      conversationId,
      user.id,
      messageState.messages[conversationId] ?? [],
      messageState.outgoing,
      messageState.deliveries,
    )
  }

  async function copyGroupInvite(room: ConversationView) {
    if (room.type !== 'group') return

    try {
      await navigator.clipboard.writeText(
        createGroupInviteLink(room.id),
      )

      window.alert('邀请链接已复制')
    } catch {
      setActionError('无法复制邀请链接')
    }
  }

  async function exitGroup(room: ConversationView) {
    if (busy || room.type !== 'group') return

    const creator = room.created_by === user.id

    const confirmed = window.confirm(
      creator
        ? `确定解散「${room.displayName}」吗？解散后所有成员都将无法继续在群内发送消息。`
        : `确定退出「${room.displayName}」吗？`,
    )

    if (!confirmed) return

    setBusy(true)
    setActionError('')

    try {
      if (creator) {
        await dissolveGroup(room.id)
      } else {
        await leaveGroup(room.id)
      }

      setId(null)
      setDetail(false)
      setInviting(false)
      setOpen(false)
      reload()
    } catch {
      setActionError(
        creator
          ? '无法解散群聊，请稍后重试'
          : '无法退出群聊，请稍后重试',
      )
    } finally {
      setBusy(false)
    }
  }

  async function kickMember(
    room: ConversationView,
    memberId: string,
    memberName: string,
  ) {
    if (
      busy ||
      room.type !== 'group' ||
      room.created_by !== user.id ||
      memberId === user.id
    ) {
      return
    }

    if (!window.confirm(`确定将 ${memberName} 移出群聊吗？`)) {
      return
    }

    setBusy(true)
    setActionError('')

    try {
      await removeGroupMember(room.id, memberId)
      reload()
    } catch {
      setActionError('无法移除群成员，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  function navigate(i: number, show = false) {
    setInviting(false)
    setJump(null)
    setPage(i)
    setOpen(show)
    setQuery('')
    setDetail(false)
    setMenu(null)
  }

  function enter(key: string, messageKey?: string) {
    setHiddenRooms((previous) => {
      if (!previous[key]) return previous

      const updated = { ...previous }
      delete updated[key]
      return updated
    })

    setId(key)
    navigate(0, true)
    setSearchRevision((value) => value + 1)

    if (messageKey) {
      setJump({
        messageKey,
        query: query.trim(),
      })
    }
  }

  function profile(key: string) {
    setPerson(key)
    navigate(1, true)
  }

  async function startDirect(targetUserId: string) {
    if (busy) return

    setBusy(true)
    setActionError('')

    try {
      const conversation =
        await createDirectConversation(targetUserId)

      picker.current?.close()
      reload()
      enter(conversation.id)
    } catch {
      setActionError('无法创建私聊，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  function create() {
    if (busy) return

    picker.current?.close()
    setMembers([])
    setName('')
    setActionError('')
    dialog.current?.showModal()
  }

  async function submitGroup() {
    if (busy || !name.trim() || members.length < 2) return

    setBusy(true)
    setActionError('')

    let conversationId: string | undefined

    try {
      const conversation =
        await createGroupConversation(name.trim())

      conversationId = conversation.id

      for (const memberId of members) {
        await addGroupMember(conversation.id, memberId)
      }

      dialog.current?.close()
      reload()
      enter(conversation.id)
    } catch {
      if (conversationId) {
        dialog.current?.close()
        reload()
        enter(conversationId)
        setActionError('群聊已创建，但未能添加全部成员')
      } else {
        setActionError('创建群聊失败，请稍后重试')
      }
    } finally {
      setBusy(false)
    }
  }

  async function clearRoomHistory(room: ConversationView) {
    setMenu(null)

    const confirmed = window.confirm(
      `确定清空「${room.displayName}」在当前设备上的聊天记录吗？此操作无法撤销，不影响其他设备及群成员。`,
    )

    if (!confirmed) return

    setActionError('')

    const success = await messageState.clearHistory(room.id)

    if (!success) {
      setActionError('清空聊天记录失败，请稍后重试')
    }
  }

  function hideRoom(room: ConversationView) {
    setHiddenRooms((previous) => ({
      ...previous,
      [room.id]: true,
    }))

    setMenu(null)

    if (id === room.id) {
      setId(null)
      setDetail(false)
      setOpen(false)
    }
  }

  function options(room: ConversationView) {
    return (
      <>
        <ListItem
          onClick={() => {
            setPinned((prev) => ({
              ...prev,
              [room.id]: !prev[room.id],
            }))
            setMenu(null)
          }}
        >
          <Pin />
          {pinned[room.id] ? '取消置顶' : '置顶会话'}
        </ListItem>

        <ListItem
          onClick={() => {
            setMutedRooms((prev) => ({
              ...prev,
              [room.id]: !prev[room.id],
            }))
            setMenu(null)
          }}
        >
          <BellOff />
          {mutedRooms[room.id] ? '恢复通知' : '消息免打扰'}
        </ListItem>

        <ListItem onClick={() => hideRoom(room)}>
          <EyeOff />
          隐藏会话
        </ListItem>

        <ListItem
          onClick={() => void clearRoomHistory(room)}
        >
          <Trash2 className="text-error" />
          <span className="text-error">清空聊天记录</span>
        </ListItem>
      </>
    )
  }

  const latestMessages = Object.fromEntries(
    conversations.map((room) => [
      room.id,
      getMessages(room.id).at(-1),
    ]),
  )

  function activityTime(room: ConversationView) {
    return Date.parse(
      latestMessages[room.id]?.createdAt ?? room.created_at,
    )
  }

  const visible = conversations.filter(
    (room) => !hiddenRooms[room.id],
  ).sort(
    (a, b) =>
      Number(!!pinned[b.id]) - Number(!!pinned[a.id]) ||
      activityTime(b) - activityTime(a),
  )

  if (!preferencesReady) {
    return (
      <div
        data-theme={theme}
        className="flex min-h-dvh items-center justify-center bg-background text-muted"
      >
        {preferenceError || '正在恢复本地配置…'}
      </div>
    )
  }

  return (
    <AppShell
      theme={theme}
      largeMessages={flags[3]}
      mainSurface={page !== 0}
      mobileOpen={open}
      sidebarWidth={width}
      onSidebarWidthChange={setWidth}
      onClick={() => setMenu(null)}
      onKeyDown={(e) => {
        if (
          e.key === 'Escape' &&
          !dialog.current?.open &&
          !picker.current?.open
        ) {
          if (menu) setMenu(null)
          else setDetail(false)
        }
      }}

      navigation={
        <>
          <div
            className="mb-4 hidden size-10 place-items-center rounded-lg bg-primary text-on-primary desktop:grid"
            title="milimili"
          >
            <MessagesSquare />
          </div>

          {[MessageCircle, ContactRound, Gear].map((Icon, i) => (
            <NavigationItem
              label={tabs[i]}
              key={i}
              aria-current={page === i}
              onClick={() => navigate(i)}
            >
              <Icon />
              {i === 0 && unreadCount > 0 && (
                <em className="absolute -top-1 right-0 min-w-4 rounded-full bg-error px-1 text-center text-xs text-on-error not-italic">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </em>
              )}
            </NavigationItem>
          ))}

          <IconButton
            className="mt-auto max-desktop:hidden"
            title="我的资料"
            onClick={() => {
              setCategory(0)
              navigate(2, true)
            }}
          >
            <Avatar userId={user.id} size={38} />
          </IconButton>
        </>
      }

      sidebar={
        <>
          <Header>
            <h1 className="mr-auto pl-2 text-xl">{tabs[page]}</h1>

            {page === 0 && (
              <IconButton
                title="新建聊天"
                disabled={busy}
                onClick={() => {
                  setActionError('')
                  setPicking(true)
                  picker.current?.showModal()
                }}
              >
                <SquarePen />
              </IconButton>
            )}
          </Header>

          {page === 0 && (
            <ConnectionIndicator {...realtime} />
          )}

          {page !== 2 && (
            <div className="mx-4 mb-3">
              <Input
                search
                type="search"
                placeholder={page ? '搜索联系人' : '搜索会话或消息'}
                value={query}
                onChange={(e) => {
                  const value = e.target.value
                  setQuery(value)

                  if (
                    page === 1 &&
                    person !== null &&
                    (!contact || !matchesContact(contact, value))
                  ) {
                    setPerson(null)
                  }
                }}
              />
            </div>
          )}

          <div
            className="space-y-1 overflow-auto px-2.5 pb-4"
            key={page}
          >
            {page === 0 && (
              <>
                {conversationState.loading ? (
                  <p className="py-6 text-center text-sm text-muted">
                    正在加载会话…
                  </p>
                ) : conversationState.error ? (
                  <div className="space-y-3 py-6 text-center">
                    <p className="text-sm text-error">
                      {conversationState.error}
                    </p>
                    <Button onClick={reload}>重试</Button>
                  </div>
                ) : query.trim() ? (
                  <SearchResults
                    rooms={conversations}
                    getMessages={getMessages}
                    query={query.trim()}
                    enter={enter}
                  />
                ) : (
                  <>
                    {visible.map((c) => (
                      <ListItem
                        className={flags[4] ? 'h-16' : 'h-[74px]'}
                        key={c.id}
                        aria-current={id === c.id}
                        onClick={() => enter(c.id)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setMenu({
                            room: c,
                            x: Math.min(innerWidth - 180, e.clientX),
                            y: Math.min(innerHeight - 212, e.clientY),
                          })
                        }}
                      >
                        <Avatar userId={c.avatarId} size={46} />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <b className="truncate font-semibold">
                              {c.displayName}
                            </b>
                            {effectiveMuted[c.id] && (
                              <BellOff className="size-3.5! shrink-0 text-muted" />
                            )}

                            {latestMessages[c.id] && (
                              <time
                                className="ml-auto shrink-0 text-xs font-normal text-muted"
                                dateTime={latestMessages[c.id]?.createdAt}
                              >
                                {formatConversationTime(
                                  latestMessages[c.id]!.createdAt,
                                )}
                              </time>
                            )}
                          </div>

                          <div className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
                            <span className="min-w-0 flex-1 truncate">
                              {drafts[c.id]?.text.trim() ? (
                                <>
                                  <span className="text-error">草稿：</span>
                                  {drafts[c.id].text}
                                </>
                              ) : (
                                latestMessages[c.id]
                                  ? flags[2]
                                    ? latestMessages[c.id]?.content
                                    : '消息内容已隐藏'
                                  : '暂无消息'
                              )}
                            </span>

                            {pinned[c.id] && (
                              <Pin className="size-4! shrink-0 rotate-35 fill-current" />
                            )}
                            {messageState.unread[c.id] ? (
                              <em
                                className={`min-w-5 shrink-0 rounded-full px-1 text-center text-xs leading-5 not-italic text-on-primary ${effectiveMuted[c.id]
                                    ? 'bg-muted'
                                    : 'bg-primary'
                                  }`}
                              >
                                {messageState.unread[c.id] > 99
                                  ? '99+'
                                  : messageState.unread[c.id]}
                              </em>
                            ) : null}
                          </div>
                        </div>
                      </ListItem>
                    ))}

                    {!visible.length && (
                      <p className="py-8 text-center text-sm text-muted">
                        暂无会话，点击右上角开始聊天
                      </p>
                    )}
                  </>
                )}
              </>
            )}

            {page === 1 && (
              <Contacts
                {...contactState}
                select={(key) => {
                  setPerson(key)
                  setOpen(true)
                }}
                create={create}
                query={query}
                selected={person}
              />
            )}

            {page === 2 &&
              Array.from({ length: 6 }, (_, i) => (
                <ListItem
                  key={i}
                  aria-current={category === i}
                  onClick={() => {
                    setCategory(i)
                    setOpen(true)
                  }}
                >
                  <Category index={i} />
                </ListItem>
              ))}
          </div>
        </>
      }

      children={
        <>
          {preferenceError && (
            <p role="alert" className="bg-surface px-4 py-2 text-sm text-error">
              {preferenceError}
            </p>
          )}

          {messageState.storageError && (
            <p
              role="alert"
              className="bg-surface px-4 py-2 text-sm text-error"
            >
              {messageState.storageError}
            </p>
          )}

          {actionError && (
            <div className="flex items-center gap-2 bg-surface px-4 py-2 text-sm text-error">
              <span role="alert" className="flex-1">
                {actionError}
              </span>
              <IconButton
                title="关闭提示"
                onClick={() => setActionError('')}
              >
                <X />
              </IconButton>
            </div>
          )}

          {page === 0 ? (
            chat ? (
              <>
              {import.meta.env.DEV && import.meta.env.VITE_RESOURCES === '1' && isTauri() &&
                <TransferLab key={user.id + chat.id} account={user.id} conversation={chat.id} />}
              <Thread
                account={user.id}
                key={`${chat.id}-${searchRevision}`}
                jump={jump}
                chat={chat}
                messages={getMessages(chat.id)}
                connected={realtime.status === 'connected'}
                send={(content) => messageState.send(chat.id, content)}
                retry={messageState.retry}
                back={() => setOpen(false)}
                details={() => setDetail(!detail)}
                draft={drafts[chat.id] ?? { text: '' }}
                edit={(value) =>
                  setDrafts((prev) => ({
                    ...prev,
                    [chat.id]: value,
                  }))
                }
              />
              </>
            ) : (
              <>
                <Header>
                  <IconButton
                    className="desktop:hidden"
                    title="返回"
                    onClick={() => setOpen(false)}
                  >
                    <ArrowLeft />
                  </IconButton>
                </Header>

                <div className="m-auto text-center text-muted">
                  {conversationState.loading
                    ? '正在加载会话…'
                    : conversationState.error
                      ? '会话加载失败，请重试'
                      : '请选择一个会话开始聊天'}
                </div>
              </>
            )
          ) : (
            <>
              <Header>
                <IconButton
                  className="desktop:hidden"
                  title="返回"
                  onClick={() => setOpen(false)}
                >
                  <ArrowLeft />
                </IconButton>

                {page === 1 ? '成员资料' : <Category index={category} />}
              </Header>

              {page === 1 ? (
                contact ? (
                  <Profile
                    contact={contact}
                    messagingReady={!busy}
                    send={() => void startDirect(contact.id)}
                    muted={!!muted[contact.id]}
                    mute={() =>
                      setMuted((prev) => ({
                        ...prev,
                        [contact.id]: !prev[contact.id],
                      }))
                    }
                    blocked={!!blocked[contact.id]}
                    block={() =>
                      setBlocked((prev) => ({
                        ...prev,
                        [contact.id]: !prev[contact.id],
                      }))
                    }
                  />
                ) : (
                  <p className="m-auto text-muted">
                    请选择联系人查看资料
                  </p>
                )
              ) : (
                <Settings
                  key={category}
                  user={user}
                  onLogout={onLogout}
                  theme={theme}
                  choose={(value) => {
                    setTheme(value)
                    saveTheme(value)
                  }}
                  index={category}
                  flags={flags}
                  toggle={(i) => void togglePreference(i)}
                />
              )}
            </>
          )}
        </>
      }

      details={
        detail && chat && page === 0 ? (
          <>
            <Header>
              <span className="mr-auto">会话详情</span>
              <IconButton
                title="关闭详情"
                onClick={() => {
                  setInviting(false)
                  setDetail(false)
                }}
              >
                <X />
              </IconButton>
            </Header>

            <div className="space-y-1 overflow-auto px-2.5 pb-4">
              <div className="flex justify-center py-3">
                <Avatar userId={chat.avatarId} size={72} />
              </div>

              <h2 className="pb-5 text-center text-lg font-semibold wrap-anywhere">
                {chat.displayName}
              </h2>

              {options(chat)}

              {chat.type === 'group' && (
                <ListItem
                  onClick={() => void copyGroupInvite(chat)}
                >
                  <span className="text-accent">
                    复制邀请链接
                  </span>
                </ListItem>
              )}

              {chat.type === 'group' && (
                inviting ? (
                  <GroupInvite
                    key={chat.id}
                    room={chat}
                    contacts={contactState.contacts}
                    onComplete={() => {
                      setInviting(false)
                      reload()
                    }}
                    onCancel={() => setInviting(false)}
                  />
                ) : (
                  <ListItem onClick={() => setInviting(true)}>
                    <span className="text-accent">
                      ＋ 邀请成员
                    </span>
                  </ListItem>
                )
              )}

              <p className="px-3 pt-5 text-sm text-muted">
                成员 · {chat.members.length}
              </p>

              {chat.members.map((member) => (
                <div
                  key={member.user_id}
                  className="flex items-center gap-1"
                >
                  <ListItem
                    className="min-w-0 flex-1"
                    onClick={() => {
                      if (member.user_id === user.id) {
                        setCategory(0)
                        navigate(2, true)
                      } else if (
                        contactState.contacts.some(
                          (c) => c.id === member.user_id,
                        )
                      ) {
                        profile(member.user_id)
                      }
                    }}
                  >
                    <Avatar userId={member.user_id} size={34} />
                    <span className="truncate">
                      {member.display_name}
                    </span>

                    {chat.type === 'group' &&
                      member.user_id === chat.created_by && (
                        <span className="ml-auto shrink-0 text-xs text-accent">
                          创建者
                        </span>
                      )}
                  </ListItem>

                  {chat.type === 'group' &&
                    chat.created_by === user.id &&
                    member.user_id !== user.id && (
                      <IconButton
                        title="移除成员"
                        disabled={busy}
                        onClick={() => void kickMember(
                          chat,
                          member.user_id,
                          member.display_name,
                        )}
                      >
                        <X className="text-error" />
                      </IconButton>
                    )}
                </div>
              ))}

              {chat.type === 'group' && (
                <div className="mt-5 border-t border-border pt-3">
                  <ListItem
                    disabled={busy}
                    onClick={() => void exitGroup(chat)}
                  >
                    <span className="w-full text-center font-medium text-error">
                      {chat.created_by === user.id
                        ? '解散群聊'
                        : '退出群聊'}
                    </span>
                  </ListItem>
                </div>
              )}
            </div>
          </>
        ) : undefined
      }

      overlays={
        <>
          {pendingInvite && (
            <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
              <section
                role="dialog"
                aria-modal="true"
                aria-label="群聊邀请"
                className="w-full max-w-sm space-y-4 rounded-xl bg-surface p-5 text-on-surface shadow-lg"
              >
                <h2 className="text-lg font-semibold">
                  群聊邀请
                </h2>

                <p className="text-sm text-muted">
                  是否通过此邀请链接加入群聊？
                </p>

                {inviteError && (
                  <p role="alert" className="text-sm text-error">
                    {inviteError}
                  </p>
                )}

                <div className="flex justify-end gap-2">
                  <Button
                    disabled={joining}
                    onClick={cancelInvite}
                  >
                    取消
                  </Button>

                  <Button
                    disabled={joining}
                    onClick={() => void acceptInvite()}
                  >
                    {joining ? '正在加入…' : '加入群聊'}
                  </Button>
                </div>
              </section>
            </div>
          )}

          {menu && (
            <div
              className="fixed inset-0 z-30"
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu(null)
              }}
            >
              <div
                className="absolute w-44 rounded-lg bg-surface p-2 shadow-lg"
                style={{ left: menu.x, top: menu.y }}
              >
                {options(menu.room)}
              </div>
            </div>
          )}

          <dialog
            ref={picker}
            onClose={() => setPicking(false)}
            className="w-[420px] rounded-xl max-desktop:h-dvh max-desktop:max-h-dvh max-desktop:w-screen max-desktop:max-w-full max-desktop:rounded-none"
          >
            {picking && (
              <>
                <Picker
                  {...contactState}
                  close={() => picker.current?.close()}
                  select={(key) => void startDirect(key)}
                  create={create}
                />

                {actionError && (
                  <p role="alert" className="px-4 pb-4 text-sm text-error">
                    {actionError}
                  </p>
                )}
              </>
            )}
          </dialog>

          <dialog
            className="max-h-[90dvh] w-sm rounded-xl p-4"
            ref={dialog}
            onCancel={(e) => {
              if (busy) e.preventDefault()
            }}
          >
            <Header>
              <span className="mr-auto">创建群聊</span>
              <IconButton
                title="取消"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                <X />
              </IconButton>
            </Header>

            <Input
              placeholder="群聊名称"
              maxLength={22}
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />

            <p className="my-3 text-sm text-muted">
              至少选择两位成员
            </p>

            {contactState.contacts.map((member) => (
              <label
                className="flex items-center gap-3 rounded-xl p-2 hover:bg-hover"
                key={member.id}
              >
                <Avatar userId={member.id} size={30} />
                {member.display_name}

                <input
                  className="ml-auto size-5 accent-primary"
                  type="checkbox"
                  disabled={busy}
                  checked={members.includes(member.id)}
                  onChange={(e) =>
                    setMembers((prev) =>
                      e.target.checked
                        ? [...prev, member.id]
                        : prev.filter((key) => key !== member.id),
                    )
                  }
                />
              </label>
            ))}

            {actionError && (
              <p role="alert" className="mt-3 text-sm text-error">
                {actionError}
              </p>
            )}

            <Button
              className="mt-4 w-full"
              disabled={busy || members.length < 2 || !name.trim()}
              onClick={() => void submitGroup()}
            >
              {busy ? '正在创建…' : '创建群聊'}
            </Button>
          </dialog>
        </>
      }
    />
  )
}
