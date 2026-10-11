import { useEffect } from 'react'
import { XIcon } from 'lucide-react'
import { Toaster } from '@/components/ui/sonner'
import { Button } from '@/components/ui/button'
import { Logo } from '@/components/Brand'
import { Generator } from '@/components/Generator'
import { cn } from '@/lib/utils'
import { desktopLayout, overlayTitleBar, shell } from '@/lib/api'

async function close() {
  if (shell === 'desktop') {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    await getCurrentWindow().close()
  } else {
    window.close()
  }
}

/** The tray's standalone generator window, draggable by its header; Escape closes it. */
export function GeneratorPopup() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className={cn('bg-background flex h-screen flex-col overflow-hidden select-none', desktopLayout && 'app-glow glint rounded-[17px]')}>
      <header data-tauri-drag-region className={cn('flex items-center gap-2 px-4', overlayTitleBar ? 'h-[42px] pl-25' : 'h-11 pt-1')}>
        <Logo className="pointer-events-none size-5" plate={false} />
        <span data-tauri-drag-region className="flex-1 text-sm font-semibold">
          Generate password
        </span>
        {!overlayTitleBar && (
          <Button variant="ghost" size="icon" className="size-7" onClick={close} aria-label="Close">
            <XIcon />
          </Button>
        )}
      </header>
      <div className="px-4 pb-4">
        <Generator />
      </div>
      <Toaster position="bottom-center" />
    </div>
  )
}
