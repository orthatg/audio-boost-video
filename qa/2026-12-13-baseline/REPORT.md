# QA baseline: what is proven, what is assumed, what is wrong

**Date:** 2026-12-13, 20:41 to 20:52 UTC. **Commit audited:** `e206886` (main). No product code was changed.
**Machine:** MacBook Pro, macOS 27.2.1, on AC power, built-in speakers, system output volume 19%, display at 120 Hz.
**Browser:** Chrome 158.0.8127.109 (headed with sound, and headless muted). Safari was not run in this pass (it needs Mike's click; see the end).

## Verdict

| | Status | Evidence |
|---|---|---|
| The player schedules each frame where the browser's own audio clock says it should go, at every gain and effect setting, through pause, seek and loop | **Proven** (Chrome, this Mac) | 20 of 20 cases passed in two headed runs with sound, 10 of 10 headless, and the repo's `npm test` 16 of 16. Clicks were −8.3 to 0.0 ms ([chart](charts/headed-2026-12-13T20-43-12-099Z-per-click.svg)). |
| Effect latency is measured, and a 100 ms or 6 ms error in it moves the picture | **Proven** | Offline calibration reads compressor 6.0, limiter 5.0, heavy 100.0, all 111.0 ms, against 105 declared. The "ignore effect latency" control lands at −104 to −106 ms. |
| The test video is right: click sample and flash frame line up | **Proven, independently** | The browser's own demuxer (`decodeAudioData`, native `<video>`) puts all 20 clicks at n + 0.00002 s, identical to the player's mp4box path. Every click frame shows the flash and the right barcode, and the frame before is dark ([raw](raw/headed-2026-12-13T20-43-12-099Z-asset.json)). |
| The picture is in sync **with what you hear** | **Not proven. The suite cannot test it.** | Finding F1: the suite measures with the same clock it presents with. A 50 ms speaker error still passes. |
| Chrome's reported output latency is the real one | **Contradicted by the mic, size unknown** | The mic round trip is 71.0 ms. Chrome's own reported output plus input latency adds up to 85.6 ms, which is more than the whole round trip. Finding F3. |
| Media element page: Chrome "delay on +0.6 ms" | **Not reproduced** | Today it read +10.2 ms (one click +18.6). Earlier runs read +23, about 0, −1.7 and +0.6. Finding F5. |
| Safari numbers (−10.2 to +7.8, and the 10.7 ms mic result) | **Not rerun yet** | The files match the claims ([check](#claims-checked-against-their-files)). QA found that 10.7 ms is exactly one 512-frame Core Audio buffer. Finding F4. |

## Findings

### F1. The sync suite can't see an output-latency error (self-confirming), new issue #19
`index.html` `onClick()` takes the time a click is heard from `player.heardPerf()`, and the picture is drawn from `player.mediaAtSpeaker()`.
Both come from `player.outputTs()`, which is `getOutputTimestamp()` plus the Safari correction plus the optional extra delay. Any error in
that function moves the picture and the measurement by the same amount, so "picture minus sound" stays put.

**Mutation A** (`tools/run-qa.mjs`): the live player was told the speaker is 50 ms later than the browser says. That is the error a
browser under-reporting `outputLatency` would cause. The suite's mean was −4.4 ms in headed Chrome and +4.8 ms headless, and it
**passed**. The picture was really 50 ms off by construction.

So the published "Chrome −8.3 to 0.0 ms" and "Safari −10.2 to +7.8 ms" measure the frame scheduling and display quantization against the
browser's model. They do not measure sync at the ear. The page's own note says "browser-clock numbers, not a microphone", but the
README and the summaries read as sync results.

The measured "drawn" time `D` is also the rAF callback time, not when the frame lights up the panel. The compositor adds at least one
refresh, and nobody has measured how much more. The page says "up to one refresh" without evidence.

### F2. The thresholds catch less than they appear to, and two named effects pass undetected, new issue #19
Sweep of a picture-only error (mutation B, the measurement clock untouched), case "Gain 100%":

| Injected error ms | −20 | −12 | −8 | −4 | 0 | +4 | +8 | +12 | +20 |
|---|---|---|---|---|---|---|---|---|---|
| Headed mean ms | −26.5 | −16.8 | −8.9 | −9.4 | −2.7 / −5.5 | −0.4 | +4.2 | +11.3 | +13.6 |
| Headed verdict | fail | fail | fail | fail | pass | pass | pass | fail | fail |
| Headless mean ms | −27.4 | −12.3 | −4.5 | +2.7 | −4.1 | +7.8 | +7.6 | +12.8 | +23.9 |
| Headless verdict | fail | fail | pass | pass | pass | pass | pass | fail | fail |

([headed chart](charts/headed-2026-12-13T20-43-12-099Z-mutation.svg), [headless chart](charts/headless-2026-12-13T20-41-03-037Z-mutation.svg))

- The suite reliably catches 12 ms and more. Between 4 and 8 ms the result depends on the run's frame phase (a −4 ms error failed headed
  and passed headless). The ±8.3 ms mean limit is half a 60 fps frame, so this is expected, but nowhere is it written that errors under
  about 10 ms can pass.
- **Mutation C:** dropping the compressor's 6 ms undeclared look-ahead, the one the README highlights, **passed** headed (−6.1 ms) and
  failed headless (−13.3 ms). The suite does not reliably protect the feature it advertises. The unit test "effect latency is measured"
  does protect the calibration itself.
- The 5 clicks in a case are not independent samples. Clicks are 1.000 s apart, a whole number of 60 Hz and 120 Hz refreshes, so every
  click lands on the same refresh phase. The within-case spread is under 0.2 ms in most cases. "5 clicks pass" is one sample repeated.
  A start offset that varies by a fraction of a frame would fix this.
- For scale, the perceptual limits in [ITU-R BT.1359](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf)
  put detectability at +45 ms (sound early) to −125 ms (sound late). The suite's limits are much tighter, which is fine as a regression
  limit, but they are a design choice and should say so.

### F3. The microphone round trip contradicts Chrome's own reported latencies, comment on #12
[`tools/mic-loopback.mjs`](tools/mic-loopback.mjs) schedules the test click (at 0.9 peak) on the AudioContext clock and finds it in the
built-in mic's input on the same clock. Nothing in this uses `getOutputTimestamp`.

- Run 1: 20 of 20 clicks, round trip **71.0 ms** median (70.3 to 71.0, 1 ms bins). Run 2: 20 of 20, **72.0 ms** median, with one
  false onset at 25.3 ms. ([chart](charts/headed-mic-loopback-2026-12-13T20-47-28-869Z-mic.svg), [raw 1](raw/headed-mic-loopback-2026-12-13T20-47-28-869Z-mic.json), [raw 2](raw/headed-mic-loopback-2026-12-13T20-47-57-585Z-mic.json))
- Chrome reports output **31.3 ms** (from `getOutputTimestamp`) and mic input **54.3 ms** (`MediaStreamTrack.stats.latency`). Their sum,
  85.6 ms, is larger than the measured 71.0 ms, so at least one of them overstates by at least 14.6 ms.
- What this means for the picture depends on the input latency, which nothing here measures:

| Input latency assumed | True output latency | Chrome's picture vs the ear |
|---|---|---|
| 54.3 ms (Chrome's own report) | 16.7 ms | about 14.6 ms late |
| 51.5 ms (Core Audio fixed latency, no buffer) | 19.5 ms | about 11.8 ms late |
| 62.2 ms (Core Audio fixed + one 512-frame buffer) | 8.8 ms | about 22.5 ms late |
| 0 (physical lower limit) | at most 71.0 ms | at most 39.7 ms early |

  The README says "the true value may be up to about 19 ms earlier than Chrome assumes". That is the 51.5 ms row, and it rests on choosing
  51.5 ms. On any of the three plausible rows, Chrome's picture is late by 9 to 23 ms at the ear, near or past one frame.
- The earlier claim of a 67.6 ms round trip did not reproduce exactly (71.0 and 72.0 today). The reported output latency also differs
  between sessions (32 ms then, 28 ms today), so this is plausible, but it shows these numbers drift between sessions.
- The first attempt, with the click at 0.5 peak and the system volume at 19%, heard only 5 of 20 clicks. It is kept as
  `raw/*-mic-INVALID-clicks-too-quiet.json` and not used.

### F4. The Safari 10.7 ms residual is exactly one Core Audio IO buffer, comment on #9
[`tools/hal-latency.swift`](tools/hal-latency.swift) reads what Core Audio reports ([idle](raw/hal-latency-idle.json), [while Chrome plays](raw/hal-latency-while-chrome-plays.json)):

| Device | Device latency | Safety offset | Stream latency | Fixed total | IO buffer |
|---|---|---|---|---|---|
| MacBook Pro Speakers | 70 | 74 | 690 frames | **17.4 ms** | 512 frames = **10.67 ms** |
| MacBook Pro Microphone | 0 | 74 | 2399 frames | **51.5 ms** | 512 frames = 10.67 ms |

- The 17.4 and 51.5 ms in the notes are confirmed as Core Audio's fixed latencies **without** the IO buffer.
- The unexplained Safari residual from the two-browser test, 10.7 ±0.3 ms, equals one 512-frame buffer at 48 kHz (10.67 ms). That
  suggests Safari's `outputLatency` leaves out one IO buffer. It is a hypothesis to test on #9, by changing the buffer size or sample rate
  and seeing whether the residual follows. It is not proven.

### F5. The media-element baseline test can't fail, and its headline number doesn't repeat, comment on #2
- `tests/sync.test.mjs` "baseline: media-element page" only asserts `n >= 3`. The page could be 100 ms off and pass. It is labelled
  "reference", but it is the only automated check of that page.
- Chrome "delay on" today: +10.2, +10.3, +10.3, +10.3, +10.2, +9.5, **+18.6** ms headed, and +9.4 headless. `npm test` gave +6.3. The
  memory notes record +23, about 0, −1.7 and +0.6 on earlier runs. The value moves by about 20 ms between sessions, so "+0.6" should
  not be quoted alone. "Delay off" is steady at −29.3 ms, about the reported 33.3 ms base + output minus a few ms.
  ([chart](charts/headed-2026-12-13T20-43-12-099Z-media-element.svg))

### F6. `getOutputTimestamp` is unreliable right after `resume()`
Headless, the first of 40 samples said the speaker was 381.7 ms *ahead* of `currentTime` (`env.tsBehindCurrentMs.min` in
[raw](raw/headless-2026-12-13T20-41-03-037Z-suite.json)). Headed, it ranged 16.7 to 33.3 ms around a 30.2 ms median. The player starts
audio 60 ms after `play()` and uses the timestamp from the first frame. Nothing checks that it has settled. This belongs with #4
(recovery) and #6 (device changes).

### F7. Two sign conventions on one page
The on-screen ruler, the "Ruler ms" column and `fr` are negative when the picture is late. "Picture − sound" is positive when the picture
is late. Both sit in the same table. Pick one, or label both.

## Constant audit

Each value is classed by the rule in [../PLAN.md](../PLAN.md#2-the-constant-rule-no-magic-numbers). **Flag** means it needs a name and a
reason, a derivation, or a test.

| Value | Where | Class | Verdict |
|---|---|---|---|
| ±16.7 ms per click, ±8.3 ms mean | `sync.test.mjs` `FRAME`, page `FD` | Derived from 60 fps, hard-coded | OK as a choice, but hard-coded to the test video's 60 fps. The player already knows `fd` from the file. Not tied to the display rate (120 Hz here). What it catches is in F2. |
| −80 ms "caught" limit | page `CASES`, both controls | Unnamed | **Flag.** It is the 100 ms heavy effect minus a 20 ms margin, and is not written anywhere. It should be derived as `-heavy + margin` with the margin named. |
| 18.5 ms Safari correction | `player.js` comment only | Measured at run time | OK. The code uses the live `baseLatency + outputLatency`, not 18.5. The **detection** rule `lat > 0.002 && gap < lat/2` is a heuristic based on gaps of 0 to 3.3 ms seen in one Safari session (on #9). |
| 6 ms compressor latency | measured by `calibrateChain` | Measured | OK, and verified (6.0 ms). Chrome does not report it. The Blink header's default pre-delay is 256 frames (5.3 ms at 48 kHz), which does not match 6.0 ms, so measuring rather than citing was right. |
| Compressor −24 dB, knee 12, ratio 4, attack 3 ms, release 150 ms | `buildChain` | Unnamed | **Flag** (minor). These are design choices with no stated reason. |
| 5 ms limiter look-ahead | `buildChain` | Choice, declared and measured | OK (5.0 measured = 5.0 declared). Ceiling 0.89 is −1.0 dBFS, which should be stated as such. Release 80 ms is unnamed (#7). |
| 100 ms heavy effect | page, tests | Test choice | OK, a stand-in latency. |
| Calibration buffer 0.6 s, click at 0.05 s | `calibrateChain` | Unnamed | **Flag.** It sets the largest effect latency it can measure, 0.6 − 0.05 − 0.005 = 545 ms. Above that, the argmax silently returns a wrong lag. Calibration also runs at gain 1 while playback runs up to 6. That is fine for a fixed pre-delay, but it is an assumption. |
| 12 decoded frames per pump | `_pump` | Unnamed | **Flag.** It is 200 ms of 60 fps video. The test limits `maxOpen <= 24` and `now <= 16` are not derived from 12. Measured max open: 17. |
| 0.06 s audio start lead | `_startAudio` | Unnamed ("small lead") | **Flag.** It must cover the render quantum plus main-thread jitter. Nothing shows 60 ms is the right size. |
| 2000 ms pre-roll timeout | `_startWhenReady` | Unnamed | **Flag** (#4). The comment says real decoders took up to 650 ms. |
| 48 canvases of 960×540 | media-element page | Unnamed | Covered by #5. It is about 99.5 MB of pixels and caps the delay at 800 ms. |
| 51.5 ms mic input latency | `mic-analyze.py` argument | OS report | Verified as Core Audio fixed input latency, **excluding** the 10.7 ms buffer. The choice changes results by about 11 ms (F3). |
| Click detector: 0.03 level, 9600-sample hold-off | `fx.js`, `tap.js` | Unnamed | **Flag.** 9600 samples is 200 ms only at 48 kHz (218 ms at 44.1 kHz). The 0.03 level means clicks are lost below 20% gain (0.15 × 0.2 = 0.03). |
| Mic detectors: 0.02, 12× noise floor, 9600 or 24000 hold-off | `manual-harness.mjs` | Unnamed | **Flag** (analysis only). |
| `drawLog` 240 entries, match window H − 600 ms / tc + 0.5 s, pending 2000 ms | page | Unnamed | **Flag** (minor). 240 entries is 4 s at 60 Hz but 2 s at 120 Hz. |
| Barcode threshold 384 | page | Derived | OK: half of 3 × 255. |
| Asset: 1290 frames, click at 1.000 s | `sync.test.mjs` | Derived from `gen.py` | OK, and verified independently (above). |
| `extraOutSec` test uses 10.7 ms | `sync.test.mjs` | Test value | OK. It is a plumbing test that asserts on a value it set, so it proves only that the value is wired through. |

## Tests run, with output

```
# repo's own suite, headless and muted
cd webcodecs && OUT=../qa/2026-12-13-baseline/raw/npm-test-headless-results.json npm test
ℹ tests 16  ℹ pass 16  ℹ fail 0          (full output: raw/npm-test-headless-output.txt)

# QA runner, headless and muted (1 run)
RUNS=1 node qa/2026-12-13-baseline/tools/run-qa.mjs
passed 10 of 10; non-control clicks -6.7..+7.2 ms; controls -104.4, -133.1; mutation A PASS (blind)

# QA runner, headed Chrome with sound (2 runs, screenshots)
HEADED=1 RUNS=2 MIC=1 SHOTS=1 node qa/2026-12-13-baseline/tools/run-qa.mjs
run 1 passed 10 of 10, clicks -7.4..-1.0 ms; run 2 passed 10 of 10, clicks -8.3..-0.0 ms
controls -104.4/-136.1 and -105.7/-135.3; mutation A PASS (blind), C PASS (blind)
display 120 Hz (rAF median 8.3 ms); reported base 5.3 + output 28.0 ms

# microphone loopback, headed, twice
node qa/2026-12-13-baseline/tools/mic-loopback.mjs 20 0.9
matched 20 of 20 | round trip ms median 71.0 min 70.3 max 71.0 | reported output 31.3, Chrome input 54.3
matched 20 of 20 | round trip ms median 72.0 min 25.3 max 72.3

# Core Audio
swift qa/2026-12-13-baseline/tools/hal-latency.swift
output fixed 17.375 ms (+512-frame buffer = 28.04); input fixed 51.52 ms (+buffer = 62.19)
```

## Charts and screenshots

- Per click, per case, two headed runs: ![per click](charts/headed-2026-12-13T20-43-12-099Z-per-click.svg)
- Mutation sweep, headed: ![mutation](charts/headed-2026-12-13T20-43-12-099Z-mutation.svg)
- Mic loopback: ![mic](charts/headed-mic-loopback-2026-12-13T20-47-28-869Z-mic.svg)
- Negative controls: [headed](charts/headed-2026-12-13T20-43-12-099Z-controls.svg), [headless](charts/headless-2026-12-13T20-41-03-037Z-controls.svg)
- The canvas as it stood at the first animation frame after each click was heard (600%, all effects), 7.5 to 8.3 ms after the heard
  time. The ruler reads 0.0 ms on all four:
  [1](screenshots/headed-2026-12-13T20-43-12-099Z-canvas-at-click-1.png), [2](screenshots/headed-2026-12-13T20-43-12-099Z-canvas-at-click-2.png),
  [3](screenshots/headed-2026-12-13T20-43-12-099Z-canvas-at-click-3.png), [4](screenshots/headed-2026-12-13T20-43-12-099Z-canvas-at-click-4.png).
  These show the same browser-clock result as the suite (F1), not what an eye sees.
- Full page after the suite: [WebCodecs](screenshots/headed-2026-12-13T20-43-12-099Z-webcodecs-page-after-suite.png), [media element](screenshots/headed-2026-12-13T20-43-12-099Z-media-element-page.png)

No screen recording is included. A screen recording has no reliable audio-to-picture timing of its own, so it would look like proof
without being proof. The plan's camera test (PLAN.md section 4) is the right demo.

## Claims checked against their files

| Claim | File | Matches? |
|---|---|---|
| Chrome WebCodecs −8.3 to 0.0 ms, 16/16 | `results-mac-chrome-speakers-run4-fixed.json` | Yes: −8.30 to −0.04, controls −105.7 and −137.5. Reproduced today: −8.3 to −0.0. |
| Safari −10.2 to +7.8 ms | `results-mac-safari-run4-fullpower.json` | Yes: −10.19 to +7.81. Safari's offsets repeat to 0.01 ms within a case (for example −5.85 ×5), which fits F2's phase-locking. |
| Media element Chrome on +0.6, off −35 | `results-mac-chrome-speakers-run5-baselinefix.json` | Yes: +0.6 (one click +7.7), −35.0. **Not reproduced today** (F5). |
| Media element Safari on +15..+48, off +77..+95 | `results-mac-safari-baseline-fixed.json` | Yes: +14.8..+48.1, +76.9..+94.9. |

## What QA could not do in this pass

- **Safari:** needs Mike to press the button on the harness page. Then QA reruns the suite and mutation A by hand, and the mic loopback.
- **A camera test** (PLAN.md section 4.1), the only test that would settle F1 and F3: needs an iPhone in slow motion pointed at the screen.

## Reproduce

All tools are in [`tools/`](tools/) and run from the repo root (commands above). They serve `webcodecs/site/` unchanged and patch only the
live page objects in memory. Raw JSON for every run is in [`raw/`](raw/).
