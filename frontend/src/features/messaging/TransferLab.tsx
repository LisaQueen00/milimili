import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { listen } from '@tauri-apps/api/event'
import { FileUp, FolderOpen, Pause, Play, Send, X } from 'lucide-react'
import { MilimiliDatabase } from '../../lib/storage/database'
import { fileContext, changeTask, pickFile, importDropped, type Selection } from '../../lib/resources/tasks'
import type { Transfer } from '../../lib/resources/model'

const errors: Record<string, string> = {
  selection: '请选择单个普通文件，或重新选择已失效的文件',
  storage: '本地文件读写失败，请检查权限和磁盘空间',
  size: '文件为空或超过服务端限制',
  limits: '无法获取上传限制',
  network: '无法连接文件服务',
  auth: '登录状态已失效',
  integrity: '文件已变化或校验失败',
}

function describe(error: unknown) {
  const code = error instanceof Error ? error.message : String(error)
  if (Object.hasOwn(errors, code)) return errors[code]
  if (error instanceof Error) return error.name
  return 'Tauri IPC 调用失败'
}

export function TransferLab({ account, conversation }: { account: string; conversation: string }) {
  const [db, setDb] = useState<MilimiliDatabase>()
  const [tasks, setTasks] = useState<Transfer[]>([])
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Selection>()
  const [busy, setBusy] = useState(false)
  const [databaseError, setDatabaseError] = useState('')
  useEffect(() => {
    const connection = new MilimiliDatabase(account)
    let active = true
    let sub: { unsubscribe(): void } | undefined
    void connection.open().then(() => {
      if (!active) return
      setDb(connection)
      sub = liveQuery(() => connection.transferTasks.where('conversation').equals(conversation).toArray())
        .subscribe({ next: setTasks, error: err => setDatabaseError('IndexedDB 查询失败 · ' + describe(err)) })
    }).catch(err => {
      if (active) setDatabaseError('IndexedDB 打开失败 · ' + describe(err))
    })
    const listener = listen<[string,{Ok:Selection[]}|{Err:string},{x:number;y:number}]>('milimili:attachments', ({payload:[nonce,payload,pos]}) => {
      if (!active || nonce!==fileContext() || !document.elementFromPoint(pos.x/devicePixelRatio,pos.y/devicePixelRatio)?.closest('[data-lab-drop]')) return
      if('Ok' in payload && payload.Ok.length!==1){setError(describe('selection'));return}
      setSelected('Ok' in payload ? payload.Ok[0] : undefined)
      setError('Err' in payload ? describe(payload.Err) : '')
    }, { target: 'main' }).catch(() => { if (active) setError('Tauri 拖放监听失败，请使用选择文件') })
    return () => {
      active = false
      void listener.then(stop => stop?.())
      sub?.unsubscribe()
      connection.close()
    }
  }, [account, conversation])
  async function perform(action: Promise<unknown>) {
    setError('')
    setBusy(true)
    try { await action } catch (err) { setError(describe(err)) }
    finally { setBusy(false) }
  }
  return <details open className="max-h-56 shrink-0 overflow-auto bg-surface px-4 py-2 text-sm">
    <summary>文件传输测试</summary>
    <div data-lab-drop className="my-2 flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-outline bg-surface-variant p-3">
      <FileUp size={20} className="text-accent"/>
      <span role="status" className="min-w-0 flex-1 wrap-anywhere">
        {selected ? selected.name + ' · ' + selected.size.toLocaleString() + ' B' : '拖放单个文件到此处'}
      </span>
      <button className="flex items-center gap-1 rounded-full bg-surface px-3 py-2 text-accent"
        disabled={busy} onClick={() => perform(pickFile(account).then(file => { if (file) setSelected(file) }))}>
        <FolderOpen size={16}/>选择文件
      </button>
      <button className="flex items-center gap-1 rounded-full bg-primary px-3 py-2 text-on-primary disabled:opacity-50"
        disabled={!db || !selected || busy || !!databaseError}
        onClick={() => {
          if (!db || !selected) return
          setSelected(undefined)
          void perform(importDropped(db, account, conversation, selected.selection))
        }}>
        <Send size={16}/>发送
      </button>
    </div>
    {databaseError && <p role="alert" className="text-error">{databaseError}</p>}
    {error && <p role="alert">{error}</p>}
    {db && tasks.filter(t=>!t.batch && t.state!=='draft').map(t => <div className="flex items-center gap-2 py-1" key={t.id}>
      <span className="truncate">{t.file.name}</span>
      <progress className="w-20" value={t.progress} max={t.file.size}/>
      <span>{t.direction === 'upload' ? '上传' : '下载'} · {t.state} {t.error && (errors[t.error] ?? t.error)}</span>
      {!['done','expired','cancelled','publishing'].includes(t.state) && <>
        {['paused','failed'].includes(t.state)
          ? <button title="恢复" onClick={() => perform(changeTask(db, account, t, 'resume'))}><Play size={18}/></button>
          : <button title="暂停" onClick={() => perform(changeTask(db, account, t, 'pause'))}><Pause size={18}/></button>}
        <button title="取消" onClick={() => perform(changeTask(db, account, t, 'cancel'))}><X size={18}/></button>
      </>}
    </div>)}
  </details>
}
