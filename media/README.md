# Media

The launch video, walkthrough, README animation, and social gallery slides are a [Remotion](https://remotion.dev) project cut from footage the app records of itself in its desktop layout (`?chrome=desktop`).

Narration comes from [Kokoro](https://github.com/thewh1teagle/kokoro-onnx) (model files in `~/.cache/kokoro`), using the lines in `src/narration.json`; music and sound effects are synthesised by `audio.py`. The demo vault `assets/demo.kdbx` gets a year of edit history from `uv run media/demo_history.py media/assets/demo.kdbx` (safe to rerun).

```sh
cargo build && PKC_CAPTURE=1 pnpm -C ui exec playwright test capture --workers 1   # footage into media/public/footage
pnpm -C media install
pnpm -C media audio                                                                # narration, music, sound into media/public/audio
pnpm -C media studio                                                               # edit with live preview
pnpm -C media launch && pnpm -C media walkthrough                                  # 4K 10-bit renders into media/out
pnpm -C media hero && pnpm -C media social                                         # assets/hero.webp and media/out/social/
```

Pass `--website <path>` and/or `--share <path>` to `node media/render.mjs` to also emit a 4K 10-bit AV1 website file and a 1080p 8-bit H.264 share cut.
