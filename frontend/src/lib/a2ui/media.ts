import { createContext, type ReactNode } from 'react'
import type { StructuredContent } from '../../types/content'

export const mediaNames = ['Image','Video','AudioPlayer','FileAttachment'] as const
export type MediaKind = typeof mediaNames[number]
export const MediaContext = createContext<((kind:MediaKind,id:string)=>ReactNode) | undefined>(undefined)

export function checkMedia(ui: StructuredContent, ids: string[] = []) {
  for(const packet of ui.messages) {
    const update = packet.updateComponents as {components: {component:string;resourceId?:string}[]} | undefined
    for(const c of update?.components ?? []){
      if(mediaNames.some(name=>name===c.component) && (!c.resourceId || !ids.includes(c.resourceId))){
        throw Error('附件引用无效')
      }
    }
  }
  return ui
}
