import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { CheckIcon, GlobeIcon, ImageIcon, Loader2Icon, SearchIcon, Trash2Icon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fileToBase64 } from '@/lib/api'
import { TINTS, glyphIcon, imageToIcon, websiteIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'

/** An entry's icon, or its initial on a gradient tile. `src` is a PNG data URL or base64. */
export function EntryIcon({ src, title, className }: { src?: string | null; title: string; className?: string }) {
  if (src) {
    return (
      <img
        src={src.startsWith('data:') ? src : `data:image/png;base64,${src}`}
        alt=""
        className={cn('size-8 shrink-0 rounded-lg object-contain', className)}
        draggable={false}
      />
    )
  }
  return (
    <div
      className={cn(
        'from-primary/25 text-primary-ink flex size-8 shrink-0 items-center justify-center rounded-lg bg-linear-to-br to-[oklch(0.78_0.13_175/12%)] text-sm font-semibold uppercase',
        className,
      )}
    >
      {title.slice(0, 1) || '?'}
    </div>
  )
}

type Glyphs = Record<string, ComponentType<{ className?: string }>>

const FEATURED = [
  'KeyRound', 'Lock', 'Shield', 'Fingerprint', 'Mail', 'AtSign', 'Github', 'Gitlab', 'Slack', 'Twitter', 'Linkedin',
  'Youtube', 'Twitch', 'Figma', 'Chrome', 'Cloud', 'Server', 'Database', 'Terminal', 'Code', 'Bot', 'Cpu', 'Globe',
  'Wifi', 'Router', 'Smartphone', 'Laptop', 'House', 'Building2', 'Briefcase', 'Landmark', 'CreditCard', 'Wallet',
  'Bitcoin', 'Coins', 'PiggyBank', 'ShoppingCart', 'ShoppingBag', 'Gift', 'Ticket', 'Plane', 'Car', 'Train',
  'MessageCircle', 'Phone', 'Video', 'Music', 'Film', 'Gamepad2', 'Camera', 'BookOpen', 'GraduationCap',
  'Stethoscope', 'HeartPulse', 'Heart', 'Star', 'Zap', 'Rocket', 'Coffee', 'Pizza', 'Dumbbell', 'Leaf',
]

const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

function Gallery({ title, onPick }: { title: string; onPick: (png: string) => Promise<void> }) {
  const [glyphs, setGlyphs] = useState<Glyphs>()
  const [query, setQuery] = useState('')
  const [tint, setTint] = useState(TINTS[0].value)
  const [busy, setBusy] = useState<string>()

  useEffect(() => {
    import('lucide-react').then((m) => setGlyphs(m.icons as unknown as Glyphs))
  }, [])

  const names = useMemo(() => {
    if (!glyphs) return []
    const all = Object.keys(glyphs)
    const q = query.trim().toLowerCase()
    if (!q) {
      const hint = title.trim().toLowerCase()
      const matches = hint ? all.filter((n) => words(n).split(' ').includes(hint)) : []
      return [...new Set([...matches, ...FEATURED.filter((n) => n in glyphs)])]
    }
    return all.filter((n) => words(n).includes(q) || n.toLowerCase().includes(q.replace(/\s+/g, ''))).slice(0, 240)
  }, [glyphs, query, title])

  return (
    <div className="space-y-3">
      <div className="relative">
        <SearchIcon className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
        <Input autoFocus className="pl-9" placeholder="Search 1,500+ icons" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search icons" />
      </div>
      <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Colour">
        {TINTS.map((t) => (
          <button
            key={t.value}
            role="radio"
            aria-checked={tint === t.value}
            aria-label={t.name}
            onClick={() => setTint(t.value)}
            className={cn('flex size-6 items-center justify-center rounded-full ring-offset-2 ring-offset-background', tint === t.value && 'ring-2 ring-white/70')}
            style={{ background: `linear-gradient(135deg, ${t.value}, ${t.value}66)` }}
          >
            {tint === t.value && <CheckIcon className="size-3.5 text-black/70" />}
          </button>
        ))}
      </div>
      <div className="grid max-h-72 grid-cols-8 gap-1 overflow-y-auto pr-1" data-testid="icon-gallery">
        {!glyphs && <Loader2Icon className="text-muted-foreground col-span-8 mx-auto my-8 animate-spin" />}
        {glyphs && names.length === 0 && <p className="text-muted-foreground col-span-8 py-8 text-center text-sm">No icons match</p>}
        {names.map((n) => {
          const Glyph = glyphs![n]
          return (
            <button
              key={n}
              title={words(n)}
              aria-label={words(n)}
              disabled={!!busy}
              onClick={async (e) => {
                const svg = e.currentTarget.querySelector('svg')
                if (!svg) return
                setBusy(n)
                try {
                  await onPick(await glyphIcon(svg, tint))
                } finally {
                  setBusy(undefined)
                }
              }}
              className="hover:bg-accent flex aspect-square items-center justify-center rounded-lg"
              style={{ color: tint }}
            >
              {busy === n ? <Loader2Icon className="size-5 animate-spin" /> : <Glyph className="size-5" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Choose an entry's icon: the website's own, one from the gallery, or an image file. */
export function IconPicker({
  open,
  url,
  title,
  hasIcon,
  onClose,
  onPick,
}: {
  open: boolean
  url: string
  title: string
  hasIcon: boolean
  onClose: () => void
  onPick: (png: string | null) => void
}) {
  const [fetched, setFetched] = useState<{ forUrl: string; site?: string; error?: string }>()
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open || !url.trim()) return
    let live = true
    websiteIcon(url)
      .then((png) => live && setFetched({ forUrl: url, site: png }))
      .catch((e) => live && setFetched({ forUrl: url, error: e instanceof Error ? e.message : String(e) }))
    return () => {
      live = false
    }
  }, [open, url])

  const loading = open && !!url.trim() && fetched?.forUrl !== url
  const site = fetched?.forUrl === url ? fetched.site : undefined
  const error = fetched?.forUrl === url ? fetched.error : undefined

  const pick = async (png: string | null) => {
    onPick(png)
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="icon-picker">
        <DialogHeader>
          <DialogTitle>Icon</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue={url.trim() ? 'site' : 'gallery'}>
          <TabsList className="w-full">
            <TabsTrigger value="site"><GlobeIcon />Website</TabsTrigger>
            <TabsTrigger value="gallery">Gallery</TabsTrigger>
            <TabsTrigger value="file"><ImageIcon />Image</TabsTrigger>
          </TabsList>
          <TabsContent value="site" className="pt-3">
            {!url.trim() ? (
              <p className="text-muted-foreground py-6 text-center text-sm">Add a website to the entry to use its icon.</p>
            ) : (
              <div className="flex items-center gap-4 rounded-xl border p-4">
                <div className="bg-muted/50 flex size-16 items-center justify-center rounded-xl">
                  {loading ? <Loader2Icon className="text-muted-foreground animate-spin" /> : site ? <EntryIcon src={site} title={title} className="size-12" /> : <GlobeIcon className="text-muted-foreground" />}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-sm font-medium">{url.replace(/^https?:\/\//, '').split('/')[0]}</p>
                  <p className="text-muted-foreground text-xs">{error ?? (loading ? 'Looking for the site icon…' : 'The icon the site itself uses')}</p>
                </div>
                <Button size="sm" disabled={!site} onClick={() => site && pick(site)} data-testid="use-site-icon">Use</Button>
              </div>
            )}
          </TabsContent>
          <TabsContent value="gallery" className="pt-3">
            <Gallery title={title} onPick={pick} />
          </TabsContent>
          <TabsContent value="file" className="pt-3">
            <input
              ref={file}
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                try {
                  await pick(await imageToIcon(`data:${f.type || 'image/png'};base64,${await fileToBase64(f)}`))
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err))
                }
              }}
            />
            <Button variant="outline" className="w-full" onClick={() => file.current?.click()}><ImageIcon />Choose an image</Button>
          </TabsContent>
        </Tabs>
        {hasIcon && (
          <Button variant="ghost" className="text-muted-foreground" onClick={() => pick(null)}>
            <Trash2Icon />Use the letter instead
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}
