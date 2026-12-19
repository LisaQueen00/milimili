import { useEffect, useRef, useState, type ReactNode } from 'react'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react'
import { fileContext } from '../../lib/resources/tasks'
import type { Transfer } from '../../lib/resources/model'
import type { MilimiliDatabase } from '../../lib/storage/database'

type Source = { id: string; mime: string }

async function authorize(db: MilimiliDatabase, t: Transfer, context: string) {
  const { sha256: hash, size } = t.file
  const row = await db.transferTasks.get(t.id)
  if (!row || row.file.sha256 !== hash || row.conversation !== t.conversation ||
    (await db.localResources.get(hash))?.size !== size) throw Error('missing')
  if (row.state !== 'draft') {
    const ref = row.remote && await db.resourceReferences.get(row.remote)
    if (row.state !== 'done' || !ref || ref.sha256 !== hash || ref.message !== row.message ||
      ref.conversation !== t.conversation || !(await db.messages.get(ref.message))?.resource_ids?.includes(ref.id)) throw Error('missing')
  }
  if (!context || fileContext() !== context) throw Error('auth')
  return invoke<Source>('media_access', { context, hash, size })
}

// Keep at most two image reads/decodes active, including draft previews.
let slots = 2
const waiting: Array<() => void> = []
async function picture(url: string, mime: string, size: number, signal: AbortSignal, full: boolean) {
  if (slots) slots--
  else await new Promise<void>(resolve => waiting.push(resolve))
  try {
    const parts: Blob[] = []
    for (let start = 0; start < size;) {
      const end = Math.min(size, start + 1048576)
      const response = await fetch(url, {signal, headers: { Range: 'bytes=' + start + '-' + (end - 1) }})
      if (!response.ok) throw Error('media')
      const part = await response.blob()
      if (part.size !== end - start) throw Error('media')
      parts.push(part)
      start = end
    }
    const blob = new Blob(parts, {type: mime})
    if (full || !window.createImageBitmap) return blob
    const bitmap = await createImageBitmap(blob)
    try {
      const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return blob
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      return await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b ?? blob), 'image/png'))
    } finally { bitmap.close() }
  } finally {
    const next = waiting.shift()
    if (next) next()
    else slots++
  }
}

type Props = { kind?: "Image"|"Video"|"AudioPlayer"; db: MilimiliDatabase; task: Transfer; children?: ReactNode; fallback: ReactNode; full?: boolean; open?: () => void }
export function Media({db,task,full,open,fallback,children,kind}: Props) {
  const el = useRef<HTMLDivElement>(null)
  const [source,setSource] = useState<{url:string; mime:string}>()
  const [failed,setFailed] = useState(false)
  const {id,state,file} = task
  const [visible,setVisible] = useState(!!full)
  useEffect(()=>{
    if (full || !el.current) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {rootMargin:'100px'})
    observer.observe(el.current)
    return ()=>observer.disconnect()
  },[full])
  useEffect(()=>{
    if (!visible) return
    const controller = new AbortController()
    const signal = controller.signal
    let handle = ''
    let object = ''
    function release(){
      if (handle) void invoke('media_release',{id:handle}).catch(()=>{})
      handle = ''
      if (object) URL.revokeObjectURL(object)
    }
    async function load(){
      const row = await db.transferTasks.get(id)
      if (!row || row.state !== state || signal.aborted) return
      const {id:key,mime} = await authorize(db,row,fileContext())
      handle = key
      if(kind && !mime.startsWith(({Image:'image/',Video:'video/',AudioPlayer:'audio/'})[kind]))throw Error('format')
      if (signal.aborted) return release()
      let url = convertFileSrc(key,'milimedia')
      if (mime.startsWith('image/')) {
        const blob = await picture(url,mime,file.size,signal,!!full)
        release()
        if (signal.aborted) return
        object = URL.createObjectURL(blob)
        url = object
      } else if (state === 'draft' || full) throw Error('format')
      setSource({url,mime})
    }
    function start(){
      if (fileContext()) void load().catch(()=>{release(); if (!signal.aborted) setFailed(true)})
      else timer = window.setTimeout(start,500)
    }
    let timer = 0
    start()
    return ()=>{controller.abort();window.clearTimeout(timer);release();setSource(undefined)}
  },[db,id,state,file.size,visible,full,kind])
  const draft = state === 'draft'
  const error = ()=>setFailed(true)
  return <div ref={el} className={full?'flex h-full w-full items-center justify-center':draft?'shrink-0':'min-w-0'}>
    {failed ? fallback : !source ? <div className={draft?'size-10':'h-24 w-full bg-current/5'}/> :
      source.mime.startsWith('image/') ?
        full ? <img src={source.url} alt={file.name} draggable={false} onError={error} className="max-h-full max-w-full object-contain"/> :
        <button type="button" disabled={!open} title={file.name} onClick={open} className="block max-w-full overflow-hidden rounded-lg">
          <img src={source.url} alt={file.name} onError={error} className={draft?'size-11 object-cover':'max-h-72 max-w-full object-contain'}/>
        </button> :
      source.mime.startsWith('video/') ?
      <video controls preload="metadata" playsInline src={source.url} onError={error} className="max-h-80 w-full rounded-lg bg-black"/> :
      <audio controls preload="metadata" src={source.url} onError={error} className="h-11 w-full"/>}
    {!failed && children}
  </div>
}

export function Preview({db,items,index,close,save}:{
  db:MilimiliDatabase; items:Transfer[]; index:number; close:()=>void; save:(t:Transfer)=>void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [pos,setPos]=useState(index)
  const [scale,setScale]=useState(1)
  const [offset,setOffset]=useState({x:0,y:0})
  const drag=useRef<{x:number;y:number}|null>(null)
  const item=items[pos]
  useEffect(()=>{
    const node=dialog.current!
    node.showModal()
    return ()=>node.close()
  },[])
  function move(n:number){
    setPos((pos+n+items.length)%items.length)
    setScale(1)
    setOffset({x:0,y:0})
  }
  return <dialog ref={dialog} aria-label="图片预览" onCancel={close}
    className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-black/95 text-white"
    onKeyDown={e=>{if(e.key==='ArrowLeft')move(-1);if(e.key==='ArrowRight')move(1)}}>
    <div className="flex h-14 items-center gap-3 px-4 [&_button]:p-1">
      <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
      {items.length>1&&<><button title="上一张" onClick={()=>move(-1)}><ChevronLeft/></button>
        <span>{pos+1}/{items.length}</span><button title="下一张" onClick={()=>move(1)}><ChevronRight/></button></>}
      <button title="缩小" onClick={()=>{setScale(Math.max(1,scale/1.5));setOffset({x:0,y:0})}}><ZoomOut/></button>
      <button title="放大" onClick={()=>setScale(Math.min(8,scale*1.5))}><ZoomIn/></button>
      <button title="另存为" onClick={()=>save(item)}><Download/></button>
      <button title="关闭" onClick={close}><X/></button>
    </div>
    <div className="h-[calc(100dvh-3.5rem)] touch-none overflow-hidden" style={{cursor:scale>1?'grab':'default'}}
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX-offset.x,y:e.clientY-offset.y}}}
      onLostPointerCapture={()=>{drag.current=null}}
      onPointerMove={e=>{if(scale>1&&drag.current)setOffset({x:e.clientX-drag.current.x,y:e.clientY-drag.current.y})}}>
      <div className="h-full" style={{transform:'translate('+offset.x+'px,'+offset.y+'px) scale('+scale+')'}}>
        <Media key={item.id} full db={db} task={item} fallback="图片无法显示"/>
      </div>
    </div>
  </dialog>
}
