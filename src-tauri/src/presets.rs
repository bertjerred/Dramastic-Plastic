use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, Copy)]
pub enum Waveform {
    Sine,
    Saw,
    Square,
    Triangle,
}

#[derive(Serialize, Deserialize, Clone, Debug, Copy)]
pub enum LfoShape {
    Sine,
    Saw,
    Square,
    Triangle,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Metadata {
    pub preset_name: String,
    pub author: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AdsrSettings {
    pub attack: f64,
    pub decay: f64,
    pub sustain: f64,
    pub release: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LfoSettings {
    pub rate: f64,
    pub depth: f64,
    pub shape: LfoShape,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct OscSettings {
    pub waveform: Waveform,
    pub level: f64,
    pub adsr: AdsrSettings,
    pub filter_cutoff: f64,
    pub resonance: f64,
    pub lfo: LfoSettings,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ScopeSettings {
    pub scale: f64,
    pub offset: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Preset {
    pub version: u32,
    pub metadata: Metadata,
    pub osc1_settings: OscSettings,
    pub osc2_settings: OscSettings,
    pub scope_settings: ScopeSettings,
}

impl Preset {
    pub fn update_from_engine(&mut self, _other: &Preset) {
        // Implementation for partial updates if needed
    }
}

impl Default for Preset {
    fn default() -> Self {
        Self {
            version: 2,
            metadata: Metadata {
                preset_name: "Default Patch".to_string(),
                author: "Anonymous".to_string(),
            },
            osc1_settings: OscSettings {
                waveform: Waveform::Sine,
                level: 0.5,
                adsr: AdsrSettings {
                    attack: 0.1,
                    decay: 0.2,
                    sustain: 0.5,
                    release: 0.4,
                },
                filter_cutoff: 20000.0,
                resonance: 0.1,
                lfo: LfoSettings {
                    rate: 1.0,
                    depth: 0.0,
                    shape: LfoShape::Sine,
                },
            },
            osc2_settings: OscSettings {
                waveform: Waveform::Saw,
                level: 0.5,
                adsr: AdsrSettings {
                    attack: 0.1,
                    decay: 0.2,
                    sustain: 0.5,
                    release: 0.4,
                },
                filter_cutoff: 20000.0,
                resonance: 0.1,
                lfo: LfoSettings {
                    rate: 1.0,
                    depth: 0.0,
                    shape: LfoShape::Sine,
                },
            },
            scope_settings: ScopeSettings {
                scale: 1.0,
                offset: 0.0,
            },
        }
    }
}
