# Dramastic Plastic

Dramastic Plastic is a desktop software synthesizer built with Tauri and Rust. It features two oscillators, MIDI input, filter and LFO controls, presets, and an audio-reactive visualizer.

## More information

[Dramastic Plastic | muzoink](https://muzoink.com/apps/dramastic-plastic)

## Requirements

- Node.js and pnpm
- Rust and the platform prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/)

## Build

Install the JavaScript dependencies and build the desktop application:

```sh
pnpm install
pnpm tauri build
```

See [RULEBOOK.md](./RULEBOOK.md) for audio-engine architecture and real-time audio guidelines.

## License

Dramastic Plastic is licensed under the MIT License. See [LICENSE](./LICENSE).
