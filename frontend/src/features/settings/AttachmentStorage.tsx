import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { FolderOpen, FolderInput, RotateCcw } from 'lucide-react'
import { fileContext } from '../../lib/resources/tasks'
import { socketProtocol } from '../../lib/crypto/compression'

type Location = {path:string;custom:boolean;available:boolean;pending:boolean}
const errors:Record<string,string>={
  unavailable:'存储目录不可用，请连接原磁盘后重试',
  conflict:'目标目录与现有目录冲突，请选择其他空目录',
  space:'目标磁盘可用空间不足',
  integrity:'文件校验失败，已保留原文件',
  auth:'文件会话已失效，请重新登录',
  cleanup:'已切换位置，旧文件尚未清理',
}
function command<T>(action:string){
  return invoke<T>('attachment_storage',{action,context:fileContext()})
}
export function AttachmentStorage(){
  const enabled=isTauri()&&socketProtocol===4
  const [info,setInfo]=useState<Location>()
  const [busy,setBusy]=useState(false)
  const [progress,setProgress]=useState<[number,number]>()
  const [note,setNote]=useState('')
  useEffect(()=>{
    if(!enabled)return
    let live=true
    let timer=0
    function read(){
      if(!fileContext()){timer=window.setTimeout(read,700);return}
      void command<Location>('status').then(v=>{if(live)setInfo(v)}).catch(()=>{if(live)setNote('读取存储位置失败')})
    }
    read()
    const stop=listen<[number,number]>('attachment-progress',event=>{if(live)setProgress(event.payload)})
    return ()=>{live=false;window.clearTimeout(timer);void stop.then(fn=>fn()).catch(()=>{})}
  },[enabled])
  if(!enabled)return null
  async function run(action:string){
    if(['choose','default'].includes(action)&&!window.confirm('将迁移此客户端所有账号的附件。迁移期间文件传输会暂停，继续吗？'))return
    setBusy(true)
    setNote('')
    setProgress(undefined)
    try{
      const changed=action!=='status'&&await command<boolean>(action)
      if(changed)setNote(action==='cleanup'?'清理完成':'存储位置已更新')
    }catch(e){setNote(errors[String(e)]??'操作未完成，请检查目录权限及磁盘空间')}
    finally{
      try{setInfo(await command<Location>('status'))}catch{setNote('存储目录不可用，请重试')}
      setBusy(false)
    }
  }
  return <section className="min-w-0 space-y-2 py-3">
    <h3 className="font-medium">附件存储位置</h3>
    <p className="text-sm wrap-anywhere text-muted">{info?.path??'正在读取位置…'}</p>
    {info&&!info.available&&<p className="text-sm text-error">{errors.unavailable}</p>}
    {busy&&progress&&<progress className="w-full" value={progress[0]} max={progress[1]}/>}
    <p role="status" className="text-sm">{busy?(progress?'正在迁移 '+progress.join(' / '):'正在处理…'):note}</p>
    <fieldset disabled={busy} className="flex min-w-0 flex-wrap gap-4 text-sm text-accent [&_button]:flex [&_button]:items-center [&_button]:gap-1 disabled:opacity-50">
      {info?.available?<><button onClick={()=>run('open')}><FolderOpen size={16}/>打开目录</button>
        <button onClick={()=>run('choose')}><FolderInput size={16}/>修改位置</button>
        {info.custom&&<button onClick={()=>run('default')}><RotateCcw size={16}/>恢复默认位置</button>}</>:
        <button onClick={()=>run('status')}>重新检查</button>}
      {info?.pending&&<button onClick={()=>run('cleanup')}>清理迁移遗留文件</button>}
    </fieldset>
  </section>
}
