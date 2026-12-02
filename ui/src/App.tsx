import { Component, useCallback, useEffect, useState, type ReactNode } from 'react'
import { Loader2Icon } from 'lucide-react'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { api, desktopLayout, overlayTitleBar, type AppState } from '@/lib/api'
import { Setup } from '@/screens/Setup'
import { Unlock } from '@/screens/Unlock'
import { Vault } from '@/screens/Vault'
import { fitWindow } from '@/lib/window'

class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div className="mx-auto mt-32 max-w-md space-y-3 p-6 text-center" role="alert">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="text-muted-foreground text-sm">{this.state.error.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ error: undefined })}
            className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm font-medium"
          >
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string>()
  const [settingUp, setSettingUp] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setState(await api.state())
      setError(undefined)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }, [])

  useEffect(() => {
    let live = true
    const poll = () => {
      void api.state().then(
        (s) => {
          if (!live) return
          setState(s)
          setError(undefined)
        },
        (e) => {
          if (live) setError(String(e instanceof Error ? e.message : e))
        },
      )
    }
    poll()
    const t = setInterval(poll, 4000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])

  const screen = !state ? undefined : !state.configured || settingUp ? 'setup' : !state.unlocked ? 'unlock' : 'vault'
  useEffect(() => {
    if (screen) fitWindow(screen)
  }, [screen])

  let body
  if (!state) {
    body = error ? (
      <div className="mx-auto mt-32 max-w-md text-center" data-testid="fatal">
        <h1 className="mb-2 text-lg font-semibold">Cannot reach pkc</h1>
        <p className="text-muted-foreground text-sm">{error}</p>
      </div>
    ) : (
      <div className="flex h-screen items-center justify-center">
        <Loader2Icon className="text-muted-foreground size-6 animate-spin" />
      </div>
    )
  } else if (!state.configured || settingUp) {
    body = (
      <Setup
        onStart={() => setSettingUp(true)}
        onFinish={() => {
          setSettingUp(false)
          refresh()
        }}
      />
    )
  } else if (!state.unlocked) {
    body = <Unlock key={state.vault ?? 'main'} state={state} onUnlocked={refresh} />
  } else {
    body = <Vault key={state.vault ?? 'main'} state={state} refresh={refresh} />
  }

  return (
    <ErrorBoundary>
      <TooltipProvider delayDuration={300}>
        {overlayTitleBar && !(state?.configured && state.unlocked && !settingUp) && (
          <div data-tauri-drag-region className="fixed inset-x-0 top-0 z-50 h-10" />
        )}
        {desktopLayout && (screen === 'setup' || screen === 'unlock') ? (
          // The compact window is the card: macOS rounds desktop windows by about 17 px.
          <div className="bg-background app-glow glint fixed inset-0 overflow-y-auto rounded-[17px]">{body}</div>
        ) : (
          body
        )}
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </ErrorBoundary>
  )
}
