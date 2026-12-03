import React from 'react'
import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { AppWindow, Backdrop, Clip, Glint, Lights, Logo, MacMenuBar, Scramble, Words, ease, fade } from './kit'
import { type Cue, type Hit, Music, Sfx, Voice, checkCues } from './sound'
import { c, mono, sans } from './theme'
import timing from './timing.json'

const { hook: HOOK, brand: BRAND, vault: VAULT, sync: SYNC, agents: AGENTS, menubar: MENUBAR, outro: OUTRO } = timing.launch

const AT = {
  hook: 0,
  brand: HOOK,
  vault: HOOK + BRAND,
  sync: HOOK + BRAND + VAULT,
  agents: HOOK + BRAND + VAULT + SYNC,
  menubar: HOOK + BRAND + VAULT + SYNC + AGENTS,
  outro: HOOK + BRAND + VAULT + SYNC + AGENTS + MENUBAR,
}

export const LAUNCH_FRAMES = AT.outro + OUTRO

const Typed: React.FC<{ text: string; at: number; dur: number }> = ({ text, at, dur }) => {
  const f = useCurrentFrame()
  const n = Math.floor(interpolate(f, [at, at + dur], [0, text.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }))
  const caret = f >= at && f <= at + dur + 10 && Math.floor(f / 8) % 2 === 0
  return (
    <>
      {text.slice(0, n)}
      {caret && <span style={{ display: 'inline-block', width: 10, height: 22, background: c.lime, verticalAlign: '-3px', marginLeft: 3 }} />}
    </>
  )
}

/** Scene 1: Real terminal demo showing an agent getting work done while raw secrets stay redacted. */
const HookScene: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const termIn = spring({ frame: f - 8, fps, config: { damping: 24, mass: 0.9 } })
  const out = fade(f, HOOK - 14, HOOK)

  const cmd1 = 'pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- gh pr list'
  const cmd2 = 'pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- echo "$GH_TOKEN"'

  const out1 = fade(f, 56, 64)
  const line2 = fade(f, 74, 80)
  const out2 = fade(f, 118, 124)
  const wipe = interpolate(f, [132, 150], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })
  const redacted = f >= 142

  return (
    <AbsoluteFill
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 44,
        opacity: 1 - out,
        transform: `translateY(${out * -14}px)`,
      }}
    >
      <div style={{ maxWidth: 1180, textAlign: 'center' }}>
        <Words
          text="Let AI agents use your accounts without ever seeing the keys."
          size={62}
          weight={700}
          align="center"
          accent={{ keys: c.lime }}
          stagger={2}
          at={2}
          tracking={-0.035}
        />
      </div>

      <div
        style={{
          width: 1080,
          borderRadius: 16,
          overflow: 'hidden',
          background: '#0d0f0c',
          border: '1px solid rgba(255,255,255,0.11)',
          boxShadow: '0 40px 100px rgba(0,0,0,0.72), 0 12px 32px rgba(0,0,0,0.45)',
          opacity: Math.min(1, termIn * 1.4),
          transform: `translateY(${(1 - termIn) * 26}px) scale(${0.97 + termIn * 0.03})`,
        }}
      >
        <div
          style={{
            height: 40,
            background: 'rgba(255,255,255,0.025)',
            borderBottom: '1px solid rgba(255,255,255,0.07)',
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: mono,
            fontSize: 13,
            color: c.dim,
          }}
        >
          <Lights k={1} cy={20} />
          <span>agent session</span>
        </div>

        <div
          style={{
            padding: '30px 34px 34px',
            fontFamily: mono,
            fontSize: 22,
            lineHeight: 1.7,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            minHeight: 248,
          }}
        >
          <div style={{ display: 'flex', gap: 14 }}>
            <span style={{ color: c.lime }}>$</span>
            <span style={{ color: c.text }}>
              <Typed text={cmd1} at={14} dur={38} />
            </span>
          </div>

          <div
            style={{
              paddingLeft: 28,
              color: c.muted,
              opacity: out1,
              transform: `translateY(${(1 - out1) * 6}px)`,
              display: 'flex',
              gap: 24,
            }}
          >
            <span style={{ color: '#86efac' }}>#42</span>
            <span style={{ color: c.text }}>Fix token refresh on reconnect</span>
            <span style={{ color: c.dim }}>open</span>
          </div>

          <div style={{ height: 10 }} />

          <div style={{ display: 'flex', gap: 14, opacity: line2 }}>
            <span style={{ color: c.lime }}>$</span>
            <span style={{ color: c.text }}>
              <Typed text={cmd2} at={78} dur={36} />
            </span>
          </div>

          <div style={{ paddingLeft: 28, opacity: out2, position: 'relative', alignSelf: 'flex-start' }}>
            <span style={{ color: redacted ? c.lime : '#fca5a5', fontWeight: redacted ? 600 : 400 }}>
              {redacted ? '[redacted by pkc]' : <Scramble text="ghp_7Hq2kV9xLm0Rt8sW" at={118} dur={12} seed="tok" />}
            </span>
            <div
              style={{
                position: 'absolute',
                left: 26,
                top: 2,
                bottom: 2,
                width: `calc((100% - 22px) * ${wipe})`,
                background: c.lime,
                borderRadius: 5,
                opacity: wipe < 1 ? 0.95 : fade(f, 150, 160, 0.95, 0),
                boxShadow: '0 0 28px rgba(200,255,0,0.55)',
              }}
            />
          </div>
        </div>
      </div>
    </AbsoluteFill>
  )
}

/** Scene 2: Clean brand reveal. */
const BrandScene: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const enter = spring({ frame: f - 2, fps, config: { damping: 24, mass: 0.85 } })
  const out = fade(f, BRAND - 14, BRAND)
  return (
    <AbsoluteFill
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 30,
        opacity: 1 - out,
        transform: `translateY(${out * -12}px)`,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 34,
          opacity: Math.min(1, enter * 1.4),
          transform: `translateY(${(1 - enter) * 20}px)`,
        }}
      >
        <Logo size={116} draw={interpolate(f, [2, 34], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })} glow={22} />
        <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 118, letterSpacing: '-0.045em', lineHeight: 1 }}>
          <Glint a={22} b={72}>Pubkeychain</Glint>
        </div>
      </div>
      <Words
        text="KeePass meets Pubky."
        size={46}
        weight={600}
        color={c.text}
        accent={{ Pubky: c.lime }}
        align="center"
        at={18}
        stagger={3}
        tracking={-0.025}
      />
    </AbsoluteFill>
  )
}

/** Shared top editorial header aligned flush with the 1280px AppWindow edges. */
const StageHeader: React.FC<{ title: string; hints: React.ReactNode[] }> = ({ title, hints }) => {
  const f = useCurrentFrame()
  const o = fade(f, 2, 16)
  return (
    <div
      style={{
        position: 'absolute',
        left: 320,
        right: 320,
        top: 60,
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: 32,
        opacity: o,
        transform: `translateY(${(1 - o) * 10}px)`,
      }}
    >
      <div style={{ fontFamily: sans, fontSize: 38, fontWeight: 700, letterSpacing: '-0.03em', color: c.text }}>{title}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 26, fontFamily: sans, fontSize: 19, color: c.muted, whiteSpace: 'nowrap' }}>
        {hints.map((h, i) => (
          <span key={i}>{h}</span>
        ))}
      </div>
    </div>
  )
}

/** Scene 3: Full 1:1 native macOS window showing all website favicons, instant search, and keyboard copy. */
const VaultScene: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const enter = spring({ frame: f, fps, config: { damping: 24, mass: 0.9 } })
  const out = fade(f, VAULT - 12, VAULT)
  const w = 1280
  const h = 820
  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <StageHeader
        title="Fast, familiar, keyboard-first."
        hints={[
          'Search with /',
          <span key="copy" style={{ display: 'inline-flex', gap: 8 }}>
            <span>Copy</span>
            <span>⌘C</span>
            <span>⌘B</span>
            <span>⌘T</span>
          </span>,
        ]}
      />
      <div
        style={{
          position: 'absolute',
          left: (1920 - w) / 2,
          top: 152,
          opacity: Math.min(1, enter * 1.4),
          transform: `translateY(${(1 - enter) * 24}px) scale(${0.975 + enter * 0.025})`,
        }}
      >
        <AppWindow width={w} height={h} radius={17}>
          <Clip src="04-keyboard" from={0.4} rate={1.55} width={w} height={h} source={[1280, 820]} />
        </AppWindow>
      </div>
    </AbsoluteFill>
  )
}

/** Scene 4: Standard KeePass file + offline or Pubky Ring sync, true proportional Setup window (0.9x). */
const SyncScene: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const enter = spring({ frame: f, fps, config: { damping: 24, mass: 0.9 } })
  const out = fade(f, SYNC - 12, SYNC)
  const swap = fade(f, 96, 112)
  const w = 612
  const h = 720
  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <div
        style={{
          position: 'absolute',
          left: 140,
          top: 0,
          bottom: 0,
          width: 660,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 26,
        }}
      >
        <Words text="Standard KeePass. Sync on your terms." size={58} weight={700} at={4} stagger={2} tracking={-0.035} />
        <div
          style={{
            fontFamily: sans,
            fontSize: 26,
            lineHeight: 1.5,
            color: c.muted,
            opacity: fade(f, 14, 28),
            transform: `translateY(${(1 - fade(f, 14, 28)) * 10}px)`,
          }}
        >
          Open the same .kdbx file in KeePassXC or Strongbox anytime. Stay strictly offline on this device, or sync encrypted to your Pubky homeserver with Pubky Ring.
        </div>
        <div
          style={{
            display: 'flex',
            gap: 32,
            marginTop: 12,
            paddingTop: 22,
            borderTop: '1px solid rgba(255,255,255,0.09)',
            fontFamily: sans,
            fontSize: 20,
            fontWeight: 500,
            opacity: fade(f, 20, 34),
          }}
        >
          <span style={{ color: swap < 0.5 ? c.lime : c.dim }}>Local KeePass import</span>
          <span style={{ color: swap >= 0.5 ? c.lime : c.dim }}>Encrypted Pubky Ring sync</span>
        </div>
      </div>

      <div
        style={{
          position: 'absolute',
          right: 170,
          top: (1080 - h) / 2,
          opacity: Math.min(1, enter * 1.4),
          transform: `translateY(${(1 - enter) * 22}px) scale(${0.975 + enter * 0.025})`,
        }}
      >
        <AppWindow width={w} height={h} radius={(17 * w) / 680}>
          <div style={{ position: 'absolute', inset: 0, opacity: 1 - swap }}>
            <Clip src="02-import" from={4.6} rate={1.75} width={w} height={h} source={[680, 800]} />
          </div>
          <div style={{ position: 'absolute', inset: 0, opacity: swap }}>
            <Sequence from={94} layout="none">
              <Clip src="01-ring" from={6.2} rate={1.0} width={w} height={h} source={[680, 800]} />
            </Sequence>
          </div>
        </AppWindow>
      </div>
    </AbsoluteFill>
  )
}

/** Scene 5: Full 1:1 native macOS window showing Agents broker + live audit log entries landing. */
const AgentsScene: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const enter = spring({ frame: f, fps, config: { damping: 24, mass: 0.9 } })
  const out = fade(f, AGENTS - 12, AGENTS)
  const w = 1280
  const h = 820
  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <StageHeader title="Brokered access for every agent." hints={['CLI and MCP', 'Per-entry policies', 'Live audit log']} />
      <div
        style={{
          position: 'absolute',
          left: (1920 - w) / 2,
          top: 152,
          opacity: Math.min(1, enter * 1.4),
          transform: `translateY(${(1 - enter) * 24}px) scale(${0.975 + enter * 0.025})`,
        }}
      >
        <AppWindow width={w} height={h} radius={17}>
          <Clip src="07-agents" from={0.05} rate={0.74} width={w} height={h} source={[1280, 820]} />
        </AppWindow>
      </div>
    </AbsoluteFill>
  )
}

/** Scene 6: Authentic macOS menu bar with Mini mode (420x780) and Generator (380x250) at TRUE 1:1 scale. */
const MenuBarScene: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const miniIn = spring({ frame: f - 2, fps, config: { damping: 24, mass: 0.9 } })
  const genIn = spring({ frame: f - 14, fps, config: { damping: 24, mass: 0.9 } })
  const out = fade(f, MENUBAR - 12, MENUBAR)

  const miniW = 420
  const miniH = 780
  const genW = 380
  const genH = 250

  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <MacMenuBar />

      <div
        style={{
          position: 'absolute',
          left: 130,
          top: 34,
          bottom: 0,
          width: 560,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 26,
        }}
      >
        <Words text="Always one shortcut away." size={56} weight={700} at={4} stagger={2} tracking={-0.035} />
        <div
          style={{
            fontFamily: sans,
            fontSize: 26,
            lineHeight: 1.5,
            color: c.muted,
            opacity: fade(f, 14, 28),
            transform: `translateY(${(1 - fade(f, 14, 28)) * 10}px)`,
          }}
        >
          Open mini mode from the menu bar to browse and copy from the keyboard, or generate a strong password without unlocking your vault.
        </div>
      </div>

      {/* Mini mode at TRUE 1:1 native macOS pixel scale */}
      <div
        style={{
          position: 'absolute',
          left: 840,
          top: 96,
          opacity: Math.min(1, miniIn * 1.4),
          transform: `translateY(${(1 - miniIn) * 22}px)`,
        }}
      >
        <AppWindow width={miniW} height={miniH} radius={17}>
          <Clip src="08-mini" from={0.1} rate={1.45} width={miniW} height={miniH} source={[420, 780]} />
        </AppWindow>
      </div>

      {/* Menu bar password generator at TRUE 1:1 native macOS pixel scale */}
      <div
        style={{
          position: 'absolute',
          left: 1320,
          top: 96,
          display: 'flex',
          flexDirection: 'column',
          gap: 34,
          width: genW,
          opacity: Math.min(1, genIn * 1.4),
          transform: `translateY(${(1 - genIn) * 22}px)`,
        }}
      >
        <AppWindow width={genW} height={genH} radius={17}>
          <Clip src="09-generator" from={0.2} rate={1.65} width={genW} height={genH} source={[380, 250]} />
        </AppWindow>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, paddingLeft: 4, opacity: fade(f, 26, 40) }}>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.09)', paddingTop: 18 }}>
            <div style={{ fontFamily: sans, fontSize: 20, fontWeight: 600, color: c.text }}>Menu bar generator</div>
            <div style={{ fontFamily: sans, fontSize: 17, color: c.muted, marginTop: 4, lineHeight: 1.45 }}>
              Ready from the tray without unlocking your vault.
            </div>
          </div>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.09)', paddingTop: 18 }}>
            <div style={{ fontFamily: sans, fontSize: 20, fontWeight: 600, color: c.text }}>Auto-clearing clipboard</div>
            <div style={{ fontFamily: sans, fontSize: 17, color: c.muted, marginTop: 4, lineHeight: 1.45 }}>
              Copied secrets clear automatically after 30 seconds.
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  )
}

/** Scene 7: Clean, confident outro. */
const OutroScene: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 24, mass: 0.85 } })
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 30 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 32, opacity: s, transform: `translateY(${(1 - s) * 16}px)` }}>
        <Logo size={116} draw={interpolate(f, [0, 30], [0, 1], { extrapolateRight: 'clamp' })} glow={26} />
        <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 116, letterSpacing: '-0.045em', lineHeight: 1 }}>
          <Glint a={18} b={64}>Pubkeychain</Glint>
        </div>
      </div>
      <Words
        text="Your vault. Usable by agents, unreadable to them."
        size={38}
        weight={500}
        color={c.lime}
        align="center"
        at={16}
        stagger={2}
        tracking={-0.015}
      />
      <div
        style={{
          fontFamily: mono,
          fontSize: 28,
          color: c.text,
          marginTop: 14,
          opacity: fade(f, 30, 44),
          transform: `translateY(${(1 - fade(f, 30, 44)) * 10}px)`,
        }}
      >
        ovitrif.com/apps/pubkeychain
      </div>
      <div
        style={{
          display: 'flex',
          gap: 32,
          fontFamily: sans,
          fontSize: 20,
          color: c.dim,
          marginTop: 6,
          opacity: fade(f, 40, 54),
        }}
      >
        <span>github.com/ovitrif/pubkeychain</span>
        <span>macOS</span>
        <span>Linux</span>
        <span>CLI</span>
        <span>MCP</span>
      </div>
    </AbsoluteFill>
  )
}

const CUES: Cue[] = checkCues(
  [
    { id: 'launch-hook', at: AT.hook + 10 },
    { id: 'launch-brand', at: AT.brand + 10 },
    { id: 'launch-vault', at: AT.vault + 12 },
    { id: 'launch-sync', at: AT.sync + 12 },
    { id: 'launch-agents', at: AT.agents + 10 },
    { id: 'launch-menubar', at: AT.menubar + 12 },
    { id: 'launch-outro', at: AT.outro + 10 },
  ],
  LAUNCH_FRAMES,
)

const HITS: Hit[] = [
  { name: 'tick', at: AT.hook + 56, volume: 0.2 },
  { name: 'whoosh', at: AT.hook + 130, volume: 0.28 },
  { name: 'tick', at: AT.hook + 142, volume: 0.35 },
  { name: 'shimmer', at: AT.brand + 10, volume: 0.32 },
  { name: 'whoosh', at: AT.vault - 4, volume: 0.26 },
  { name: 'whoosh', at: AT.sync - 4, volume: 0.26 },
  { name: 'whoosh', at: AT.agents - 4, volume: 0.26 },
  { name: 'whoosh', at: AT.menubar - 4, volume: 0.26 },
  { name: 'shimmer', at: AT.outro + 10, volume: 0.34 },
]

export const Launch: React.FC = () => (
  <AbsoluteFill style={{ background: c.bg }}>
    <Backdrop glow={0.95} grid={0} />
    <Sequence from={AT.hook} durationInFrames={HOOK}>
      <HookScene />
    </Sequence>
    <Sequence from={AT.brand} durationInFrames={BRAND}>
      <BrandScene />
    </Sequence>
    <Sequence from={AT.vault} durationInFrames={VAULT}>
      <VaultScene />
    </Sequence>
    <Sequence from={AT.sync} durationInFrames={SYNC}>
      <SyncScene />
    </Sequence>
    <Sequence from={AT.agents} durationInFrames={AGENTS}>
      <AgentsScene />
    </Sequence>
    <Sequence from={AT.menubar} durationInFrames={MENUBAR}>
      <MenuBarScene />
    </Sequence>
    <Sequence from={AT.outro} durationInFrames={OUTRO}>
      <OutroScene />
    </Sequence>
    <Music src="audio/launch-music.wav" cues={CUES} base={0.55} under={0.22} total={LAUNCH_FRAMES} fadeOut={30} />
    <Sfx hits={HITS} />
    <Voice cues={CUES} />
  </AbsoluteFill>
)
