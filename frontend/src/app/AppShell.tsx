import type {
  ReactNode,
  MouseEventHandler,
  KeyboardEventHandler,
} from 'react'

interface AppShellProps {
    navigation: ReactNode
    sidebar: ReactNode
    children: ReactNode
    details?: ReactNode
    mobileOpen: boolean
    sidebarWidth: number
    onSidebarWidthChange: (width: number) => void
    theme: string
    largeMessages: boolean
    mainSurface: boolean
    overlays?: ReactNode
    onClick?: MouseEventHandler<HTMLDivElement>
    onKeyDown?: KeyboardEventHandler<HTMLDivElement>
}

export function AppShell({
    navigation,
    sidebar,
    children,
    details,
    mobileOpen,
    sidebarWidth,
    onSidebarWidthChange,
    theme,
    largeMessages,
    mainSurface,
    overlays,
    onClick,
    onKeyDown,
}: AppShellProps) {
  const hasDetails = details != null

  function resize(value: number) {
    onSidebarWidthChange(
      Math.max(252, Math.min(440, value)),
    )
  }

  return (
    <div
        data-theme={theme}
        className={`relative flex h-dvh flex-col overflow-hidden bg-background font-sans text-[15px] text-on-surface desktop:flex-row ${
            largeMessages ? '[--message-size:18px]' : ''
        }`}
        onClick={onClick}
        onKeyDown={onKeyDown}
    >
      <nav
        className={`order-last shrink-0 items-center gap-4 bg-navigation-surface py-2 pb-[max(8px,env(safe-area-inset-bottom))] desktop:order-first desktop:flex desktop:w-[68px] desktop:flex-col desktop:py-5 ${
          mobileOpen ? 'hidden' : 'flex'
        }`}
      >
        {navigation}
      </nav>

      <section
        className={`relative min-h-0 flex-col bg-surface max-desktop:w-full! max-desktop:flex-1 desktop:flex desktop:max-w-[40vw] desktop:shrink-0 ${
          mobileOpen ? 'hidden' : 'flex'
        }`}
        style={{ width: sidebarWidth }}
      >
        {sidebar}

        <div
          className="absolute inset-y-0 right-0 z-10 hidden w-2 cursor-col-resize touch-none hover:bg-selected active:bg-primary desktop:block"
          role="separator"
          aria-label="列表宽度"
          aria-orientation="vertical"
          aria-valuemin={252}
          aria-valuemax={440}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          onPointerDown={(e) =>
            e.currentTarget.setPointerCapture(e.pointerId)
          }
          onPointerMove={(e) => {
            if (
              e.currentTarget.hasPointerCapture(e.pointerId)
            ) {
              resize(e.clientX - 68)
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              resize(sidebarWidth + 12)
            }

            if (e.key === 'ArrowLeft') {
              resize(sidebarWidth - 12)
            }
          }}
        />
      </section>

        <main
            className={`min-h-0 min-w-0 flex-1 flex-col desktop:flex desktop:border-l desktop:border-border ${
                mobileOpen && !hasDetails ? 'flex' : 'hidden'
            } ${mainSurface ? 'bg-surface' : ''}`}
        >
        {children}
      </main>

      {hasDetails && (
        <aside className="flex min-h-0 flex-1 flex-col border-border bg-surface desktop:w-72 desktop:flex-none desktop:border-l desktop:max-xl:absolute desktop:max-xl:inset-y-0 desktop:max-xl:right-0 desktop:max-xl:z-20 desktop:max-xl:shadow-lg">
          {details}
        </aside>
      )}
      {overlays}
    </div>
  )
}