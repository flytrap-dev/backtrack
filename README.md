# Backtrack

A lightweight screen recorder for Windows. It keeps the last moments of your screen in memory and saves them when you press a shortcut.

[Download the latest setup](https://github.com/flytrap-dev/backtrack/releases/latest)

- Instant clips, full recordings and screenshots, each with its own shortcut
- Records a whole display or a single window, up to 120 fps
- Computer audio and microphone
- Built-in timeline editor: cut, reorder and join clips, change speed, freeze frames
- Text styles, fonts and animations, pictures, zooms, transitions and color looks
- Motion blur that follows the movement in the footage and keeps the HUD sharp
- Music, sound effects, fades, bass and treble
- Right-click anything on the timeline for its tools
- Lives in the tray

Needs a graphics card with a hardware H.264 encoder.

Setup is not code signed, so Windows may show a SmartScreen warning.

## Updating

Right-click Backtrack in the tray or in its window and choose **Check for updates**. You can also run a newer setup. Running setup again lets you update, repair or uninstall.

## Development

Needs Node.js and Rust.

```
npm install
npm run tauri dev
npm run tauri build
```

## Releasing

Releases are signed with the private key in `~/.tauri/backtrack.key`. Installed copies only accept updates signed with it.

```
npm version patch --no-git-tag-version
git commit -am "Release"
npm run release -- "What changed"
```

## License

[MIT](LICENSE)
