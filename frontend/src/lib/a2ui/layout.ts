import type { StructuredContent } from '../../types/content'

// Inspect only the normalized component structure, never model values or feedback.
export function messageWidth(ui?: StructuredContent) {
  if (!ui || ui.degraded) return 'max-w-[82%] desktop:max-w-[min(72%,700px)] px-4'
  let standard = false
  let surfaces = 0
  for (const { updateComponents } of ui.messages) {
    const items = (updateComponents as { components?: Record<string, unknown>[] })?.components
    if (!Array.isArray(items)) continue
    if (++surfaces > 1) standard = true
    for (const item of items) {
      const type = item.component
      if (type === 'Chart' || type === 'Diagram' ||
          (type === 'Table' && Array.isArray(item.headers) && item.headers.length >= 4)) {
        return 'w-[min(100%,32rem)] px-3 desktop:px-4'
      }
      if (typeof type === 'string' && (['Tabs', 'TextField', 'DateTimeInput', 'ChoicePicker', 'Slider'].includes(type) ||
          (type === 'Table' && Array.isArray(item.headers) && item.headers.length === 3))) standard = true
    }
  }
  return standard ? 'w-[min(100%,23rem)] px-3 desktop:px-4' : 'max-w-[min(100%,23rem)] px-3 desktop:px-4'
}

export function diagramHeight(count: number) {
  return Math.min(320, 96 + count * 16)
}
