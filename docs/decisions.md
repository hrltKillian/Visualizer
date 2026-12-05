# Decisions

Append-only log of decisions taken while building Visualizer (newest last). The architecture itself is
[`ARCHITECTURE.md`](ARCHITECTURE.md); this file records what it leaves open: exact versions, tooling
choices, spike results and measured numbers. Change a decision by adding a new entry that supersedes it.

## 2026-12-05 — Pinned dependency versions

- **Status:** accepted.
- **Context:** three.js TSL and WebGPU APIs still move between releases, and a formatter or lint
  change must never break `pnpm check` on its own. Versions verified on 2026-12-05.
- **Decision:**

  | Package                      | Version | Range in `package.json`                                    |
  | ---------------------------- | ------- | ---------------------------------------------------------- |
  | three                        | 0.187.0 | `~0.187.0` (r187, patches only)                            |
  | @types/three                 | 0.187.0 | `~0.187.0` (matches three)                                 |
  | tweakpane                    | 4.0.5   | exact                                                      |
  | @tweakpane/plugin-essentials | 0.2.1   | exact                                                      |
  | @tweakpane/core              | 2.0.5   | exact (dev)                                                |
  | mediabunny                   | 1.66.5  | `~1.66.5`: minor pinned until the export spike confirms it |
  | vite                         | 8.4.1   | `^8.4.1` (dev)                                             |
  | typescript                   | 7.0.2   | `^7.0.2` (dev)                                             |
  | vitest                       | 5.1.2   | `^5.1.2` (dev)                                             |
  | @biomejs/biome               | 2.6.10  | exact (dev): formatter output must not drift               |
  | @types/node                  | 24.19.4 | `^24.19.4` (dev, matches the Node line)                    |
  | pnpm                         | 11.20.0 | `packageManager` field                                     |
  | Node                         | 24 LTS  | `.nvmrc`                                                   |

- **Consequences:** `pnpm-lock.yaml` is the source of truth and CI installs with
  `--frozen-lockfile`. A three.js upgrade is a deliberate change with its own entry here.

## 2026-12-05 — CI action majors

- **Status:** accepted.
- **Decision:** `actions/checkout@v7`, `pnpm/action-setup@v6` (reads `packageManager`),
  `actions/setup-node@v7` (reads `.nvmrc`, pnpm cache). The v4 majors run on a deprecated Node 20
  runtime.
- **Consequences:** a single job whose id and name are `check`, the status check required by the
  `main` ruleset.

## 2026-12-05 — yt-dlp and Deno from Homebrew, no ffmpeg

- **Status:** accepted.
- **Context:** yt-dlp needs a JavaScript runtime to solve YouTube challenges.
- **Decision:** `brew install yt-dlp` (2026.11.23), which brings Deno (2.9.8) as a dependency. No
  ffmpeg: the server downloads an audio-only format (webm/opus or m4a) and the thumbnail as is, so
  nothing is merged or converted.
- **Consequences:** one prerequisite to install. `GET /api/health` reports both versions, and the
  errors `YTDLP_MISSING`, `JS_RUNTIME_MISSING` and `YTDLP_OUTDATED` give the fix command.

## 2026-12-05 — Node 24 instead of Node 26

- **Status:** accepted.
- **Decision:** Node 24 LTS (`.nvmrc` = `24`), already installed locally; nothing in the stack needs
  Node 26, and Node 24 stays supported until April 2028.
- **Consequences:** CI and local runs share the same major. Moving to Node 26 is a later, separate
  entry.

## 2026-12-05 — TypeScript 7 + Biome instead of ESLint/Prettier

- **Status:** accepted.
- **Context:** typescript-eslint is incompatible with TypeScript 7.
- **Decision:** `tsc` (TypeScript 7, strict, `erasableSyntaxOnly`, two configs: client with DOM,
  node for `server/`, `shared/`, `tests/` and `vite.config.ts`) for types, Biome 2.6 for lint and
  format. No ESLint, no Prettier.
- **Consequences:** one fast tool for style (`pnpm fix`, `biome ci` in `pnpm check`).

## 2026-12-05 — Import boundaries live in the architecture test

- **Status:** accepted.
- **Decision:** import boundaries live in `tests/architecture.test.ts`; Biome only bans globally
  forbidden imports (bare `three`, `WebGLRenderer`, TSL `time`/`deltaTime`/`frameId`, `FilmNode`,
  `AfterImageNode`). The test scans shipped code (not `*.test.ts`, comments ignored) for value
  imports (`import type` is erased, so it is allowed everywhere) and forbidden tokens, and reports
  each offence as `file:line`.
- **Consequences:** per-folder rules (pure modules, `src` never importing `server`, the tweakpane
  and mediabunny adapters, determinism tokens) and the limit relations are in one file instead of
  being split between Biome overrides and tests.

## Spike results (2026-12-05, MacBook M4, Chrome 156, DPR 2)

### Spike A — rendering (`spikes/render.*`, deleted in Phase 1)

- **Validated:** one pass per layer (own Scene + Camera) → TSL compositor (blend mode and opacity
  as uniforms: changing them never recompiles, worst frame 18.5 ms) → permanent 2-slot crossfade
  (0.6 s, driven by accumulated dt, worst frame 18.2 ms) → custom ping-pong trail node (smooth
  decay, explicit clear) → bloom → `renderOutput()` (AgX + sRGB, `outputColorTransform = false`)
  → frame-seeded grain + dither. WebGPU and `?webgl` look the same at 60 fps, no console error.
- **Compile:** rebuilding a hidden stack = 112–114 ms of `compileAsync` + `compileComputeAsync`,
  with no visible hitch. Revealing it dropped ONE frame (33 ms): Phase 1 keeps the planned
  off-screen warm render before a stack is shown.
- **Decisions for Phase 1:**
  - Stacks differ in layer count, so each stack composites into its OWN render target (compiled
    during `prepare`); the permanent output graph only mixes two textures.
  - Compile against the pass target with `setRenderTarget(pass.renderTarget)` →
    `renderer.compileAsync(scene, camera)` → restore the target synchronously (the snapshot is
    taken synchronously). Do NOT use `PassNode.compileAsync`: it keeps the pass target bound while
    yielding to rAF frames.
  - Layers precompile their compute in `create()` with `renderer.compileComputeAsync(...)`.
  - The `type` pass option is ignored in r187: pass precision comes from the renderer's
    `outputBufferType` (HalfFloat by default).
  - `uniformArray` updates work by writing `node.array` (copied to the padded buffer every
    render, each float takes a vec4 slot). Type it `uniformArray<'float'>(...)`.
  - Instanced quads placed by `positionNode` must keep a positive determinant (perp then dir),
    otherwise every face is back-facing and culled.
  - FRAME-type `updateBefore` (PassNode, BloomNode) only advances on requestAnimationFrame: the
    exporter renders exactly one frame per rAF tick.
  - GPU timestamp queries are not reliable in r187 on Chrome/macOS (garbage totals, even per
    pass). The debug panel shows fps + CPU ms; GPU ms only where the values are sane (WebGL2
    timer: 17 ms for the untuned spike at 2.4 Mpx). The ≤10 ms budget is checked as "60 fps
    fullscreen at Max with headroom" until a reliable timer exists.
  - The untuned spike is overexposed (trails + bloom on 65k additive particles): tone values are
    a Phase 1 design task, not an architecture issue.

### Spike B — export (`spikes/export.*`)

- **Validated:** strategy A (`CanvasSource` on the WebGPU canvas, `add()` in the same task as the
  render) → MP4 `avc1.64002a` (level 4.2) + `mp4a.40.2`, 180/180 frames, video 3.000 s, audio
  3.028 s, decoded frame 90 = frame 90 (frame-exact), non-blank, 177 render fps at 1080p60
  (227 fps with `alpha: true`, the app's canvas mode). Strategy B (readback → `VideoSample`) also
  works (165 fps) and stays documented as the fallback.
- **Decision:** `export/grab.ts` uses strategy A. mediabunny stays pinned `~1.66.5`.
- **Rules for Phase 8:** add the audio (`AudioBufferSource.add` + `close`) BEFORE the frame loop
  (muxers stop interleaving while a track queue is empty); wrap the file stream so cancel aborts it
  (`output.cancel()` closes the target, which would commit a partial file); use
  `new Quality({ bitrate })` on the `quality` field; alias mediabunny's `QualityLevel` on import.

### Spike C — yt-dlp (`spikes/ytdlp.node.ts`)

- **Validated:** the planned argv downloads webm/opus (format 251) or, when a track has no webm
  audio, a DASH m4a (format 140, with a warning). `VZP`/`VZM` lines come on stdout, warnings and
  errors on stderr. `--print` implies `--quiet`, so nothing is printed during the 3–10 s
  extraction: `fetching` starts at spawn, `downloading` at the first `VZP`. Thumbnails are `.webp`
  (named `audio.webp` until the final move). Killing the process group (`detached: true`,
  `process.kill(-pid)`) stops Python and the Deno solver within ~110 ms.
- **Decisions for Phase 3:**
  - Use `--break-match-filters '!is_live & duration <=? 1200'`: a too-long or live video then exits
    with code 101 (→ `TOO_LONG_OR_LIVE`); with `--match-filters` it exits 0 with no output.
  - `artist = artist ?? creator ?? null`, `channel = channel ?? uploader ?? null` (missing fields
    are omitted, not null). Audio MIME from the `VZM` `ext` (`webm` → `audio/webm`, `m4a` →
    `audio/mp4`); decoding fragmented m4a is checked in Phase 2/3.
  - `JS_RUNTIME_MISSING` is a stderr WARNING (the download still succeeds): `/api/health` detects
    it; `--js-runtimes node` is only added when Deno is absent.
  - Liveness after a kill: wait for the child's `close` event (on macOS `kill(-pgid, 0)` reports
    ESRCH while zombies are not reaped yet).
  - The verbatim stderr lines (unavailable, private, age-restricted, bot check with a curly
    apostrophe, ended live) become `classifyFailure` fixtures.

### Spike D — TSL under Vitest (`spikes/tslNode.test.ts`)

- **Validated:** `three/webgpu` and `three/tsl` import in Vitest's node environment (~30 ms), and
  TSL graphs and node materials can be built without a renderer. Only `new WebGPURenderer()`
  needs a DOM.
- **Decision:** keep the `*.params.ts` split (SRP and the architecture boundary), knowing it is not
  required for testability. No module may create a renderer or canvas at import time.

## 2026-12-05 — Phase 1 decisions

- **Flash limiter counts flashes, not events.** Events within 50 ms (`COINCIDENT_S`) of a counted
  flash's start join that flash for free; at most 3 flashes start in any 1 s window (WCAG 2.3.1).
  Counting every source separately left an unmusical safe view (on the 128 BPM demo: snares
  54 → 5, beats 137 → 12), because a kick, an on-beat hat and the beat are one visible flash.
- **Hit window = (previous sample time, t].** Not `(t − dt, t]`: time is frozen while paused and
  during the export hold while `dt` keeps running, so the latter re-fired the same event every
  frame. Identical under a fixed-step clock.
- **Analysis frame convention: frame `i` is at time `i · hop`.** Phase 2's STFT must centre frame
  `i` on `i · hop` (pad `FFT_SIZE / 2`), or every feature is late by up to ~32 ms.
- **`TrackStats.fluxMean` needs a fixed reference in Phase 2:** the mean of the track-normalised
  flux curve is low for every track (0.034 on the demo), so the Auto profile's "low flux" rule
  only discriminates once Phase 2 computes it against a fixed scale (or recalibrates
  `CALM_MAX_FLUX_MEAN`).
- **Select params feed FLOAT uniforms** holding the option index (`u.mode.equal(1)`, `.toInt()`),
  so `LayerContext.u` stays one homogeneous `Record<string, UniformNode<'float'>>`.
- **`historyAt` assumes the fixed 10 ms hop** (`ANALYSIS_HOP_S`); `createHistoryTexture` throws on
  any other hop, so the demo track and Phase 2's analysis must use it.
- **Typed TSL nodes in the layer contract.** `SharedNodes`, `LayerContext.palette` and
  `LayerContext.u` carry `@types/three` node types (`Node<'float'>`, `UniformArrayNode<'vec4'>`,
  `UniformNode<'float'>`...): an untyped `Node` exposes no TSL operators in r187's types.
- **Never chain nested `select()` over large expressions:** TSL regenerates the inputs in each
  branch (the first compositor produced 5 MB of WGSL and a 1.35 s compile). Reusable logic is an
  `Fn` with a layout (`blendLayer`: 14.6 KB, ~130 ms prepare for 4 layers).
- **`Actions` grows by group, one per phase** (`PresetActions & SettingsActions & ViewActions` in
  Phase 1; Phase 2 adds `PlaybackActions`, Phase 4 `LibraryActions`, Phase 7 `QueueActions`,
  Phase 8 `ExportActions`), so no phase implements actions whose modules do not exist yet.
- **Palette validation lives in `color/`:** `isHexColor` (oklab.ts) and `MIN/MAX_PALETTE_STOPS`
  (palettes.ts) are the single rules used by preset sanitize, the palette editor and storage.
- **Defaults tuned on screen:** `post.trails` defaults to 0.1 (it was 0.35): trails are a `max()`
  with the previous frame, so long trails stack copies of fast thin elements (rings, spinning
  bars) into contour lines. `palette.hueShift` defaults to 0 with no modulation (it was "low,
  ← energy"): any steady rotation drifts every palette away from its identity (Ice turned pink
  within a minute), so presets opt in deliberately.
- **TSL `Loop` and `If` only work inside an `Fn(() => ...)()`:** outside one they find no current
  stack and throw while the graph is built.
- **Shared layer helpers live in `src/layers/`:** `quads.ts` (instanced quads with a positive
  determinant) and `trigger.params.ts` (the remappable `trigger` select) serve several variants of
  different types, so they sit beside `common.params.ts` rather than in one type's folder.
- **`FrameContext` has no `motionDt`:** layers that integrate their own state (kickBursts) derive
  it from successive `ctx.motion` values. Add it to the contract only if a second layer needs it.
- **Catalog well-formedness is tested in `src/layers/catalog.test.ts`** (registry ↔ catalog parity,
  defaults within bounds, valid modulation sources), not in `tests/architecture.test.ts`, which
  stays free of DOM types.
- **Shortcuts ignore key repeats.** Phase 2's held keys (seek, volume) need an opt-in
  `ShortcutMatch.repeat`. The `is-pseudo-fullscreen` body class (fallback when the Fullscreen API
  is refused) gets its styles with the Phase 2 UI.
- **Browser check (M4, Chrome, DPR 2, 779×775):** Halo and Ring Pulse at 60 fps, 1.0–1.5 ms CPU,
  20 draw calls at 2.4 Mpx. Preset crossfade and Max ↔ Low quality switches: worst frame 17.7 ms
  (no hitch). `?webgl` looks the same at 60 fps; a forced context loss recreates the renderer and
  canvas in place and keeps rendering. Portrait viewports resize sharply. The fullscreen key could
  not be checked in the desktop app's browser pane, which never settles `requestFullscreen()`.
