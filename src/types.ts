export enum Waveform {
  Sine = "Sine",
  Saw = "Saw",
  Square = "Square",
  Triangle = "Triangle",
}

export interface Metadata {
  preset_name: string;
  author: string;
}

export interface AdsrSettings {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

export interface OscSettings {
  waveform: Waveform;
  level: number;
  adsr: AdsrSettings;
}

export interface LfoSettings {
  rate: number;
  depth: number;
}

export interface ScopeSettings {
  scale: number;
  offset: number;
}

export interface Preset {
  version: number;
  metadata: Metadata;
  osc1_settings: OscSettings;
  osc2_settings: OscSettings;
  lfo_config: LfoSettings;
  filter_cutoff: number;
  scope_settings: ScopeSettings;
}
