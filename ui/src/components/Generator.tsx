import { useCallback, useEffect, useState } from 'react'
import { CopyIcon, RefreshCwIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { StrengthBar } from '@/components/Brand'
import { api, copySecret } from '@/lib/api'

export function Generator({ onUse }: { onUse?: (pw: string) => void }) {
  const [length, setLength] = useState(24)
  const [symbols, setSymbols] = useState(true)
  const [value, setValue] = useState('')

  const regen = useCallback(async () => {
    setValue((await api.generate(length, symbols)).password)
  }, [length, symbols])

  useEffect(() => {
    let live = true
    void api.generate(length, symbols).then((r) => {
      if (live) setValue(r.password)
    })
    return () => {
      live = false
    }
  }, [length, symbols])

  return (
    <div className="space-y-4">
      <div className="bg-muted surface flex items-center gap-2 rounded-lg p-3">
        <code className="flex-1 font-mono text-sm break-all" data-testid="generated">{value}</code>
        <Button variant="ghost" size="icon" onClick={regen} aria-label="Regenerate">
          <RefreshCwIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Copy"
          onClick={() => copySecret(value).then(() => toast('Copied; the clipboard clears in 30 s'))}
        >
          <CopyIcon />
        </Button>
      </div>
      <StrengthBar password={value} />
      <div className="space-y-2">
        <div className="flex justify-between text-sm">
          <Label>Length</Label>
          <span className="text-muted-foreground tabular-nums">{length}</span>
        </div>
        <Slider min={8} max={64} step={1} value={[length]} onValueChange={([v]) => setLength(v)} />
      </div>
      <Label className="flex items-center justify-between font-normal">
        Symbols
        <Switch checked={symbols} onCheckedChange={setSymbols} />
      </Label>
      {onUse && (
        <Button className="w-full" onClick={() => onUse(value)}>
          Use this password
        </Button>
      )}
    </div>
  )
}
