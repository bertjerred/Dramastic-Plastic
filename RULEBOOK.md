# Dramastic Plastic: Audio Engine Rulebook

This document defines the strict architectural rules for the Dramastic Plastic audio engine. Adhering to these rules ensures absolute minimum latency, zero audio glitches (pops/clicks), and thread-safe operation in a Rust + Tauri environment.

---

## 1. The Golden Rule of the Audio Thread
The audio callback (the function that fills the buffer) is a **Real-Time Thread**. Any delay here causes a "dropout" or "glitch" in the audio.

**NEVER do the following inside the audio callback:**
- **NO Allocations**: No `Vec::new()`, `String::new()`, or anything that touches the heap. Pre-allocate all memory.
- **NO Blocking Locks**: Do not use `std::sync::Mutex` or `std::sync::RwLock`. If a lock is absolutely necessary, use a "TryLock" or, better yet, a lock-free data structure.
- **NO I/O**: No file reading, no network requests, no `println!` (printing is I/O!).
- **NO Syscalls**: Avoid any function that might trigger an OS context switch.

---

## 2. Thread Architecture
We operate with a clear separation of concerns across three distinct "planes":

1.  **The UI Plane (JavaScript/Tauri)**:
    - Handles user interaction and visualization.
    - Communicates with the Rust plane via Tauri commands (IPC).
    - **Rule**: Never send high-frequency data (e.g., raw waveforms) across the bridge unless absolutely necessary and throttled.

2.  **The Control Plane (Rust - MIDI/Worker Threads)**:
    - Receives hardware events (MIDI).
    - Manages complex state changes (e.g., loading a new sample).
    - **Rule**: Prepare everything here *before* sending a simple message to the Audio Plane.

3.  **The Audio Plane (Rust - Audio Callback)**:
    - Purely functional Digital Signal Processing (DSP).
    - **Rule**: Consumes events from the Control Plane via lock-free channels and updates local, pre-allocated state.

---

## 3. Communication & Queuing
- **Command Pattern**: Use Enums for messages (e.g., `SynthEvent::NoteOn`).
- **Lock-Free Queues**: Use wait-free, bounded SPSC (Single Producer Single Consumer) queues like `ringbuf`. Avoid unbounded channels as they may allocate under the hood.
- **Atomic Parameters**: For simple values (Volume, Filter Cutoff), use `std::sync::atomic::AtomicF32`. Always use `std::sync::atomic::Ordering::Relaxed` for independent parameters to avoid unnecessary CPU synchronization overhead.

---

## 4. State & Memory Management
- **Pre-allocation**: Initialize all voices, oscillators, and effect buffers during startup or when "loading" an instrument.
- **Voice Management**: Use a fixed-size array of voices. If you run out of voices, use a "voice stealing" algorithm (e.g., kill the oldest note) rather than allocating a new voice.
- **Zero-Cost Abstractions**: Leverage Rust's move semantics and lifetimes to ensure data is owned by the correct thread at the right time.

---

## 5. DSP & CPU Safety
- **Denormals/Subnormals**: Always disable denormal numbers (enable "Flush-To-Zero" and "Denormals-Are-Zero" CPU flags) in the audio thread. Exponential decays (like ADSR) can produce denormals, causing massive CPU spikes and dropouts.
- **Math Functions**: Avoid heavy transcendentals in the tight audio loop. Prefer fast approximations (e.g., fast `tanh` or lookup tables for exponential sweeps).

---

## 6. Race Conditions & Consistency
- **Single Source of Truth**: The Audio thread owns its internal state. The Control thread only *requests* changes via messages.
- **Order of Operations**: Ensure that parameters are updated *before* the triggers that use them (e.g., set the Oscillator frequency before the NoteOn event reaches the engine).

---

## 7. Windows-Specific Handling (COM/WASAPI)
- **Thread Affinity**: On Windows, certain audio/MIDI handles are non-`Send`. Always initialize and keep these handles on a dedicated "Manager" thread to avoid COM initialization errors across different threads.

---

## 8. Microsoft Store & Packaging (MSIX)
Targeting the Microsoft Store introduces strict requirements for security and stability.

- **WebView2 Offline Mode**: Configure `tauri.conf.json` to use the `offlineInstaller`. Store apps must be self-contained.
- **Capability Manifests**: If we add audio recording (microphone), the `microphone` capability MUST be declared in the Windows `appxmanifest`.
- **Identity Awareness**: Packaged apps have a "Package Identity". Avoid logic that depends on hardcoded local paths; use standard Windows "Known Folders" or Tauri's path resolver.
- **Hardware Stability**: The Store review process is rigorous. Ensure the engine handles device disconnection/reconnection without hanging or crashing.

---

> "A flawed engine is a beautiful synth that can never be played." 
> — Keep it real-time. Keep it Dramastic.
