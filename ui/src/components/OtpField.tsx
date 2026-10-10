import { useRef, useState } from 'react'
import { ImageIcon, Loader2Icon, ScanIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, fileToBase64, shell } from '@/lib/api'
import { cn } from '@/lib/utils'

type Account = { issuer?: string; account?: string }

/** Issuer and account from `otpauth://totp/Issuer:account?issuer=Issuer&…`. */
export function otpAccount(uri: string): Account {
  try {
    const u = new URL(uri)
    const label = decodeURIComponent(u.pathname.replace(/^\/+/, ''))
    const [pre, ...rest] = label.split(':')
    const account = (rest.length ? rest.join(':') : pre).trim() || undefined
    const issuer = u.searchParams.get('issuer') ?? (rest.length ? pre.trim() : undefined)
    return { issuer: issuer || undefined, account }
  } catch {
    return {}
  }
}

/** The TOTP input: type it, or drop, paste or pick a screenshot of the QR, or scan a region of the screen. */
export function OtpField({
  value,
  canScanScreen,
  onChange,
  onAccount,
}: {
  value: string
  canScanScreen: boolean
  onChange: (otp: string) => void
  onAccount: (a: Account) => void
}) {
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  function accept(text: string) {
    const t = text.trim()
    if (!/^otpauth:\/\/totp\//i.test(t)) {
      toast.error(t.startsWith('otpauth-migration:') ? 'This is an authenticator export; export one account as a QR instead' : 'That QR code is not a TOTP setup code')
      return
    }
    onChange(t)
    const a = otpAccount(t)
    onAccount(a)
    toast(`One-time code added${a.issuer ? ` for ${a.issuer}` : ''}`)
  }

  async function run(job: () => Promise<string | null>) {
    setBusy(true)
    try {
      const text = await job()
      if (text) accept(text)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function scanScreen() {
    if (shell !== 'desktop') return (await api.qrScanScreen()).text
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const w = getCurrentWindow()
    await w.hide()
    try {
      return (await api.qrScanScreen()).text
    } finally {
      await w.show()
      await w.setFocus()
    }
  }

  const fromImage = (f: File) => run(async () => (await api.qrDecode(await fileToBase64(f))).text)

  function onDrop(e: React.DragEvent) {
    e.preventDefault()
    setOver(false)
    const img = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'))
    if (img) return fromImage(img)
    const text = e.dataTransfer.getData('text/plain')
    if (text) accept(text)
  }

  function onPaste(e: React.ClipboardEvent) {
    const img = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'))?.getAsFile()
    if (img) {
      e.preventDefault()
      fromImage(img)
    }
  }

  return (
    <div
      className={cn('space-y-2 rounded-lg sm:col-span-2', over && 'ring-primary ring-2 ring-offset-4 ring-offset-background')}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      data-testid="otp-field"
    >
      <Label htmlFor="otp">One-time code (TOTP)</Label>
      <div className="flex gap-2">
        <Input
          id="otp"
          className="font-mono"
          value={value}
          onChange={(x) => onChange(x.target.value)}
          onPaste={onPaste}
          placeholder="otpauth://totp/… or a base32 secret"
          autoComplete="off"
          spellCheck={false}
        />
        {canScanScreen && (
          <Button variant="outline" disabled={busy} onClick={() => run(scanScreen)}>
            {busy ? <Loader2Icon className="animate-spin" /> : <ScanIcon />}
            Scan screen
          </Button>
        )}
        <Button variant="outline" size="icon" disabled={busy} aria-label="Read a QR image" onClick={() => file.current?.click()}>
          <ImageIcon />
        </Button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          data-testid="otp-image"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) fromImage(f)
          }}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        Drop or paste a screenshot of the QR code; it may include more than the code.
      </p>
    </div>
  )
}
