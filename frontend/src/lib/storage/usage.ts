import { MilimiliDatabase as DB } from './database'
import type { Transfer } from '../resources/model'

export const kinds=['图片','视频','音频','普通文件'] as const
export type Kind=typeof kinds[number]
function classify(t:Transfer):Kind{
  const {mime,name}=t.file
  if(mime.startsWith('image/')||/\.(png|gif|jpe?g|webp|bmp|heic|avif)$/i.test(name))return '图片'
  if(mime.startsWith('video/')||/\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(name))return '视频'
  if(mime.startsWith('audio/')||/\.(wav|mp3|aac|m4a|ogg|flac)$/i.test(name))return '音频'
  return '普通文件'
}
export async function usage(db:DB,conversation='',kind?:Kind){
  const tasks=await db.transferTasks.toArray()
  const refs=await db.resourceReferences.toArray()
  const objects=new Map((await db.localResources.toArray()).map(f=>[f.sha256,f.size]))
  const messages=await db.messages.toArray()
  const rooms=new Set([...messages.map(m=>m.conversation_id),...tasks.map(t=>t.conversation)])
  const selected=new Map<string,string>()
  const protectedHashes=new Set<string>()
  const categories:Record<Kind,number>={'图片':0,'视频':0,'音频':0,'普通文件':0}
  const byId=new Map(refs.map(r=>[r.id,r]))
  const match=(id:string)=>!conversation||conversation===id
  for(const t of tasks){
    const hash=t.file.sha256
    if(!objects.has(hash))continue
    const ref=t.remote?byId.get(t.remote):undefined
    if(ref?.cleared)continue
    const type=classify(t)
    if(match(t.conversation)&&(ref||!['expired','cancelled'].includes(t.state)))categories[type]+=t.file.size
    if(match(t.conversation)&&(!kind||kind===type)&&ref&&ref.message===t.message&&ref.sha256===hash&&
      ref.conversation===t.conversation&&t.state==='done'){
      selected.set(ref.id,t.id)
    }else if(!['done','cancelled','expired'].includes(t.state))protectedHashes.add(hash)
  }
  const candidates=new Set<string>()
  for(const r of refs){
    if(!r.cleared)(selected.has(r.id)?candidates:protectedHashes).add(r.sha256)
  }
  const unique=[...candidates].filter(h=>!protectedHashes.has(h))
  const physical=[...objects.values()].reduce((n,size)=>n+size,0)
  const estimate=unique.reduce((n,h)=>n+(objects.get(h)??0),0)
  const encoder=new TextEncoder()
  const history=messages.reduce((n,m)=>n+(match(m.conversation_id)?encoder.encode(JSON.stringify(m)).length:0),0)
  return {categories,rooms:[...rooms],history,physical,estimate,selected}
}

export async function clearFiles(db:DB,conversation:string,kind:Kind|undefined,confirmed:Map<string,string>){
  return navigator.locks.request(db.name+':objects',()=>db.transaction('rw',
    [db.messages,db.localResources,db.resourceReferences,db.transferTasks],async()=>{
      const {selected}=await usage(db,conversation,kind)
      for(const [id,task] of selected){
        if(confirmed.get(id)!==task)continue
        await db.resourceReferences.update(id,{cleared:true})
        await db.transferTasks.update(task,{state:'failed',error:'cleared',progress:0})
      }
    }))
}

export async function cleanupEstimate(account:string,conversation=''){
  const db=new DB(account)
  try{
    const plan=await usage(db,conversation)
    return '预计释放附件 '+(plan.estimate/1048576).toFixed(2)+' MiB，消息数据约 '+(plan.history/1048576).toFixed(2)+' MiB。附件可能无法重新下载。'
  }finally{db.close()}
}
