import { useEffect, useState } from 'react'
import { BotIcon, CheckCircle2Icon, CircleDashedIcon, CopyIcon, RefreshCwIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, type AppState } from '@/lib/api'

const SNIPPETS: Record<string, { label: string; code: string }> = {
  cli: {
    label: 'CLI',
    code: [
      '# Any agent with a shell: tell it to run secrets through pkc',
      'pkc ls',
      'pkc run -e GITHUB_TOKEN=Dev/GitHub#token -- gh api user',
      'pkc http https://api.openai.com/v1/models -H "Authorization: Bearer {{Dev/OpenAI#api_key}}"',
      'pkc totp Dev/AWS',
    ].join('\n'),
  },
  cursor: { label: 'Cursor MCP', code: '// ~/.cursor/mcp.json\n{ "mcpServers": { "pkc": { "command": "pkc", "args": ["mcp"] } } }' },
  claude: { label: 'Claude Code MCP', code: 'claude mcp add pkc -- pkc mcp' },
  codex: { label: 'Codex MCP', code: '# ~/.codex/config.toml\n[mcp_servers.pkc]\ncommand = "pkc"\nargs = ["mcp"]' },
}

function Code({ code }: { code: string }) {
  return (
    <div className="bg-muted relative overflow-hidden rounded-lg">
      <pre className="overflow-x-auto p-4 pr-12 font-mono text-xs leading-relaxed">{code}</pre>
      <div className="from-muted via-muted/95 pointer-events-none absolute top-0 right-0 flex items-start bg-linear-to-l to-transparent pt-2 pr-2 pl-6">
        <Button
          variant="ghost"
          size="icon-sm"
          className="bg-muted hover:bg-accent pointer-events-auto"
          aria-label="Copy"
          onClick={() => navigator.clipboard.writeText(code.replace(/^(\/\/|#) .*\n/, '')).then(() => toast('Copied'))}
        >
          <CopyIcon />
        </Button>
      </div>
    </div>
  )
}

function parse(line: string) {
  const [ts, kind, ...rest] = line.split(' ')
  const t = Number(ts)
  return { time: Number.isFinite(t) ? new Date(t * 1000) : null, kind: kind ?? '', detail: rest.join(' ') }
}

function formatTtl(secs?: number) {
  if (secs === undefined) return '—'
  if (secs === 0) return 'Never'
  if (secs % 86400 === 0) return `${secs / 86400} d`
  if (secs % 3600 === 0) return `${secs / 3600} h`
  if (secs % 60 === 0) return `${secs / 60} min`
  return `${secs} s`
}

export function AgentsPanel({ state }: { state: AppState }) {
  const [lines, setLines] = useState<string[]>([])
  const load = () => api.audit(300).then((r) => setLines(r.lines.slice().reverse()))
  useEffect(() => {
    load()
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [])

  const serving = state.agent.running
  return (
    <div className="mx-auto max-w-3xl space-y-8 p-4 sm:p-8" data-testid="agents-panel">
      <div className="flex items-start gap-4">
        <div className="bg-primary/10 rounded-xl p-3"><BotIcon className="text-primary-ink size-6" /></div>
        <div className="flex-1 space-y-1">
          <h2 className="text-xl font-semibold">Agents</h2>
          <p className="text-muted-foreground text-sm">
            While the vault is unlocked, agents on this computer can use secrets through <code>pkc</code>. They get
            the result of a command or request with the secret redacted, never the secret itself.
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs">Agent socket</p>
          <p className="mt-1 flex items-center gap-2 font-medium" data-testid="agent-status">
            {serving ? <CheckCircle2Icon className="text-primary-ink size-4" /> : <CircleDashedIcon className="size-4" />}
            {serving ? (state.agent.hosted ? 'Served by this app' : 'Served by pkc unlock') : 'Not running'}
          </p>
        </div>
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs">Locks after idle</p>
          <p className="mt-1 font-medium">{formatTtl(state.unlock_ttl_secs)}</p>
        </div>
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs">Entries available</p>
          <p className="mt-1 font-medium">{state.entries ?? 0}</p>
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="font-medium">Connect an agent</h3>
        <Tabs defaultValue="cli">
          <TabsList className="max-w-full justify-start overflow-x-auto">
            {Object.entries(SNIPPETS).map(([k, s]) => <TabsTrigger key={k} value={k}>{s.label}</TabsTrigger>)}
          </TabsList>
          {Object.entries(SNIPPETS).map(([k, s]) => (
            <TabsContent key={k} value={k} className="mt-3"><Code code={s.code} /></TabsContent>
          ))}
        </Tabs>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-medium">Activity</h3>
          <Button variant="ghost" size="sm" onClick={load}><RefreshCwIcon />Refresh</Button>
        </div>
        <div className="divide-y rounded-xl border" data-testid="audit">
          {lines.length === 0 && <p className="text-muted-foreground p-4 text-sm">No agent activity yet.</p>}
          {lines.slice(0, 100).map((l, i) => {
            const e = parse(l)
            const variant = e.kind === 'DENY' ? 'destructive' : e.kind === 'ALLOW' ? 'default' : 'secondary'
            return (
              <div key={i} className="flex items-center gap-3 px-4 py-2 text-sm">
                <span className="text-muted-foreground w-36 shrink-0 text-xs tabular-nums">{e.time?.toLocaleString() ?? ''}</span>
                <Badge variant={variant} className="w-20 justify-center">{e.kind}</Badge>
                <span className="min-w-0 flex-1 truncate font-mono text-xs" title={e.detail}>{e.detail}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
