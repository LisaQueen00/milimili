import { useContext } from 'react'
import { MediaContext, type MediaKind } from './media'

export function BoundMedia({kind,id}:{kind:MediaKind;id:string}){
  const render=useContext(MediaContext)
  return <>{render?.(kind,id)??'附件不可用'}</>
}
