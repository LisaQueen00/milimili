import {invoke} from '@tauri-apps/api/core'
import {resourceLimits,clientId} from '../crypto/envelope'
import type {MilimiliDatabase as DB} from '../storage/database'
import {fileContext,native,type Selection} from './tasks'
import type {LocalFile,Transfer} from './model'

function check(context:string){
  if(!context || fileContext()!==context) throw Error('auth')
}

export async function append(db:DB,account:string,conversation:string,inputs:(Selection|File)[],context:string){
  const limits=resourceLimits(account)
  if(!limits) throw Error('auth')
  const size=limits.max_file_size
  if(inputs.some(f=>!f.size)) throw Error('empty')
  if(inputs.some(f=>f.size>size)) throw Error('size')
  if(inputs.some(f=>f instanceof File && f.size>16<<20)) throw Error('clipboard')
  await navigator.locks.request(db.name+':objects',async()=>{
    check(context)
    const count=await db.transferTasks.where('conversation').equals(conversation).and(t=>t.state==='draft').count()
    if(inputs.length+count>limits.max_resources_per_message) throw Error('limits')
    const files:LocalFile[]=[]
    for(const input of inputs){
      check(context)
      const file=input instanceof File
        ? await invoke<LocalFile>('paste_image',await input.arrayBuffer(),{headers:{'x-session':context,'x-limit':String(size)}})
        : await native<LocalFile>(account,{action:'import',selection:input.selection,size})
      if(!file.name || file.name.length>255 || /[/\\]/.test(file.name) || [...file.name].some(c=>c.charCodeAt(0)<32)) throw Error('name')
      if(file.size!==input.size) throw Error('selection')
      files.push(file)
    }
    await db.transaction('rw',db.localResources,db.transferTasks,async()=>{
      check(context)
      await db.localResources.bulkPut(files)
      const created=new Date().toISOString()
      await db.transferTasks.bulkAdd(files.map((file,i)=>({file,conversation,id:clientId(),created:created+String(i).padStart(2,'0'),
        state:'draft' as const,direction:'upload' as const,attempts:0,progress:0,retryAt:0})))
      check(context)
    })
  })
}

export async function queueDraft(db:DB,account:string,drafts:Transfer[],text:string){
  const limits=resourceLimits(account)
  const context=fileContext()
  check(context)
  if(!limits || !drafts.length || drafts.length>limits.max_resources_per_message) throw Error('limits')
  const members=drafts.map(t=>t.id)
  await db.transaction('rw',db.transferTasks,async()=>{
    const rows=await db.transferTasks.where('conversation').equals(drafts[0].conversation).and(t=>t.state==='draft').toArray()
    if(rows.length!==members.length || rows.some(t=>!members.includes(t.id)||t.file.size>limits.max_file_size)) throw Error('limits')
    const created=new Date().toISOString()
    await db.transferTasks.bulkPut(rows.map(t=>({...t,state:'queued' as const,created,batch:members[0],members,caption:text.trim()})))
    check(context)
  })
}

export async function saveAs(db:DB,account:string,task:Transfer){
  const {sha256:hash,size,name}=task.file
  const context=fileContext()
  const authorize=async()=>{
    const ref=task.remote && await db.resourceReferences.get(task.remote)
    const file=await db.localResources.get(hash)
    if(!ref || !file || file.size!==size || ref.sha256!==hash || ref.message!==task.message ||
      ref.conversation!==task.conversation || !(await db.messages.get(ref.message))?.resource_ids?.includes(ref.id)) throw Error('missing')
    check(context)
  }
  await authorize()
  const selection=await native<string|null>(account,{action:'save',name:name.replaceAll(':','_')})
  if(!selection)return
  await authorize()
  try{await native(account,{action:'export',selection,size,hash})}
  catch(e){
    if(String(e)==='missing'){
      await db.localResources.delete(hash)
      await db.transferTasks.update(task.id,{state:'failed',error:'missing'})
    }
    throw e
  }
}
