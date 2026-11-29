use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use anyhow::Result;
use crossbeam_channel::{Receiver, Sender, unbounded};
use crate::presets::{Preset, Waveform as PresetWaveform, AdsrSettings, LfoShape as PresetLfoShape};

// Removed local Waveform and LfoShape in favor of crate::presets

#[derive(Copy, Clone, Debug, PartialEq)]
pub enum EnvelopeStage { Idle, Attack, Decay, Sustain, Release }


// Removed local Waveform and LfoShape in favor of crate::presets

#[derive(Copy, Clone, Debug)]
pub struct Filter { pub cutoff: f32, pub res: f32, ic1eq: f32, ic2eq: f32 }

impl Filter {
    pub fn new() -> Self { Self { cutoff: 20000.0, res: 0.1, ic1eq: 0.0, ic2eq: 0.0 } }
    pub fn process(&mut self, input: f32, sample_rate: f32) -> f32 {
        let g = (std::f32::consts::PI * self.cutoff / sample_rate).tan();
        let k = 2.0 - 2.0 * self.res.max(0.01).min(0.99);
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        let a3 = g * a2;
        let v3 = input - self.ic2eq;
        let v1 = a1 * self.ic1eq + a2 * v3;
        let v2 = self.ic2eq + a2 * self.ic1eq + a3 * v3;
        self.ic1eq = 2.0 * v1 - self.ic1eq;
        self.ic2eq = 2.0 * v2 - self.ic2eq;
        v2
    }
}

#[derive(Copy, Clone, Debug)]
pub struct SynthStatus { pub active_count: usize, pub last_freq: f32 }

pub enum SynthEvent {
    NoteOn { note: u8, velocity: u8 },
    NoteOff { note: u8 },
    UpdateParams(Box<Preset>),
}

#[derive(Copy, Clone)]
pub struct Voice {
    pub note: u8, pub freq: f32, pub phase: f32, pub velocity: f32, pub active: bool,
    pub osc1_env_level: f32, pub osc1_env_stage: EnvelopeStage,
    pub osc2_env_level: f32, pub osc2_env_stage: EnvelopeStage,
    pub osc1_filter: Filter, pub osc2_filter: Filter,
    pub osc1_lfo_phase: f32, pub osc2_lfo_phase: f32,
}

impl Voice {
    pub fn new() -> Self {
        Self {
            note: 0, freq: 0.0, phase: 0.0, velocity: 0.0, active: false,
            osc1_env_level: 0.0, osc1_env_stage: EnvelopeStage::Idle,
            osc2_env_level: 0.0, osc2_env_stage: EnvelopeStage::Idle,
            osc1_filter: Filter::new(), osc2_filter: Filter::new(),
            osc1_lfo_phase: 0.0, osc2_lfo_phase: 0.0,
        }
    }
}

pub struct SynthEngine {
    voices: [Voice; 8],
    next_voice: usize,
    sample_rate: f32,
    event_rx: Receiver<SynthEvent>,
    preset: Box<Preset>,
    last_freq: f32,
}

impl SynthEngine {
    pub fn new(sample_rate: f32, event_rx: Receiver<SynthEvent>) -> Self {
        Self {
            voices: [Voice::new(); 8], next_voice: 0, sample_rate, event_rx,
            preset: Box::new(Preset::default()),
            last_freq: 440.0,
        }
    }

    fn generate_lfo(shape: PresetLfoShape, phase: f32) -> f32 {
        match shape {
            PresetLfoShape::Sine => (phase * 2.0 * std::f32::consts::PI).sin(),
            PresetLfoShape::Saw => 2.0 * phase - 1.0,
            PresetLfoShape::Square => if phase < 0.5 { 1.0 } else { -1.0 },
            PresetLfoShape::Triangle => if phase < 0.5 { 4.0 * phase - 1.0 } else { 3.0 - 4.0 * phase },
        }
    }

    fn poly_blep(t: f32, dt: f32) -> f32 {
        if t < dt { let t = t / dt; t + t - t * t - 1.0 } else if t > 1.0 - dt { let t = (t - 1.0) / dt; t * t + t + t + 1.0 } else { 0.0 }
    }

    fn generate_wave(wave: PresetWaveform, phase: f32, dt: f32) -> f32 {
        match wave {
            PresetWaveform::Sine => (phase * 2.0 * std::f32::consts::PI).sin(),
            PresetWaveform::Saw => { let mut out = 2.0 * phase - 1.0; out -= Self::poly_blep(phase, dt); out }
            PresetWaveform::Square => { let mut out = if phase < 0.5 { 1.0 } else { -1.0 }; out += Self::poly_blep(phase, dt); out -= Self::poly_blep((phase + 0.5) % 1.0, dt); out }
            PresetWaveform::Triangle => if phase < 0.5 { 4.0 * phase - 1.0 } else { 3.0 - 4.0 * phase }
        }
    }

    fn process_events(&mut self) {
        while let Ok(event) = self.event_rx.try_recv() {
            match event {
                SynthEvent::NoteOn { note, velocity } => {
                    let freq = 440.0 * 2.0f32.powf((note as f32 - 69.0) / 12.0);
                    self.last_freq = freq;
                    let mut target_idx = None;
                    for (i, v) in self.voices.iter().enumerate() { if !v.active { target_idx = Some(i); break; } }
                    let idx = target_idx.unwrap_or_else(|| { let i = self.next_voice; self.next_voice = (self.next_voice + 1) % 8; i });
                    self.voices[idx].note = note; self.voices[idx].freq = freq; self.voices[idx].velocity = velocity as f32 / 127.0;
                    self.voices[idx].active = true; self.voices[idx].phase = 0.0;
                    self.voices[idx].osc1_lfo_phase = 0.0; self.voices[idx].osc2_lfo_phase = 0.0;
                    self.voices[idx].osc1_env_stage = EnvelopeStage::Attack; self.voices[idx].osc1_env_level = 0.0;
                    self.voices[idx].osc2_env_stage = EnvelopeStage::Attack; self.voices[idx].osc2_env_level = 0.0;
                    self.voices[idx].osc1_filter = Filter::new(); self.voices[idx].osc2_filter = Filter::new();
                }
                SynthEvent::NoteOff { note } => {
                    for v in &mut self.voices { if v.active && v.note == note {
                        v.osc1_env_stage = EnvelopeStage::Release; v.osc2_env_stage = EnvelopeStage::Release;
                    }}
                }
                SynthEvent::UpdateParams(new_preset) => {
                    self.preset = new_preset;
                }
            }
        }
    }

    fn process_envelope(level: &mut f32, stage: &mut EnvelopeStage, params: &AdsrSettings, sample_rate: f32) {
        match stage {
            EnvelopeStage::Idle => { *level = 0.0; }
            EnvelopeStage::Attack => { *level += 1.0 / (params.attack as f32 * sample_rate).max(1.0); if *level >= 1.0 { *level = 1.0; *stage = EnvelopeStage::Decay; } }
            EnvelopeStage::Decay => { *level -= (1.0 - params.sustain as f32) / (params.decay as f32 * sample_rate).max(1.0); if *level <= params.sustain as f32 { *level = params.sustain as f32; *stage = EnvelopeStage::Sustain; } }
            EnvelopeStage::Sustain => { *level = params.sustain as f32; }
            EnvelopeStage::Release => { *level -= *level / (params.release as f32 * sample_rate).max(1.0); if *level <= 0.001 { *level = 0.0; *stage = EnvelopeStage::Idle; } }
        }
    }

    pub fn next_sample(&mut self) -> f32 {
        self.process_events();
        let mut out = 0.0;
        
        let p = &self.preset;
        let filter1_cutoff = p.osc1_settings.filter_cutoff as f32;
        let filter2_cutoff = p.osc2_settings.filter_cutoff as f32;

        for voice in &mut self.voices { if voice.active {
            Self::process_envelope(&mut voice.osc1_env_level, &mut voice.osc1_env_stage, &p.osc1_settings.adsr, self.sample_rate);
            Self::process_envelope(&mut voice.osc2_env_level, &mut voice.osc2_env_stage, &p.osc2_settings.adsr, self.sample_rate);
            if voice.osc1_env_stage == EnvelopeStage::Idle && voice.osc2_env_stage == EnvelopeStage::Idle { voice.active = false; continue; }
            
            // Oscillator 1 LFO & Filter
            let dt_lfo1 = p.osc1_settings.lfo.rate as f32 / self.sample_rate;
            voice.osc1_lfo_phase = (voice.osc1_lfo_phase + dt_lfo1) % 1.0;
            let lfo_val1 = Self::generate_lfo(p.osc1_settings.lfo.shape, voice.osc1_lfo_phase);
            let mod1 = 2.0f32.powf(lfo_val1 * p.osc1_settings.lfo.depth as f32 * 5.0);
            
            // Oscillator 2 LFO & Filter
            let dt_lfo2 = p.osc2_settings.lfo.rate as f32 / self.sample_rate;
            voice.osc2_lfo_phase = (voice.osc2_lfo_phase + dt_lfo2) % 1.0;
            let lfo_val2 = Self::generate_lfo(p.osc2_settings.lfo.shape, voice.osc2_lfo_phase);
            let mod2 = 2.0f32.powf(lfo_val2 * p.osc2_settings.lfo.depth as f32 * 5.0);

            let dt = voice.freq / self.sample_rate;
            
            voice.osc1_filter.cutoff = (filter1_cutoff * mod1).clamp(20.0, 19500.0); 
            voice.osc1_filter.res = p.osc1_settings.resonance as f32;
            
            voice.osc2_filter.cutoff = (filter2_cutoff * mod2).clamp(20.0, 19500.0); 
            voice.osc2_filter.res = p.osc2_settings.resonance as f32;
            
            let v1 = voice.osc1_filter.process(Self::generate_wave(p.osc1_settings.waveform, voice.phase, dt) * voice.osc1_env_level * p.osc1_settings.level as f32 * 0.8, self.sample_rate);
            let v2 = voice.osc2_filter.process(Self::generate_wave(p.osc2_settings.waveform, voice.phase, dt) * voice.osc2_env_level * p.osc2_settings.level as f32 * 0.8, self.sample_rate);
            
            let mixed = (v1 + v2).tanh();
            out += mixed * voice.velocity;
            voice.phase = (voice.phase + dt) % 1.0;
        }}
        (out * 0.5).tanh()
    }

    pub fn get_status(&self) -> SynthStatus {
        SynthStatus { active_count: self.voices.iter().filter(|v| v.active).count(), last_freq: self.last_freq }
    }
}

pub fn start_audio_engine() -> Result<(cpal::Stream, Sender<SynthEvent>, Receiver<SynthStatus>)> {
    let (event_tx, event_rx) = unbounded();
    let (status_tx, status_rx) = unbounded();
    let host = cpal::default_host();
    let device = host.default_output_device().ok_or_else(|| anyhow::anyhow!("No output device found"))?;
    let config = device.default_output_config()?;
    let sample_rate = config.sample_rate().0 as f32;
    let mut engine = SynthEngine::new(sample_rate, event_rx);
    let status_tx_clone = status_tx.clone();
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => device.build_output_stream(&config.into(), move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
            for s in data.iter_mut() { *s = engine.next_sample(); }
            let _ = status_tx_clone.try_send(engine.get_status());
        }, |e| eprintln!("Audio error: {}", e), None)?,
        _ => anyhow::bail!("Unsupported sample format"),
    };
    stream.play()?;
    Ok((stream, event_tx, status_rx))
}
