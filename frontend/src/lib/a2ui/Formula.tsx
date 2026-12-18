import { useEffect, useRef } from 'react'
import katex from 'katex'

export default function Formula({ text }: { text: string }) {
  const host = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const element = host.current!
    try {
      katex.render(text, element, {
        output: 'mathml', trust: false, strict: 'error', maxSize: 10, maxExpand: 128,
      })
    } catch {
      element.textContent = text
    }
  }, [text])
  return <span className="mail-math" ref={host} />
}
