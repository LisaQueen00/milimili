import { chooseAvatar, updateAvatar } from '../../lib/api/avatar'
import { socketProtocol } from '../../lib/crypto/compression'
import { Camera, Trash2 } from 'lucide-react'
import { AttachmentStorage } from './AttachmentStorage'
import { LocalStorageSettings } from './LocalStorageSettings'
import { DeviceSessions } from './DeviceSessions'
import { useState } from 'react'
import { Button, SettingRow } from '../../components/ui'
import { themes, type Theme } from '../../styles/themes'
import { Check } from 'lucide-react'
import { Bell, Database, Info, Monitor, Palette, User } from 'lucide-react'
import { Avatar } from '../../components/Avatar'
import type { AuthUser } from '../../lib/api/auth'
const icons = [User, Monitor, Bell, Palette, Database, Info]
export function Category({ index }: { index: number }) {
  const Icon = icons[index]
  return (
    <>
      <Icon />
      {
        [
          '个人资料',
          '登录设备',
          '消息与通知',
          '外观',
          '数据与存储',
          '关于 milimili',
        ][index]
      }
    </>
  )
}

const controls = [
  ['新消息通知', '收到消息时显示提醒'],
  ['消息提示音', '播放短提示音'],
  ['显示消息预览', '在会话列表中显示最近消息内容'],
  ['大号聊天文字', '将消息正文调整至 18 像素'],
  ['紧凑会话列表', '缩小行间距，显示更多会话'],
  ['自动下载图片', '在无线网络下自动加载图片'],
  ['节省流量', '使用移动网络时减少下载'],
]
export function Settings({
  rooms,
  index,
  flags,
  toggle,
  theme,
  choose,
  user,
  onLogout,
}: {
  rooms: {id:string;displayName:string}[]
  index: number
  flags: boolean[]
  toggle: (i: number) => void
  theme: Theme
  choose: (v: Theme) => void
  user: AuthUser
  onLogout: () => Promise<void>
}) {
  const [changing,setChanging]=useState(false)
  const [photoStatus,setPhotoStatus]=useState('')
  async function change(action:'choose'|'delete'){
    if(changing || (action==='delete'&&!window.confirm('删除当前头像？')))return
    setChanging(true)
    setPhotoStatus('')
    try{
      if(action==='choose'){
        if(await chooseAvatar(user.id))setPhotoStatus('头像已更新')
      }else{
        await updateAvatar(user.id)
        setPhotoStatus('头像已删除')
      }
    }
    catch(e){setPhotoStatus(e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)?e.message:'头像更新失败，请检查图片和网络')}
    finally{setChanging(false)}
  }
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')

  async function handleLogout() {
    if (loggingOut) return

    setLoggingOut(true)
    setLogoutError('')

    try {
      await onLogout()
    } catch {
      setLogoutError('退出登录失败，请稍后重试')
      setLoggingOut(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 overflow-auto px-5 py-5 desktop:px-10">
      <h2 className="font-semibold text-accent">
        {
          [
            '我的名片',
            '近期登录',
            '通知偏好',
            '主题颜色',
            '本地存储',
            '版本信息',
          ][index]
        }
      </h2>
      {index === 0 && (
        <div className="flex items-center gap-5 rounded-xl bg-surface-variant p-5">
          <Avatar userId={user.id} size={80} />
          <div>
            <h3 className="text-xl font-semibold">
              {user.display_name}
            </h3>
            <p className="mt-2 text-muted">
              @{user.username}
            </p>
            {socketProtocol===4&&<fieldset disabled={changing} className="mt-2 flex flex-wrap items-center gap-3 text-sm text-accent">
              <button type="button" className="flex items-center gap-1" onClick={()=>void change('choose')}>
                <Camera size={16}/>更换头像
              </button>
              <button type="button" title="删除头像" onClick={()=>void change('delete')}><Trash2 size={16}/></button>
              <span role="status">{changing?'处理中…':photoStatus}</span>
            </fieldset>}
          </div>
        </div>
      )}

      {index === 0 && (
        <div className="space-y-3">
          <Button
            variant="ghost"
            className="w-full text-error"
            disabled={loggingOut}
            onClick={handleLogout}
          >
            {loggingOut ? '正在退出…' : '退出登录'}
          </Button>

          {logoutError && (
            <p role="alert" className="text-sm text-error">
              {logoutError}
            </p>
          )}
        </div>
      )}

      {index === 1 && <DeviceSessions />}
      {index === 3 && (
        <>
          <p className="text-sm text-muted">
            选择适合你的配色，偏好会保存在本设备上。
          </p>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(90px,1fr))] gap-3">
            {(Object.keys(themes) as Theme[]).map((key) => (
              <button
                key={key}
                aria-pressed={key === theme}
                onClick={() => choose(key)}
                className="rounded-lg border border-border p-2 text-sm hover:bg-hover active:bg-active aria-pressed:ring-2 aria-pressed:ring-accent"
              >
                <span
                  data-theme={key}
                  className="relative mb-2 flex h-17 flex-col justify-center gap-2 rounded-xl bg-background p-2"
                >
                  <span className="h-3 w-3/5 rounded-full bg-incoming" />
                  <span className="h-3 w-2/3 self-end rounded-full bg-outgoing" />
                  {theme === key && (
                    <Check className="absolute top-1 right-1 size-4 text-accent" />
                  )}
                </span>
                {themes[key]}
              </button>
            ))}
          </div>
          <h2 className="pt-4 font-semibold text-accent">文字与布局</h2>
        </>
      )}
      {index === 4 && (
        <>
          <AttachmentStorage />
          <LocalStorageSettings rooms={rooms} userId={user.id} />
          <h2 className="font-semibold text-accent">
            网络与下载
          </h2>
        </>
      )}

      {[2, 3, 4].includes(index) && (
        <div className="divide-y divide-border overflow-hidden rounded-xl bg-surface-variant">
          {controls.map(
            ([title, desc], i) =>
              index === (i < 3 ? 2 : i < 5 ? 3 : 4) && (
                (i >= 5 ? (
                  <div
                    key={title}
                    className="flex items-center gap-3 px-4 py-4"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-muted">
                        {title}
                      </p>
                      <p className="mt-1 text-sm text-muted">
                        {desc}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-muted">
                      暂未支持
                    </span>
                  </div>
                ) : (
                  <SettingRow
                    key={title}
                    title={title}
                    desc={desc}
                    checked={flags[i]}
                    toggle={() => toggle(i)}
                  />
                ))
              ),
          )}
        </div>
      )}
      {index === 5 && (
        <div className="rounded-xl bg-surface-variant p-5">
          <h3 className="flex items-center gap-3 text-xl font-semibold">
            <img src="/logo.svg" alt="" className="size-20 object-contain" />milimili
          </h3>
          <p className="mt-2 text-muted">家庭聊天 · V0.3</p>
        </div>
      )}


      {index === 4 && (
        <p className="text-sm text-muted">
          图片下载及节省流量功能暂未实现。
        </p>
      )}
    </div>
  )
}
