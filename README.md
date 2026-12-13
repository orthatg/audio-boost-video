# audio-boost-video

Goal is to apply heavy audio processing to a video and play it back with no desync. I've built several applications with live streaming or playing back multiple videos. Trying different methods to see if Claude can come up with a better solution than what I have done in the past.

Browser prototypes that boost a video's audio up to 600% through Web Audio (gain, compressor, limiter, other effects) and keep the picture in sync by delaying it by the browser's measured audio output latency. These are prototype, not production code.

## What's here

| Folder | What it is |
|---|---|
| `webcodecs/` | WebCodecs player: decodes the video and audio itself, the audio clock drives the picture, and the effect latency is measured. Includes the automated tests. [Details](webcodecs/README.md) |
| `real-video/` | Media-element player: a `<video>` element routed into Web Audio, with copied frames delayed by the reported latency. A copy lives in `webcodecs/site/baseline/` for the tests. |
| `snapshots/webcodecs-version-2026-12-13/` | Tagged WebCodecs version |
| `index.html` | Test index: links to every test page |
| `v1.html` | First version (v1), kept for reference |
| `issues/` | Ticket drafts filed as GitHub issues |

Published pages: [WebCodecs player](https://claude.ai/artifact/A7Aw4b9cR6SaKp5UVevtSJ), [media-element player](https://claude.ai/artifact/QViZ6sGsq5SJFyXJDqtRBq).

## Run it

```bash
node serve.mjs          # test index at http://127.0.0.1:8000/
cd webcodecs && npm install
npm test                 # headless Chrome, muted, about 70 s
HEADED=1 npm test        # visible Chrome, real speakers
node tests/manual-harness.mjs 8765   # serves the pages for Safari at http://127.0.0.1:8765/
```

The tests use the installed Google Chrome. Set `CHROME=/path/to/chrome` to use a different one.

## Measured on a MacBook Pro (built-in speakers, 2026-12-13)

Positive values mean the picture is late. The target is every click within one frame (±16.7 ms).

| Player, browser | Picture minus sound |
|---|---|
| WebCodecs, Chrome 158 | -8.3 to 0.0 ms |
| WebCodecs, Safari 27.2 | -10.2 to +7.8 ms, plus about 11 ms of unreported speaker delay measured with a mic |
| Media element, Chrome 158 | about 0 ms with the delay on, -35 ms with it off |
| Media element, Safari 27.2 | +15 to +48 ms with the delay on, not fixed (see issue #2) |

Machine-specific speaker delay can be set in each page's optional "Extra speaker delay" field.

## Work

[Open issues](https://github.com/orthatg/audio-boost-video/issues)
