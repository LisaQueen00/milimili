import { invoke } from '@tauri-apps/api/core'
import { fileContext } from '../resources/tasks'
import { apiResponse } from './client'
import { getSessionToken } from '../auth/session'
import { getServerUrl } from '../config/server'
import { activeAccount } from '../crypto/envelope'
import { socketProtocol } from '../crypto/compression'

type Entry = { url?:string; tag?:string; listeners:Set<(v?:string)=>void>; updated:number; pending?:Promise<void> }
const cache = new Map<string,Entry>()
const key = (id:string)=>JSON.stringify([getServerUrl(),activeAccount(),id])

async function readPng(response: Response) {
  // plugin-http exposes headers separately from the WebView Response body.
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type !== 'image/png' || Number(response.headers.get('content-length')) > 150000) {
    throw Error('头像响应格式或大小无效')
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.length > 150000 || signature.some((v,i) => bytes[i] !== v)) {
    throw Error('头像图片数据无效')
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return url
  } catch {
    URL.revokeObjectURL(url)
    throw Error('头像图片解码失败')
  }
}

async function refresh(id:string, entry:Entry, force=false) {
  const token = getSessionToken()
  const conditional = !force && entry.url && entry.tag
  const response = await apiResponse('/resources/avatars/'+id,{
    headers:conditional ? {'If-None-Match':conditional} : {},cache:'no-store'
  })
  if(response.status===304 && conditional){entry.updated=Date.now();return}
  if(response.status!==200 && response.status!==204) throw Error('头像读取失败（HTTP '+response.status+'）')
  const url=response.status===204 ? undefined : await readPng(response)
  if(token!==getSessionToken() || cache.get(key(id))!==entry){
    if(url)URL.revokeObjectURL(url)
    return
  }
  const previous=entry.url
  entry.url=url
  entry.tag=url ? response.headers.get('etag')??undefined : undefined
  entry.updated=Date.now()
  entry.listeners.forEach(fn=>fn(url))
  if(previous)URL.revokeObjectURL(previous)
}

export function watchAvatar(id:string, listener:(v?:string)=>void){
  if(socketProtocol!==4 || !getSessionToken() || !/^[a-f0-9-]{36}$/.test(id))return
  const k=key(id)
  const entry:Entry=cache.get(k)??{listeners:new Set(),updated:0}
  cache.set(k,entry)
  entry.listeners.add(listener)
  listener(entry.url)
  function check(){
    if(!entry.pending && Date.now()-entry.updated>=60000){
      entry.pending=refresh(id,entry).catch(()=>{}).finally(()=>{entry.pending=undefined})
    }
  }
  check()
  const timer=window.setInterval(check,60000)
  return ()=>{
    window.clearInterval(timer)
    entry.listeners.delete(listener)
    if(!entry.listeners.size){
      if(entry.url)URL.revokeObjectURL(entry.url)
      cache.delete(k)
    }
  }
}

export async function chooseAvatar(id:string) {
  const context=fileContext()
  if(!context || activeAccount()!==id) throw Error('文件会话尚未就绪，请稍后重试')
  const bytes=await invoke<ArrayBuffer>('pick_avatar',{context}).catch(reason=>{
    const errors:Record<string,string>={
      auth:'登录状态已改变，请重新登录',size:'头像不能超过 5 MiB',
      format:'请选择 PNG、JPEG 或 WebP 图片',storage:'读取图片失败，请检查文件权限',
      selection:'无法读取所选文件，请重新选择图片',
    }
    throw Error(errors[String(reason)]??'打开图片选择器失败，请重试')
  })
  if(!(bytes instanceof ArrayBuffer))throw Error('未能读取图片数据')
  if(!bytes.byteLength)return false
  if(context!==fileContext())throw Error('登录状态已改变，请重新登录')
  await updateAvatar(id,new File([bytes],'avatar'))
  return true
}

export async function updateAvatar(id:string,file?:File){
  const token=getSessionToken()
  let body:ArrayBuffer|undefined
  if(file){
    if(file.size>5*1024*1024)throw Error('头像不能超过 5 MiB')
    const header=new Uint8Array(await file.slice(0,12).arrayBuffer())
    const ascii=String.fromCharCode(...header)
    if(!(header[0]===255&&header[1]===216&&header[2]===255) &&
      !ascii.startsWith('\x89PNG\r\n\x1a\n') && !(ascii.startsWith('RIFF')&&ascii.endsWith('WEBP')))throw Error('请选择 PNG、JPEG 或 WebP 图片')
    const bitmap=await createImageBitmap(file).catch(()=>{throw Error('无法解码图片，请检查文件是否损坏')})
    try{
      if(Math.max(bitmap.width,bitmap.height)>4096)throw Error('图片宽高不能超过 4096 像素')
      const side=Math.min(bitmap.width,bitmap.height)
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=192
      const ctx=canvas.getContext('2d')!
      ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,192,192)
      body=ctx.getImageData(0,0,192,192).data.buffer as ArrayBuffer
    }finally{bitmap.close()}
  }
  if(!token||token!==getSessionToken()||activeAccount()!==id)throw Error('登录状态已改变')
  const response=await apiResponse('/resources/avatars/me',{method:file?'PUT':'DELETE',body,headers:{'Content-Type':'application/octet-stream'}})
  if(!response.ok)throw Error('头像更新失败，请检查登录状态和网络')
  const entry=cache.get(key(id))
  if(entry){
    await entry.pending
    if(token!==getSessionToken() || cache.get(key(id))!==entry)return
    entry.pending=refresh(id,entry,true)
    try { await entry.pending }
    catch (error) {
      entry.updated=0
      const detail=error instanceof Error && error.message.startsWith('头像') ? error.message : '读取头像时网络异常'
      throw Error((file?'头像已保存，':'头像已删除，')+detail,{cause:error})
    } finally { entry.pending=undefined }
  }
}
