# QA plan: how each ticket fix gets verified

Written 2026-12-13 by the QA agent, which is separate from the agents that write the code. Nothing a fix's author claims counts
until QA reproduces it. The first audit and its evidence are in [2026-12-13-baseline/REPORT.md](2026-12-13-baseline/REPORT.md).

## 1. What a fix must show to pass

A ticket is verified only when all of these hold. QA posts the result as a comment on the ticket, with links to the evidence
committed under `qa/<date>-issue-<n>/`.

1. **The defect is reproduced first.** Before the fix, QA (or the PR) shows the failure with a command and its output, a
   screenshot, or a recording. A fix for a failure nobody has seen cannot be verified, only reviewed.
2. **A test that fails without the fix and passes with it.** QA runs the new or changed test on the parent commit and on the fix,
   and records both outputs. A test that passes on both is not evidence (see section 3).
3. **Numbers are measured on a real device, not estimated.** Sync results come from headed Chrome with sound on this Mac, and from
   Safari through `webcodecs/tests/manual-harness.mjs`. Headless runs are muted and only test logic. Each sync result lists the
   device, OS, browser version, sample rate, reported `baseLatency` and `outputLatency`, display rate, and power state.
4. **At least two runs.** One run cannot show spread. QA reports the per-click values, the mean, the min and max, and the number of
   clicks, never only a pass or fail.
5. **Charts and screenshots are attached** for anything that touches timing or the picture: per-click offsets per case, and the
   canvas as it stood when a click was heard. `qa/2026-12-13-baseline/tools/charts.mjs` makes the standard charts.
6. **Nothing regresses.** The full `npm test` suite (headless, muted) and the QA runner (`tools/run-qa.mjs`, headed) are rerun, and the
   numbers are compared with the last verified baseline. A mean that moves by more than 2 ms, or any per-click value that moves by
   more than one display refresh, needs an explanation.
7. **Product code and tests only change in the fix's PR.** QA never edits product code. QA adds its own probes under `qa/`.
8. **Every new constant passes the constant rule** (section 2).

A fix gets one of three verdicts: **verified** (all of the above), **verified with limits** (passes, but some part could not be
checked, for example no Windows machine; the comment says which), or **not verified** (with the failing evidence).

## 2. The constant rule (no magic numbers)

Every number in product code, tests and analysis scripts must be one of:

| Kind | Example | What QA checks |
|---|---|---|
| **Derived** from other values | `FRAME = 1000 / 60` from the test video's frame rate | The formula is in code, not a pasted result. The input is read from the media or the browser where it can be (for example the fps from the file, the display interval from rAF). |
| **Measured** at run time | the effect chain latency from the offline click | The measurement is logged, and a test shows it changes when the thing it measures changes. |
| **Cited** to a spec, OS or vendor doc | Core Audio's `kAudioDevicePropertyLatency` | The link or API name is in a comment next to the value. |
| **A named design choice** with its reason | the limiter ceiling 0.89 (−1 dBFS) | It has a name, a one-line reason, and the range that would still work. QA tries a value at each end of that range. |

Anything else is flagged on the ticket that owns it. Hard-coded per-browser offsets are rejected outright (Mike's rule): a
correction must come from something the browser or OS reports at run time, or from the user's optional offset.

How QA finds them: `qa/tools/find-constants.sh` lists every numeric literal in `webcodecs/site`, `webcodecs/tests`,
`real-video` and the root pages, minus 0, 1, 2 and obvious indexes. QA diffs that list between the parent commit and the fix,
so every new number in a PR shows up and gets one of the four labels above in the verification comment.

## 3. Catching self-confirming tests

The current sync suite measures with the same clock it presents with (see the baseline report, finding F1). Every timing test in
a fix is checked for this:

1. **Same-clock check.** QA writes down where the test's "expected" time and "observed" time come from. If both come from
   `getOutputTimestamp`, `outputLatency` or the same correction function, the test can only prove internal consistency, and the
   verification comment says so in those words.
2. **Mutation check.** QA injects a known error into the live page (as `tools/run-qa.mjs` does: shift the picture clock, shift
   the output-latency estimate, drop the compressor's look-ahead) and runs the test. The test must fail for every error larger
   than its stated limit. A test that still passes with the error in place cannot see that error, and the PR has to say so or fix
   it.
3. **Negative control on every new test.** Each new test needs a case that must fail, and that case must fail for the right reason
   (QA checks the measured value, not only the boolean).
4. **Thresholds tie to a stated limit.** Every pass limit says what it is derived from (one video frame, one display refresh,
   a perceptual threshold with a citation), and QA's mutation sweep shows what size of error the limit actually catches.
5. **Can't-fail patterns are rejected:** asserting on a value the test itself set, comparing a number with itself after a round
   trip through the same code, `assert.ok(r.pass)` where `pass` was computed by the code under test without its inputs also
   being checked, and timeouts that end a wait and then still pass with fewer samples than asked.

## 4. Independent evidence for sync, in order of strength

1. **Camera + microphone of the screen and speaker** (strongest, needs Mike): an iPhone in slow motion (240 fps) films the
   screen while it plays. Its own microphone records the click. The video frame where the flash appears, against the audio
   onset, gives picture-minus-sound with no browser clock involved. The phone's own A/V offset is checked first by filming a
   clap. QA will ask for this once per platform when a sync ticket lands.
2. **Microphone loopback** (QA can run it here): a click is scheduled at a known context time, and the Mac's mic hears it. The
   round trip bounds the true output latency from above. It cannot split output and input latency, so it gives a bound, not an
   exact value. Core Audio's reported input latency (`tools/hal-latency.swift`) narrows it, but that is a report, not a
   measurement.
3. **Two-browser mic test** (`webcodecs/tests/duo.html`): compares two browsers' speaker delays with one mic, with a same-browser
   control. Good for relative errors between browsers.
4. **Browser-clock suite** (`npm test`, the in-page suite): proves the frame scheduling matches the browser's model. It is
   necessary but not sufficient.

A sync claim in a README or ticket must say which of these backs it.

## 5. Per-ticket checks

| # | Ticket | What QA needs to see |
|---|---|---|
| 1 | Content scope: DRM and CORS | A written decision with the cases it covers. A page that tries a cross-origin video without CORS and an EME video, with the observed error for each, screenshots. |
| 2 | Hybrid player spike | Sync numbers by the browser clock and by mic loopback in Chrome and Safari for the hybrid player, at 100%, 600% and all effects, with the mutation checks passing. The media-element Safari gap (+15..+48 / +77..+95 ms) is either explained with a measurement or shown gone. |
| 3 | Streaming demux and audio | Time to first frame and peak memory for a long file (QA uses a 2-hour file), before and after. Sync unchanged within section 1 rule 6. Seeks into not-yet-loaded ranges tested. |
| 4 | Recover after background tab or decoder loss | A scripted repro (hide the tab for 30 s, force `VideoDecoder` errors, close the decoder) with the offset of the first five clicks after recovery. The pre-roll's 2000 ms timeout is either justified or replaced. |
| 5 | Media-element: VideoFrame queue | Memory before and after (the 48×960×540 ring is about 99.5 MB of canvas pixels), native-resolution check on a 1080p and 4K file, the largest supported picture delay derived rather than fixed, and the Safari numbers rerun. |
| 6 | Output device changes | Switch speakers to Bluetooth and back while playing, with `outputLatency` logged before and after and the sync recovered within a stated time. Mic loopback on each device. |
| 7 | Always-on limiter | A test at 600% with a full-scale signal that shows zero samples at or above 1.0 after the chain, and the limiter's latency measured and in the picture delay. |
| 8 | Glitch-free chain changes | A recording of the output while effects toggle, checked for discontinuities (sample-to-sample jump above a stated limit) and for the picture delay moving at the same moment as the audio. |
| 9 | Safari correction observable and tested | A test that fails when the correction is removed and when it is applied twice. The detection threshold (`lat / 2`) justified by measured gaps. Explain or measure the 10.7 ms residual (QA found it equals one 512-frame Core Audio buffer at 48 kHz; see the baseline report). |
| 10 | Native player features | Each feature checked by hand with a screenshot: captions, fullscreen, picture-in-picture, keyboard, media session, scaling. |
| 11 | Autoplay and gesture flow | Chrome, Safari and iOS Safari, cold load, with the page's state after each step, screenshots. No hidden autoplay flags in the test. |
| 19 | Sync tests share one clock | Mutations A (50 ms speaker error) and C (compressor look-ahead dropped) from `tools/run-qa.mjs` make the suite fail, or the README states that it can't see them. An independent acoustic check exists, and clicks vary in display phase. The media-element test asserts a limit. |
| 12-16 | Device tests | Raw JSON from the harness, the standard charts, and the environment block from section 1 rule 3. Bluetooth (#13) needs the mic loopback, because Bluetooth latency is the case where reported values are least trusted. |

## 6. How QA runs things

- Headless, muted, any time: `cd webcodecs && npm test`
- Headed Chrome with sound (opens a window on Mike's screen): `HEADED=1 RUNS=2 MIC=1 SHOTS=1 node qa/2026-12-13-baseline/tools/run-qa.mjs`
- Charts from a run: `node qa/2026-12-13-baseline/tools/charts.mjs qa/2026-12-13-baseline/raw/<prefix> "<label>"`
- Core Audio's reported latencies: `swift qa/2026-12-13-baseline/tools/hal-latency.swift`
- Safari: `cd webcodecs && node tests/manual-harness.mjs 8765`, then Mike opens `http://127.0.0.1:8765/` in Safari and presses the
  yellow button. QA cannot click inside Safari, so it asks Mike each time.
