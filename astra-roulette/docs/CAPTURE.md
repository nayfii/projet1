# Live capture — methods compared

| Method | Platforms | Source choice | Permission model | Status here |
|---|---|---|---|---|
| Screen Capture API `getDisplayMedia()` (browser / Electron renderer) | macOS, Windows, Linux | screen / window / tab, chosen by the user in the system picker | OS + browser prompt each session; macOS "Screen Recording" permission | **implemented** (UI) |
| Electron `desktopCapturer` + `setDisplayMediaRequestHandler` | macOS, Windows | same, picker supplied by the app | same OS permission | shell written (`desktop/`), **not run on macOS/Windows** |
| ScreenCaptureKit (macOS native) | macOS 12.3+ | window / display / region, lower overhead, per-frame timestamps | Screen Recording permission | not implemented (what Chromium uses underneath on recent macOS) |
| Windows Graphics Capture | Windows 10 1903+ | window / monitor | system picker, yellow border | not implemented (used underneath by Chromium) |
| WebRTC | — | transport, not a capture method | — | not needed: frames stay on the machine (loopback WebSocket) |

Choice: `getDisplayMedia` first, because one code path covers both systems, the user picks
exactly one source in the system dialog (other windows are never captured) and DRM-protected
content stays black — we do not work around that.

Pipeline: `requestVideoFrameCallback` → crop to the selected region → JPEG → loopback
WebSocket (`/ws/live`, 8-byte capture timestamp + image) → local engine. Newest frame wins:
if the engine is busy, older frames are dropped and counted.

Measured on the UI: real capture rate, native rate of the content (duplicate-frame detection:
the dataset is 25 fps content in a 30 fps container), dropped frames, per-stage delay.
A repeated frame is never counted as a new observation.

Limits: capture rate is bounded by the browser (usually 30–60 fps); a 60 fps capture of a
25 fps stream brings no extra information. Native ScreenCaptureKit/WGC bindings would reduce
copy overhead but were not needed to reach the processing budget.
