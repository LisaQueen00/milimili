import { lazy, useRef, type ReactNode } from 'react'
export const Plot = lazy(() => import('./Plot'))
export const Formula = lazy(() => import('./Formula'))

export function Dialog({ trigger, children }: { trigger: ReactNode, children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  return <>
    <button type="button" ref={button} aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}>{trigger}</button>
    <dialog aria-label="消息详情" ref={dialog} onClose={() => button.current?.focus()}>
      <button type="button" onClick={() => dialog.current?.close()}>关闭</button>
      {children}
    </dialog>
  </>
}
