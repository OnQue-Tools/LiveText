# LiveText

Live translation overlay and teleprompter for broadcast use. Built for translators, captioners, and prompter operators.

Free and open source, no account required. Part of the [OnQue](https://onque.io) free tools.

## Download

Current version: **1.1.5** (Windows and macOS)

- **Windows:** [livetext-setup-win-1.1.5.exe](https://github.com/OnQue-Tools/LiveText/releases/download/v1.1.5/livetext-setup-win-1.1.5.exe)
- **macOS (Apple Silicon):** [livetext-mac-arm64-1.1.5.dmg](https://github.com/OnQue-Tools/LiveText/releases/download/v1.1.5/livetext-mac-arm64-1.1.5.dmg)

All versions are on the [Releases page](https://github.com/OnQue-Tools/LiveText/releases).

The macOS build is for Apple Silicon (M1 and later). On first open, allow it under **System Settings → Privacy & Security**.
macOS also asks once for the microphone: AI captions and voice follow need it, the rest of LiveText works without it.

## What it does

- AI live captions, offline on your own computer (downloadable language packs) or online with your own Soniox key
- Voice follow, where the teleprompter scrolls with the presenter's voice
- Hebrew-first with full RTL support and nikud
- Live overlay or teleprompter, with markers, presets, MIDI control and DOCX export
- The whole session is saved as you go and exports to Word

## Help and contact

More about the tools: <https://onque.io/#free-tools>

Contact: <support@onque.io>

This repository holds the source and, under Releases, the installers.

## Run from source

Needs Node.js with npm.

```
npm install
npm start
```

## Tests

```
npm test
```

`npm run eval` downloads a Hebrew speech model and scores it against the recording in `test-assets`.

## Build the installer

```
npm run dist:win
```

It runs the tests and the evaluation first, then electron-builder.

## Licence

Copyright © 2026 OnQue. LiveText is published under the MIT licence; the text is in [LICENSE](LICENSE).

The licence texts of the software LiveText ships with are in `licenses/`. The speech models are downloaded
separately as language packs and keep their own licences, listed in `model-list/licences/`.
