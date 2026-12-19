import type { MediaKind } from '../../lib/a2ui/media'
import { Media, Preview } from './Media'
import {useCallback,useEffect,useRef,useState} from 'react'
import {isTauri} from '@tauri-apps/api/core'
import {listen} from '@tauri-apps/api/event'
import {liveQuery} from 'dexie'
import {FileText,FileImage,X} from 'lucide-react'
import {MilimiliDatabase} from '../../lib/storage/database'
import {socketProtocol} from '../../lib/crypto/compression'
import {append,queueDraft,saveAs} from '../../lib/resources/drafts'
import {fileContext,native,changeTask,type Selection} from '../../lib/resources/tasks'
import type {Transfer} from '../../lib/resources/model'
import type {MessageView} from './messageView'

const imageFile = (t: Transfer) => /\.(jpe?g|png|webp|gif)$/i.test(t.file.name)
const mediaFile = (t: Transfer) => imageFile(t) || /\.(mp4|m4a|mp3|wav)$/i.test(t.file.name)

const errors:Record<string,string>={
  limits:'附件数量或大小超出服务端限制',size:'文件超过大小限制',empty:'不能发送空文件',
  clipboard:'剪贴板图片超过 16 MiB，请改用文件选择',selection:'文件已变化、不可读或选择已失效',
  image:'不支持此图片格式',name:'文件名无效或过长',auth:'文件会话尚未就绪或已失效',
  missing:'本地文件缺失，请重新下载',network:'网络连接失败',
}

export function useFiles(account:string,conversation:string){
  const enabled=isTauri() && socketProtocol===4
  const area=useRef<HTMLDivElement>(null)
  const [db,setDb]=useState<MilimiliDatabase>()
  const [tasks,setTasks]=useState<Transfer[]>([])
  const [busy,setBusy]=useState(0)
  const [error,setError]=useState('')
  const [preview,setPreview]=useState<{items:Transfer[];index:number}>()
  const [over,setOver]=useState(false)
  const drafts=tasks.filter(t=>t.state==='draft').sort((a,b)=>a.created!.localeCompare(b.created!))
  function report(e:unknown){setError(errors[String(e).replace(/^Error: /,'')]??'文件操作失败，请检查权限和磁盘空间')}
  const add=useCallback(async (connection:MilimiliDatabase,items:(File|Selection)[]|null,context:string)=>{
    if(!items?.length)return
    setBusy(n=>n+1)
    setError('')
    try{await append(connection,account,conversation,items,context)}
    catch(e){report(e)}
    finally{setBusy(n=>n-1)}
  },[account,conversation])
  useEffect(()=>{
    if(!enabled)return
    const connection=new MilimiliDatabase(account)
    let active=true
    const sub=liveQuery(()=>connection.transferTasks.where('conversation').equals(conversation).toArray())
      .subscribe({next:rows=>{if(active){setDb(connection);setTasks(rows)}},error:report})
    const inside=({x,y}:{x:number;y:number})=>{
      const box=area.current?.parentElement?.parentElement?.getBoundingClientRect()
      return box && x/devicePixelRatio>=box.left && x/devicePixelRatio<=box.right && y/devicePixelRatio>=box.top && y/devicePixelRatio<=box.bottom
    }
    type Drop=[string,{Ok?:Selection[];Err?:string},{x:number;y:number}]
    const listeners=[
      listen<Drop>('milimili:attachments',({payload:[nonce,result,pos]})=>{
        if(!active)return
        setOver(false)
        if(!inside(pos)||nonce!==fileContext())return
        if(result.Ok)void add(connection,result.Ok,nonce)
        else report(result.Err)
      },{target:'main'}),
      listen('tauri://drag-enter',()=>{if(active)setOver(true)}),
      listen('tauri://drag-leave',()=>{if(active)setOver(false)}),
      listen('tauri://drag-drop',()=>{if(active)setOver(false)}),
    ]
    const prevent=(e:DragEvent)=>e.preventDefault()
    window.addEventListener('dragover',prevent)
    window.addEventListener('drop',prevent)
    return ()=>{
      active=false
      window.removeEventListener('dragover',prevent)
      window.removeEventListener('drop',prevent)
      for(const listener of listeners)void listener.then(stop=>stop()).catch(()=>{})
      sub.unsubscribe()
      connection.close()
    }
  },[account,conversation,enabled,add])
  async function pick(){
    if(!db)return
    const context=fileContext()
    try{await add(db,await native<Selection[]|null>(account,{action:'pickMany'}),context)}
    catch(e){report(e)}
  }
  function paste(e:React.ClipboardEvent){
    const images=Array.from(e.clipboardData.files).filter(f=>f.type.startsWith('image/'))
    if(!images.length||!db)return
    if(!e.clipboardData.getData('text/plain'))e.preventDefault()
    void add(db,images,fileContext())
  }
  async function send(text:string){
    if(!db || busy)return false
    try{await queueDraft(db,account,drafts,text);return true}
    catch(e){report(e);return false}
  }
  function remove(ids:string[]){
    void db?.transferTasks.where('id').anyOf(ids).and(t=>t.state==='draft').delete().catch(report)
  }
  function card(t:Transfer){
    const upload=t.direction==='upload'
    const labels={draft:'已导入',messageAck:'等待下载',queued:upload?'等待上传':'等待下载',
      moving:upload?'上传中':'下载中',ready:'已上传',publishing:'等待发布',ack:'已保存，确认中',
      paused:'已暂停',failed:t.error==='cleared'?'已清理':t.error==='missing'?'本地文件缺失':'传输失败',done:'已保存',expired:'文件不可用或已过期',cancelled:'已取消'}
    const Icon=/\.(png|jpe?g|webp|gif)$/i.test(t.file.name)?FileImage:FileText
    const act=(action:'resume'|'pause'|'cancel')=>void (db && changeTask(db,account,t,action).catch(report))
    const controls=!!t.message || !t.batch || t.id===t.batch
    const group=t.batch&&!t.message?tasks.filter(row=>row.batch===t.batch):[t]
    const retry=group.some(r=>['paused','failed','cancelled'].includes(r.state)|| (upload && !r.message && r.state==='expired'))
    const moving=group.some(r=>['queued','moving'].includes(r.state))
    const bytes=t.file.size
    return <div key={t.id} className="my-1 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-current/15 p-2 text-sm">
      {db && t.state==="draft" && imageFile(t)?<Media db={db} task={t} fallback={<Icon size={19}/>}/>:<Icon size={19}/>}
      <div className="min-w-0 flex-1 basis-24">
        <div className="truncate font-medium" title={t.file.name}>{t.file.name}</div>
        <div className="text-xs tabular-nums">{bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(1)+' KiB':(bytes/1048576).toFixed(1)+' MiB'} · {labels[t.state]}</div>
        {t.state==='moving'&&<progress className="block h-1 w-full" max={bytes} value={t.progress}/>}
      </div>
      {t.state==='draft'?<button title="移除附件" onClick={()=>remove([t.id])}><X size={16}/></button>:
        t.state==='done'?<button onClick={()=>void (db&&saveAs(db,account,t).catch(report))}>另存为</button>:
        controls && <div className="flex gap-2 text-xs">
          {retry?<button onClick={()=>act('resume')}>{t.state==='paused'?'继续':t.state==='cancelled'||t.error==='missing'||t.error==='cleared'?'下载':'重试'}</button>:
            moving&&<button onClick={()=>act('pause')}>暂停</button>}
          {(moving||retry)&&t.state!=='cancelled'&&<button onClick={()=>act('cancel')}>取消</button>}
        </div>}
    </div>
  }
  function component(m:MessageView,kind:MediaKind,id:string){
    const record=m.record
    if(!db || !record?.resource_ids?.includes(id) || record.conversation_id!==conversation)return '附件不可用'
    const row=tasks.find(t=>t.remote===id && t.message===record.id)
    if(!row)return '附件不可用'
    if(kind==='FileAttachment'||row.state!=='done')return card(row)
    return <div className="min-w-0 max-w-96">
      <Media key={id} db={db} task={row} kind={kind} fallback={card(row)}
        open={kind==='Image'?()=>setPreview({items:[row],index:0}):undefined}>
        <div className="flex gap-2 text-xs">
          <span className="min-w-0 flex-1 truncate">{row.file.name}</span>
          <button onClick={()=>void saveAs(db,account,row).catch(report)}>另存为</button>
        </div>
      </Media>
    </div>
  }
  function cards(m:MessageView){
    if(m.record?.type==='a2ui' && !m.record.ui?.degraded)return null
    const rows=m.record?.resource_ids?.map(id=>tasks.find(t=>t.remote===id)) ??
      tasks.filter(t=>t.batch===m.clientMessageId && !t.message)
    const items=rows.filter((t):t is Transfer=>!!t && t.state==='done' && imageFile(t))
    if(!db || !rows.length)return null
    return <div className={items.length>1?'grid max-w-96 grid-cols-2 gap-1':'max-w-96'}>
      {rows.map(t=>{
        if(!t)return null
        const image=imageFile(t)
        return <div key={t.id} className={image?'min-w-0':'col-span-full min-w-0'}>
          {t.state==='done'&&mediaFile(t)?<>
            <Media db={db} task={t} fallback={card(t)} open={image?()=>setPreview({items,index:items.indexOf(t)}):undefined}>
            <div className="flex items-center gap-2 py-1 text-xs">
              <span className="min-w-0 flex-1 truncate" title={t.file.name}>{t.file.name}</span>
              <button className="shrink-0" onClick={()=>void saveAs(db,account,t).catch(report)}>另存为</button>
            </div>
            </Media>
          </>:card(t)}
        </div>
      })}
    </div>
  }
  const pending=tasks.filter(t=>t.batch===t.id && !t.message && !t.publicationFailed && t.state!=='publishing')
  const tray=<div ref={area} className="max-h-40 overflow-y-auto">
    {db&&preview&&preview.items.every(t=>tasks.some(r=>r.id===t.id&&r.state==='done'))&&
      <Preview {...preview} db={db} close={()=>setPreview(undefined)} save={t=>void saveAs(db,account,t).catch(report)}/>}
    {over&&<div role="status" className="p-2 text-accent">松开以添加附件</div>}
    {!!busy&&<div role="status">正在导入附件…</div>}
    {error&&<button role="alert" className="text-sm text-error" onClick={()=>setError('')}>{error} ×</button>}
    {drafts.length>1&&<button className="text-xs text-muted" onClick={()=>remove(drafts.map(t=>t.id))}>清空附件</button>}
    {drafts.map(card)}
  </div>
  return {enabled:enabled&&!!db,busy,has:!!drafts.length,pick,paste,send,tray,cards,component,pending}
}
