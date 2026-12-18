import { lazy, Suspense } from 'react'

const Markdown = lazy(() => import('react-markdown'))
export function RichText({ text }: { text: string }) {
  return <div className="mail-prose"><Suspense fallback={text}><Markdown skipHtml unwrapDisallowed
    allowedElements={['p', 'strong', 'em', 'ul', 'ol', 'li', 'pre', 'code', 'blockquote', 'br', 'h2', 'h3', 'hr']}>
    {text}
  </Markdown></Suspense></div>
}
