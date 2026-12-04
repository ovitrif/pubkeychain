# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["numpy", "scipy", "soundfile", "kokoro-onnx"]
# ///
"""Narration (Kokoro TTS), music and sound effects for the videos, written to public/audio.

    uv run audio.py            # everything
    uv run audio.py vo         # narration only; unchanged lines are kept

Kokoro's model files are read from $KOKORO_DIR (default ~/.cache/kokoro):
https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
"""

import json
import os
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

HERE = Path(__file__).parent
SRC = HERE / 'src'
OUT = HERE / 'public/audio'
SR = 48000
VOICE = 'af_heart'
SPEED = 1.06

# Kokoro reads brand names letter by letter or wrongly; these spellings say them right.
SAY = {
    r'\bPubkeychain\b': 'Pub key chain',
    r'\bPubky\b': 'Pub key',
    r'\bKeePassXC\b': 'Key Pass X C',
    r'\bKeePass\b': 'Key Pass',
    r'\bpkc\b': 'P K C',
    r'\bMCP\b': 'M C P',
    r'\bQR\b': 'Q R',
    r'\bAPIs\b': 'A P eyes',
    r'\bAPI\b': 'A P eye',
    r'\bCLI\b': 'C L eye',
    r'\b2FA\b': 'two factor',
}


def secs(s: float) -> int:
    return int(round(s * SR))


def tt(n: int) -> np.ndarray:
    return np.arange(n) / SR


def mtof(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def stereo(x: np.ndarray, pan: float = 0.0) -> np.ndarray:
    if x.ndim == 2:
        return x
    a = (pan + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)], 1) * np.sqrt(2)


def put(buf: np.ndarray, x: np.ndarray, at: float, gain: float = 1.0) -> None:
    x = stereo(x) * gain
    i = secs(at)
    if i >= len(buf):
        return
    n = min(len(x), len(buf) - i)
    buf[i : i + n] += x[:n]


def filt(x: np.ndarray, kind: str, fc, order: int = 2) -> np.ndarray:
    return signal.sosfilt(signal.butter(order, fc, kind, fs=SR, output='sos'), x, axis=0)


def sweep(x: np.ndarray, kind: str, fcs: np.ndarray, block: int = 256) -> np.ndarray:
    """A filter whose cutoff follows `fcs` (one value per sample), redesigned every block."""
    y = np.zeros_like(x)
    zi = None
    for s in range(0, len(x), block):
        sos = signal.butter(2, float(np.clip(fcs[s], 30, SR / 2.2)), kind, fs=SR, output='sos')
        if zi is None:
            zi = np.zeros((sos.shape[0], 2) + x.shape[1:])
        y[s : s + block], zi = signal.sosfilt(sos, x[s : s + block], axis=0, zi=zi)
    return y


def noise(n: int, seed: int = 0) -> np.ndarray:
    return np.random.default_rng(seed).standard_normal(n)


def saw(f, n: int, phase: float = 0.0) -> np.ndarray:
    ph = np.cumsum(np.broadcast_to(np.asarray(f, float), (n,)) / SR) + phase
    return 2 * (ph % 1) - 1


def sine(f, n: int) -> np.ndarray:
    return np.sin(2 * np.pi * np.cumsum(np.broadcast_to(np.asarray(f, float), (n,)) / SR))


def env(n: int, a: float, r: float) -> np.ndarray:
    e = np.ones(n)
    na, nr = min(secs(a), n), min(secs(r), n)
    if na:
        e[:na] = np.linspace(0, 1, na)
    if nr:
        e[n - nr :] *= np.linspace(1, 0, nr) ** 2
    return e


def reverb(x: np.ndarray, decay: float = 2.4, mix: float = 0.3, tone: float = 6000, seed: int = 1) -> np.ndarray:
    n = secs(decay * 1.3)
    t = tt(n)
    ir = np.random.default_rng(seed).standard_normal((n, 2)) * np.exp(-t * 6.9 / decay)[:, None]
    ir = filt(ir, 'low', tone)
    ir[: secs(0.012)] *= np.linspace(0, 1, secs(0.012))[:, None]
    ir /= np.sqrt((ir**2).sum(0))
    x = stereo(x)
    wet = np.stack([signal.fftconvolve(x[:, k], ir[:, k])[: len(x)] for k in range(2)], 1)
    return x * (1 - mix) + wet * mix * 0.7


def delay(x: np.ndarray, time: float, fb: float = 0.35, repeats: int = 6) -> np.ndarray:
    x = stereo(x)
    y = x.copy()
    d = secs(time)
    for k in range(1, repeats + 1):
        if d * k >= len(x):
            break
        tap = x[: len(x) - d * k] * fb**k
        y[d * k :] += tap[:, ::-1] if k % 2 else tap
    return y


# Instruments ---------------------------------------------------------------------------------


def kick(gain: float = 1.0, tone: float = 1.0) -> np.ndarray:
    n = secs(0.55)
    t = tt(n)
    f = 44 + 120 * tone * np.exp(-t * 28)
    body = sine(f, n) * np.exp(-t * 6.5)
    click = filt(noise(n, 3), 'high', 2500) * np.exp(-t * 400) * 0.25
    return np.tanh((body + click) * 1.6) * gain


def clap(gain: float = 1.0) -> np.ndarray:
    n = secs(0.4)
    t = tt(n)
    nz = filt(noise(n, 5), 'band', [900, 7000])
    e = np.exp(-t * 16)
    for off in (0.0, 0.011, 0.022):
        i = secs(off)
        e[i : i + secs(0.008)] += 0.8
    body = sine(185, n) * np.exp(-t * 30) * 0.35
    return (nz * e * 0.5 + body) * gain


def hat(gain: float = 1.0, open_: bool = False, seed: int = 9) -> np.ndarray:
    n = secs(0.5 if open_ else 0.09)
    t = tt(n)
    return filt(noise(n, seed), 'high', 7500) * np.exp(-t * (9 if open_ else 55)) * 0.35 * gain


def crash(gain: float = 1.0) -> np.ndarray:
    n = secs(2.4)
    t = tt(n)
    return stereo(filt(noise(n, 11), 'high', 3500) * np.exp(-t * 2.2) * 0.3 * gain)


def pad(notes: list[int], dur: float, cutoff: float = 1600, a: float = 0.5, r: float = 0.9, gain: float = 1.0) -> np.ndarray:
    n = secs(dur + r)
    out = np.zeros((n, 2))
    for i, m in enumerate(notes):
        for k, cents in enumerate((-9, 0, 8)):
            v = saw(mtof(m) * 2 ** (cents / 1200), n, phase=(i * 0.31 + k * 0.17) % 1)
            out += stereo(v, pan=(k - 1) * 0.7)
    out = filt(out, 'low', cutoff) / (len(notes) * 3)
    return out * env(n, a, r)[:, None] * gain


def pluck(m: int, dur: float = 0.5, bright: float = 3200, gain: float = 1.0) -> np.ndarray:
    n = secs(dur)
    t = tt(n)
    f = mtof(m)
    v = saw(f, n) * 0.6 + np.sign(saw(f * 1.0015, n)) * 0.25
    hi = filt(v, 'low', bright) * np.exp(-t * 14)
    lo = filt(v, 'low', bright / 4) * np.exp(-t * 5)
    return (hi + lo * 0.6) * env(n, 0.002, 0.05) * gain


def bass(m: int, dur: float, gain: float = 1.0) -> np.ndarray:
    n = secs(dur)
    t = tt(n)
    f = mtof(m)
    v = sine(f, n) + 0.35 * filt(saw(f, n), 'low', 520)
    return np.tanh(v * 1.3) * (0.55 + 0.45 * np.exp(-t * 6)) * env(n, 0.004, 0.06) * gain


def epiano(notes: list[int], dur: float, gain: float = 1.0) -> np.ndarray:
    n = secs(dur)
    t = tt(n)
    out = np.zeros(n)
    for m in notes:
        f = mtof(m)
        idx = 1.3 * np.exp(-t * 4)
        out += np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t)) * np.exp(-t * 1.1)
    trem = 1 + 0.12 * np.sin(2 * np.pi * 4.2 * t)
    return stereo(out * trem / len(notes)) * env(n, 0.004, 0.4)[:, None] * gain


# Sound effects -------------------------------------------------------------------------------


def sfx_whoosh() -> np.ndarray:
    n = secs(0.9)
    t = tt(n)
    u = t / t[-1]
    shape = np.sin(np.pi * u**0.7) ** 2
    nz = np.stack([noise(n, 21), noise(n, 22)], 1)
    fc = 350 + 3800 * np.sin(np.pi * u) ** 1.5
    y = sweep(nz, 'low', fc) * shape[:, None]
    pan = np.stack([1 - u * 0.8, 0.2 + u * 0.8], 1)
    return reverb(y * pan * 0.55, decay=1.2, mix=0.25)


def sfx_impact() -> np.ndarray:
    n = secs(3.2)
    t = tt(n)
    boom = sine(38 + 70 * np.exp(-t * 9), n) * np.exp(-t * 1.6)
    snap = filt(noise(n, 31), 'low', 2600) * np.exp(-t * 7) * 0.5
    y = np.tanh((boom * 1.2 + snap) * 1.4) * 0.8
    y = stereo(y)
    put(y, crash(0.7), 0)
    return reverb(y, decay=2.8, mix=0.35)


def sfx_hit() -> np.ndarray:
    n = secs(0.9)
    t = tt(n)
    body = sine(60 + 160 * np.exp(-t * 35), n) * np.exp(-t * 9)
    snap = filt(noise(n, 41), 'band', [1200, 8000]) * np.exp(-t * 30) * 0.6
    return reverb(np.tanh((body + snap) * 1.5) * 0.7, decay=1.4, mix=0.3)


def sfx_tick() -> np.ndarray:
    n = secs(0.12)
    t = tt(n)
    return (sine(2100, n) * np.exp(-t * 70) * 0.35 + filt(noise(n, 51), 'high', 5000) * np.exp(-t * 300) * 0.15)


def sfx_shimmer() -> np.ndarray:
    y = np.zeros((secs(3.2), 2))
    for i, m in enumerate([81, 84, 88, 91, 93, 96]):
        put(y, stereo(pluck(m, 1.2, bright=6000, gain=0.22), pan=(i % 2) * 1.2 - 0.6), i * 0.07)
    return reverb(delay(y, 0.18, 0.3), decay=2.6, mix=0.45)


def sfx_swoosh_up() -> np.ndarray:
    n = secs(1.6)
    t = tt(n)
    u = t / t[-1]
    y = sweep(np.stack([noise(n, 61), noise(n, 62)], 1), 'low', 300 + 7000 * u**2) * (u**2)[:, None]
    tone = stereo(sine(mtof(57) * 2 ** (u * 2), n) * u**3 * 0.15)
    return y * 0.4 + tone


# Music ---------------------------------------------------------------------------------------


def launch_music() -> np.ndarray:
    tm = json.loads((SRC / 'timing.json').read_text())
    fps, L = tm['fps'], tm['launch']
    punch = (L['need'] + L['flurry'] + L['never'] + L['tease']) / fps
    feat = punch + L['punch'] / fps
    outro = feat + L['beats'] * L['beat'] / fps
    end = outro + L['outro'] / fps
    beat = L['beat'] / fps / 8  # two bars of 4/4 per feature
    bar = beat * 4

    pads = np.zeros((secs(end + 4), 2))
    arps = np.zeros_like(pads)
    drums = np.zeros_like(pads)
    low = np.zeros_like(pads)

    # Teaser: a drone that opens up, a heartbeat, a riser, then silence before the hit.
    dl = punch - 0.12
    n = secs(dl)
    dr = sweep(pad([45, 52, 57, 60, 64], dl, cutoff=6000, a=2.5, r=0.12)[:n], 'low', np.geomspace(220, 1800, n))
    put(pads, dr, 0, 0.9)
    put(low, sine(mtof(33), n) * env(n, 3, 0.12) * 0.5, 0)
    for k in np.arange(2.8, punch - 1.6, beat * 2):
        put(drums, filt(kick(0.55, 0.6), 'low', 260), k)
        put(drums, filt(kick(0.3, 0.5), 'low', 220), k + 0.17)
    rs = punch - 2.3
    put(pads, sfx_swoosh_up()[: secs(punch - 0.12 - rs)], rs + 0.6, 0.7)

    # Punchline: a wide chord on the hit, shimmering arpeggios under the brand.
    hit = punch + 14 / fps
    put(pads, pad([45, 57, 60, 64, 67, 71, 76], feat - hit, cutoff=2600, a=0.02, r=0.5), hit, 0.9)
    put(low, bass(33, feat - hit, 0.6), hit)
    arp = [81, 84, 88, 83]
    k = 0
    for s in np.arange(punch + 78 / fps, feat - 0.05, beat / 2):
        put(arps, stereo(pluck(arp[k % 4], 0.4, bright=4500, gain=0.12 + 0.18 * (s - punch) / (feat - punch)), pan=(k % 2) - 0.5), s)
        k += 1
    for i, s in enumerate(np.arange(feat - bar / 2, feat - 0.01, beat / 4)):
        put(drums, clap(0.15 + 0.5 * i / 8), s)

    # Features: Am F C G, two bars each feature, half-time drums, arps through a delay.
    chords = [
        (33, [57, 60, 64, 67]),
        (29, [57, 60, 64, 65]),
        (36, [55, 60, 64, 67]),
        (31, [55, 59, 62, 67]),
    ]
    bars = int(round((outro - feat) / bar))
    for b in range(bars):
        s = feat + b * bar
        root, notes = chords[b % 4]
        put(pads, pad(notes, bar, cutoff=1500, a=0.03, r=0.3), s, 0.55)
        for i, e in enumerate([0, 1, 3, 4, 6, 7]):
            put(low, bass(root + (12 if e in (3, 7) else 0), beat / 2 * 0.9, 0.55), s + e * beat / 2)
        tones = [notes[0] + 12, notes[1] + 12, notes[2] + 12, notes[3] + 12]
        for i in range(16):
            put(arps, stereo(pluck(tones[[0, 1, 2, 3, 2, 1, 2, 3][i % 8]], 0.3, bright=3600, gain=0.13), pan=0.3 * np.sin(i)), s + i * beat / 4)
        for e in (0, 1.75, 2.5):
            put(drums, kick(0.9), s + e * beat)
        put(drums, clap(0.6), s + 2 * beat)
        for i in range(8):
            put(drums, hat(0.9 if i % 2 else 0.5, seed=9 + i), s + i * beat / 2)
        put(drums, hat(0.6, open_=True), s + 3.5 * beat)
        if b % 2 == 0:
            put(drums, crash(0.5 if b else 0.9), s)
        if b == bars - 1:
            for i in range(8):
                put(drums, clap(0.25 + 0.05 * i), s + 2 * beat + i * beat / 4)

    # Outro: one long chord with a slow sparkle.
    put(pads, pad([45, 57, 64, 67, 71, 76], end - outro, cutoff=2200, a=0.02, r=3.5), outro, 0.9)
    put(low, bass(33, 3.5, 0.7), outro)
    put(drums, kick(1.0), outro)
    put(drums, crash(1.0), outro)
    for i, m in enumerate([81, 88, 93, 91, 88, 84, 81]):
        put(arps, stereo(pluck(m, 1.0, bright=5000, gain=0.16), pan=(i % 2) - 0.5), outro + 0.3 + i * beat)

    mix = reverb(pads, 3.2, 0.35) + reverb(delay(arps, beat * 0.75, 0.38), 2.6, 0.4) + reverb(drums, 1.2, 0.08) + low
    mix = mix[: secs(end + 0.2)]
    return master(mix)


def walk_music(length: float = 240) -> np.ndarray:
    beat = 60 / 88
    bar = beat * 4
    chords = [
        (41, [53, 57, 60, 64]),
        (40, [52, 55, 59, 62]),
        (38, [50, 53, 57, 60]),
        (36, [48, 52, 55, 59]),
    ]
    keys = np.zeros((secs(length + 4), 2))
    drums = np.zeros_like(keys)
    low = np.zeros_like(keys)
    swing = beat * 0.08
    for b in range(int(length / bar) + 1):
        s = b * bar
        root, notes = chords[b % 4]
        put(keys, epiano(notes, bar * 0.95, 0.55), s)
        put(keys, epiano([notes[1] + 12, notes[3] + 12], beat * 1.2, 0.22), s + 2.5 * beat + swing)
        put(keys, pad(notes, bar, cutoff=900, a=0.6, r=0.8, gain=0.25), s)
        put(low, bass(root - 12, bar * 0.9, 0.5), s)
        if b < 2 or b % 16 == 15:
            continue
        for e in (0, 1.75 if b % 2 else 2.5):
            put(drums, filt(kick(0.6, 0.7), 'low', 1800), s + e * beat)
        for e in (1, 3):
            put(drums, filt(clap(0.25), 'low', 4500), s + e * beat)
        for i in range(8):
            put(drums, hat(0.35 if i % 2 else 0.2, seed=30 + i), s + i * beat / 2 + (swing if i % 2 else 0))
    crackle = np.zeros(len(keys))
    pops = np.random.default_rng(71).integers(0, len(keys), int(length * 6))
    crackle[pops] = np.random.default_rng(72).uniform(-0.15, 0.15, len(pops))
    hiss = filt(noise(len(keys), 73), 'band', [2000, 9000]) * 0.004
    mix = reverb(keys, 2.4, 0.3) + reverb(drums, 1.0, 0.1) + low + stereo(filt(crackle, 'high', 1500) + hiss)
    n = secs(length)
    mix = mix[:n] * env(n, 1.5, 0.01)[:, None]
    return master(mix)


def master(x: np.ndarray) -> np.ndarray:
    x = filt(x, 'high', 28)
    x = np.tanh(x / np.abs(x).max() * 1.4) / np.tanh(1.4)
    return x * 0.89


# Narration -----------------------------------------------------------------------------------


def narration() -> None:
    from kokoro_onnx import Kokoro

    lines = json.loads((SRC / 'narration.json').read_text())
    vo_dir = OUT / 'vo'
    vo_dir.mkdir(parents=True, exist_ok=True)
    index_file = vo_dir / 'index.json'
    index = json.loads(index_file.read_text()) if index_file.exists() else {}
    durations_file = SRC / 'vo.json'
    durations = json.loads(durations_file.read_text()) if durations_file.exists() else {}
    model = Path(os.environ.get('KOKORO_DIR', Path.home() / '.cache/kokoro'))
    tts = None
    for key, text in lines.items():
        spoken = text
        for pat, rep in SAY.items():
            spoken = re.sub(pat, rep, spoken)
        sig = f'{VOICE}|{SPEED}|{spoken}'
        wav = vo_dir / f'{key}.wav'
        if index.get(key) == sig and wav.exists() and key in durations:
            continue
        tts = tts or Kokoro(str(model / 'kokoro-v1.0.onnx'), str(model / 'voices-v1.0.bin'))
        samples, sr = tts.create(spoken, voice=VOICE, speed=SPEED, lang='en-us')
        loud = np.flatnonzero(np.abs(samples) > 0.01)
        samples = samples[max(0, loud[0] - int(0.03 * sr)) : loud[-1] + int(0.12 * sr)]
        y = signal.resample_poly(samples, SR, sr)
        y = filt(y, 'high', 70) * 0.9 / np.abs(y).max()
        sf.write(wav, y.astype(np.float32), SR, subtype='PCM_16')
        index[key] = sig
        durations[key] = round(len(y) / SR, 3)
        print(f'vo {key}: {durations[key]:.2f}s')
    for key in list(durations):
        if key not in lines:
            del durations[key]
    index_file.write_text(json.dumps(index, indent=1))
    durations_file.write_text(json.dumps(dict(sorted(durations.items())), indent=1) + '\n')


def main() -> None:
    what = sys.argv[1] if len(sys.argv) > 1 else 'all'
    OUT.mkdir(parents=True, exist_ok=True)
    if what in ('all', 'vo'):
        narration()
    if what in ('all', 'music'):
        sf.write(OUT / 'launch-music.wav', launch_music().astype(np.float32), SR, subtype='PCM_16')
        sf.write(OUT / 'walk-music.wav', walk_music().astype(np.float32), SR, subtype='PCM_16')
        print('music written')
    if what in ('all', 'sfx'):
        sfx = OUT / 'sfx'
        sfx.mkdir(exist_ok=True)
        for name, make in [('whoosh', sfx_whoosh), ('impact', sfx_impact), ('hit', sfx_hit), ('tick', sfx_tick), ('shimmer', sfx_shimmer), ('rise', sfx_swoosh_up)]:
            y = make()
            sf.write(sfx / f'{name}.wav', (stereo(y) * 0.9 / np.abs(y).max()).astype(np.float32), SR, subtype='PCM_16')
        print('sfx written')


if __name__ == '__main__':
    main()
