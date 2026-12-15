import { Highlight } from './SearchResults'

interface Props {
  text: string
  query?: string
}

export function MessageContent({
  text,
  query = '',
}: Props) {
  const parts = text.split(
    /(https?:\/\/[^\s<>"'“”‘’，。！？；、（）【】]+)/gi,
  )

  return parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part)) {
      return (
        <Highlight key={index} text={part} query={query} />
      )
    }

    const url = part.replace(/[.,!?;:]+$/, '')
    const suffix = part.slice(url.length)

    try {
      const parsed = new URL(url)

      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Unsupported protocol')
      }

      return (
        <span key={index}>
          <a
            href={parsed.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline underline-offset-2 hover:opacity-80"
          >
            <Highlight text={url} query={query} />
          </a>
          <Highlight text={suffix} query={query} />
        </span>
      )
    } catch {
      return (
        <Highlight key={index} text={part} query={query} />
      )
    }
  })
}
