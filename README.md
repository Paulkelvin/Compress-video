# Shrink a video

A video compressor that runs entirely in the browser. Files never leave the
device — there is no backend, no upload, no account, and no watermark.

Built with Next.js (App Router, static export), ffmpeg.wasm, and Tailwind.

## Running it

```bash
npm install     # also copies the ffmpeg.wasm core into public/ffmpeg
npm run dev     # http://localhost:3000
```

```bash
npm run build              # static export to out/
node scripts/serve-out.mjs # serve out/ with the required headers
npm test                   # Playwright end-to-end tests
```

`next start` cannot serve an `output: export` build, and the export needs
cross-origin isolation headers, so use `scripts/serve-out.mjs` to check a
production build locally.

## How you choose a size

Type the size you need — that's the main control, in KB or MB, defaulted to
about half of whatever was loaded. Under it sits a plain quality choice
(Light / Balanced / Maximum) for "just make it smaller, no particular number".

There are deliberately no destination presets. Platform limits change, so
shipping "WhatsApp: 16 MB" means shipping a number that goes stale; anyone who
needs 16 MB can type 16.

Two rules keep the tool honest about what it can do:

- **It never returns a file larger than the one it was given.** Re-encoding an
  already-efficient video can grow it. If that happens the encode is discarded
  and the original comes back untouched — but only when the output would have
  been the same content. If a trim or a resize was asked for, the original is
  not a substitute for it, however small it is.
- **If the file already meets the target, it doesn't offer to compress.** It
  says so and offers to save or share the file as it stands.

## Speed

Two things do most of the work, and neither costs quality:

- **The picture is scaled to suit the bitrate.** At a fixed target size, 720p
  genuinely looks better than 1080p — the same bits spread over 44% as many
  pixels — and fewer pixels is proportionally less encoding. "Automatic" picks
  the largest rung on the ladder that still has enough bits per pixel to hold
  up (`chooseAutoHeight` in `plan.ts`).
- **One pass by default.** Two passes cost roughly double the time to gain a
  few percent of size accuracy, so the single pass aims a little lower (a 10%
  margin rather than 4%) and gets there in half the time. "Most accurate size"
  under Speed restores two-pass.

Measured on a 720p 10-second clip (`scripts/benchmark.mjs`):

| | time | output |
|---|---|---|
| two passes, source resolution | 17.3s | 1311 KB |
| one pass, source resolution | 11.8s | 1135 KB |
| one pass, scaled to 480p | **8.3s** | 1093 KB |

Beyond that, encoding speed is bounded by ffmpeg.wasm itself, which runs a few
times slower than native ffmpeg. Trimming and dropping the picture size are the
two levers with real headroom left.

## Keeping audio in sync

This is the requirement the whole thing is judged on. Phone recordings, screen
captures and Zoom exports are almost always variable frame rate (VFR), and
re-encoding them naively makes audio slide against the picture over the length
of the video.

- **Every input is probed for VFR** before encoding, by comparing
  `r_frame_rate` against `avg_frame_rate`. An unknown or nonsense average
  counts as VFR — that is what WebM/Matroska screen recordings look like, and
  assuming CFR there is exactly what causes drift.
- **VFR sources encode with `-fps_mode cfr`**, so timestamps are normalised
  rather than passed through. `-r` is never applied without it.
- `-fflags +genpts` regenerates malformed timestamps, `-async 1` resamples
  audio onto the video timeline, and streams are mapped explicitly
  (`-map 0:v:0 -map 0:a:0`) so multi-track files can't pick up the wrong audio.
- **Audio is stream-copied by default.** It's small relative to video, and
  every re-encode is another chance to introduce drift. It's only re-encoded
  when the user lowers audio quality or the source codec can't go in an MP4.
- **Every encode is verified.** The output's video and audio stream durations
  are probed separately; if they differ by more than 100 ms the result is not
  returned. It re-runs once with CFR forced and the audio genuinely re-encoded
  against the normalised timeline. Both durations are logged to the console as
  `[sync] … drift=…ms`.
- The result screen has a **"Jump to the end"** control, because drift is
  invisible in the first ten seconds and obvious in the last ten.
- Both streams end together (`-shortest`). Rounding video to whole frames while
  audio keeps its own length leaves tails up to ~130ms apart — enough to trip
  the drift check on a file that plays in sync throughout.

**Only one preview player is ever audible.** Playing both at once means hearing
the same audio twice a few milliseconds apart, which sounds like an echo and is
easily mistaken for the compression having damaged the sound. The players also
release their sources on unmount: a `<video>` that has played claims the OS
"now playing" slot, and on iOS it otherwise lingers in Control Centre with the
page title, reopening the tab when tapped.

## Notes on ffmpeg.wasm

Five things about ffmpeg.wasm are worth knowing. Four of them cost real time to
work out and are load-bearing — removing any one breaks the app in a way whose
error message points somewhere else entirely.

**Encoder threads must be set explicitly.** Left alone, x264 asks for about
1.5× the core count, but the multi-threaded core has a fixed pthread pool sized
to the core count. The surplus threads never start and the encode dies partway
through the first frame with `null function or function signature mismatch`,
which looks like a corrupt build rather than a thread-count problem. Every
encode passes `-threads` capped to `navigator.hardwareConcurrency`
(`src/lib/video/threads.ts`).

**`ffprobe -v error` silences later encodes.** ffprobe and ffmpeg share one
wasm module, so the log level ffprobe sets persists. The `frame=… time=…` line
that drives the progress bar is logged at INFO, so after any probe it stops
being emitted and progress sits at zero. Encodes re-assert `-v info -stats`.

**The package's UMD build cannot be used.** `@ffmpeg/ffmpeg`'s `main` field
points at a prebuilt bundle with a build-time `file:///…` frozen in as its
`import.meta.url`. Anything resolved against it — the class worker, and the core
URL the pthread workers import — points at `file://`, which the Worker
constructor rejects. `scripts/build-workers.mjs` builds the class and its worker
from `dist/esm` instead, and the app loads that bundle at runtime.

**What the core can decode.** Confirmed by running `ffmpeg -decoders` against
the shipped build (`scripts/probe-codecs.mjs`): H.264, **HEVC**, VP8, VP9, AV1,
MPEG-4, Apple ProRes, plus AAC, MP3, Opus and Vorbis audio. HEVC being present
matters most — it means iPhone footage decodes natively, with no WebCodecs
detour. Encoding is libx264, libx265, VP8/VP9, AAC and Opus. A file whose codec
isn't on the decode list is rejected by name up front rather than failing
opaquely part-way through an encode.

**Null output must be `/dev/null`, not `-`.** A bare dash means stdout, and
ffmpeg.wasm has no stdout to write to — it aborts the whole module. This
matters for two-pass analysis passes.

Also worth knowing: `Aborted()` appears in the log after *every* successful run.
It's how the core exits, not an error.

### Where the work happens

`CompressorEngine` (`src/lib/video/engine.ts`) runs on the main thread, but no
encoding does: `FFmpeg` spawns its own dedicated worker for the core, which
spawns pthread workers for libx264. What's left on the main thread is parsing
log lines and awaiting promises. Wrapping this in a further worker was tried and
reverted — it buys nothing and only adds a level for the core's own workers to
resolve through.

Batches run strictly sequentially. Two encodes at once exhaust wasm memory and
take the tab with them.

### Files with no duration

Streamed WebM — anything from MediaRecorder, and many screen-capture tools —
carries no duration in its header, so ffprobe reports 0. Since every
target-size calculation divides by duration, the browser's own demuxer is asked
instead (`src/lib/video/measure-duration.ts`), which is effectively instant.
Decoding the whole file in wasm to find the last timestamp would take minutes on
a large video. If the duration still can't be established, size-targeting is
disabled with an explanation and quality-based encoding still works.

## Offline

A service worker (`public/sw.js`) caches the app shell and, on first use, the
ffmpeg core — the 32MB wasm is fetched lazily rather than precached so it never
stalls a first visit. After one successful run the app works with no connection
at all, which matters given how often "this video won't send" and "bad signal"
turn up together.

## Tests

`npm test` runs Playwright against a production build. The fixtures are
generated in the browser with `canvas.captureStream()` + `MediaRecorder`, which
produces genuinely variable-frame-rate video with audio — the same shape as a
screen recording, and the input that breaks naive tools. The suite checks that
the page is cross-origin isolated, that the workers are served as real
JavaScript rather than raw source, that a VFR clip compresses within the 100 ms
drift tolerance, that a silent video works, that a typed target is actually
met, that trimming applies, that a batch runs sequentially, that a file already
under target is offered as-is, that the output is never larger than the input,
and that an impossible target is refused before encoding starts.

To smoke-test a deployment rather than a local build:

```bash
BASE_URL=https://your-app.vercel.app npx playwright test
```

Nothing is uploaded — the fixtures are generated inside the browser — so this
is safe to point at a live site. It needs direct network access: behind an HTTP
proxy Chromium's connections are reset even where curl and Node succeed.

Set `localStorage.debug = "ffmpeg"` to echo raw ffmpeg output to the console.
`scripts/debug-run.mjs` drives the whole flow in a real browser and prints
everything.

## Deploying

Static export, no server functions. Import the repo at
[vercel.com/new](https://vercel.com/new) and accept the detected Next.js
settings — `vercel.json` supplies everything else.

The one thing that must be right is the headers. `SharedArrayBuffer` only
exists on a cross-origin-isolated page, so `vercel.json` sets:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Without them every visitor sees "This browser can't run the compressor",
whatever browser they are on. After the first deploy, confirm with:

```bash
curl -sI https://<your-deployment>/ | grep -i cross-origin
```

The same headers are declared in `next.config.ts` as well, because that is what
`next dev` reads — headers set there do not apply to an `output: export` build,
so the two files have to stay in sync.

The 32MB ffmpeg core is not in git. `postinstall` copies it out of
`node_modules`, and `prebuild` bundles the workers, so a clean clone builds
correctly with nothing extra to configure. `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD`
is set for the build so the test browsers aren't fetched during install.
