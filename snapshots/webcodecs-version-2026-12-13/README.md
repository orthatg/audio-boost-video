# WebCodecs sync prototype

Prototype, not production code. Plays the sync-test video with its own decoders so the sound can run through
any Web Audio effect chain and the picture still lands on the click.

## How it works
- `player.js` (classic script, exposes window.WCPlayer) demuxes the MP4 with mp4box.js (`mp4box.min.js`, a bundled build of mp4box 2.6.0), applies the edit list
  (AAC priming, B-frame offset), decodes all audio up front with `AudioDecoder` into one `AudioBuffer`
  (falls back to `decodeAudioData` where `AudioDecoder` is missing), and streams video through `VideoDecoder`,
  keeping at most ~12 decoded `VideoFrame`s and closing each one after it is drawn.
- Audio: `AudioBufferSourceNode -> Gain (0-600%) -> [Compressor] -> [Limiter worklet, 5 ms look-ahead] -> [Heavy worklet, +100 ms] -> tap -> destination`.
  The audio clock is the master.
- Picture: each animation frame asks `AudioContext.getOutputTimestamp()` which context time is at the speaker now,
  turns it into media time, subtracts the effect chain's latency, and draws the newest frame at or before that time
  (rounded to the nearest frame). No copied-frame ring buffer.
- Effect latency is measured, not trusted: whenever the chain changes, a click is pushed through a copy of the chain in an
  `OfflineAudioContext` and the delay is found by cross-correlation. This catches latency nobody declares: Chrome's
  `DynamicsCompressorNode` adds 6.0 ms of look-ahead and reports nothing.
- Measurement (same as the media-element page): `fx.js`'s tap worklet finds each click after the effects, and the time it
  reaches the speaker comes from `getOutputTimestamp`. Picture minus sound = time the click frame was drawn minus that.
  The frame-number barcode on screen at that moment gives the ruler reading as a cross-check.

## Automated tests
    npm install          # playwright-core (uses the installed Chrome; set CHROME=/path/to/chrome to change)
    npm test             # ~65 s; site/baseline/ is a copy of the media-element page for comparison; writes tests/results.json and prints a table
Headless Chrome uses a fake audio output, so these numbers test the logic and the browser's own clock, not a real speaker.
Pass = every click within one frame (16.7 ms) and the mean within half a frame. Two negative controls (ignore effect
latency, ignore all latency) must show the picture early by more than 80 ms, which proves the measurement can see an error.

The same 10 cases run in the page itself: tap "Run test suite" on a real device.

## Manual checklist for real devices (Mac Chrome, Mac Safari 26+, iPhone Chrome/Safari)
1. Open the page. The Decoders line should say `AudioDecoder`. On Safari older than 26 it says `decodeAudioData (fallback)`; note which.
2. Set the system volume low. Tap "Run test suite" once and leave the tab in front for about 75 seconds. On iPhone, check the
   silent switch does not mute it (the page asks for the playback audio session).
3. Expect 8 Pass and 2 Caught. Tap "Copy results" and paste them in the thread (includes browser, sample rate and latency).
4. By ear and eye, with Bluetooth headphones too: play at 600% with all three effects on. The yellow marker should sit on
   zero when you hear each click. Switch Picture timing to "ignore effect latency": the marker should jump about 100 ms right
   (picture early).
5. Pause, wait, Resume; drag the position slider; try -5 s / +5 s; turn Loop on near the end. The marker should stay on zero
   after each.
6. Open one of your own MP4 (H.264/AAC) videos: it should play with gain and effects. Click numbers only work with the test video.
7. Watch "Open VideoFrames now / max": it should stay under about 20 for the whole run.

## Measured on a real Mac (2026-12-13, MacBook Pro built-in speakers, macOS 27.2)
- Chrome 158: every sync click -8.3 to 0.0 ms by the browser's timestamps. A mic round trip (67.6 ms) bounds the true value at no more than about 19 ms later.
- Safari 27.2 leaves its output latency (18.5 ms) out of `getOutputTimestamp`. The player detects that and subtracts it. Even so, a two-browser mic test (`tests/duo.html`, where Chrome clicks on whole seconds and Safari on half seconds, one mic records both, and a Chrome vs Chrome control gave 0.0 ms) found Safari's sound 10.7 ±0.3 ms later than Chrome's. Safari's picture is therefore about 11 ms early by ear.
- That figure differs per machine, OS, browser and output device, so it isn't built in. The page has an optional "Extra speaker delay" field (default 0, remembered per browser) for it.
- In Low Power Mode Safari draws at 30 Hz. The player aims each frame at the middle of the measured display interval.

Browser support: VideoDecoder Chrome 94+, Safari 16.4+; AudioDecoder Chrome 94+, Safari 26+ (iOS follows Safari, and every
iOS browser uses WebKit). getOutputTimestamp is in Chrome and Safari; if it returns nothing the page falls back to
currentTime minus baseLatency plus outputLatency.
