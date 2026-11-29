const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

let midiSelectEl, refreshBtnEl, statusEl;
let presetDropdownEl, saveAsBtnEl, presetModalEl, presetNameInputEl, confirmSaveBtnEl, cancelSaveBtnEl;
let aboutBtnEl, closeAboutEl, aboutOverlayEl;
let osc1WaveEl, osc1LevelEl, osc2WaveEl, osc2LevelEl;
let osc1LpfEl, osc1ResEl, osc2LpfEl, osc2ResEl;
let osc1LfoRateEl, osc1LfoDepthEl, osc1LfoShapeEl;
let osc2LfoRateEl, osc2LfoDepthEl, osc2LfoShapeEl;
let osc1AdsrP5, osc2AdsrP5;

// CENTRALIZED STORE (Unified Preset Schema)
const WAVEFORMS = ["Sine", "Saw", "Square", "Triangle"];
const LFO_SHAPES = ["Sine", "Saw", "Square", "Triangle"];

let synthState = {
  version: 2,
  metadata: { preset_name: "Default Patch", author: "Anonymous" },
  osc1_settings: {
    waveform: "Sine",
    level: 0.144,
    adsr: { attack: 0.3, decay: 0.8, sustain: 0.45, release: 1.2 },
    filter_cutoff: 187,
    resonance: 0.1,
    lfo: { rate: 0.8, depth: 0.85, shape: "Square" }
  },
  osc2_settings: {
    waveform: "Saw",
    level: 0.109,
    adsr: { attack: 0.02, decay: 1.4, sustain: 0.3, release: 0.8 },
    filter_cutoff: 2450,
    resonance: 0.15,
    lfo: { rate: 1.2, depth: 0.9, shape: "Sine" }
  },
  scope_settings: { scale: 1.0, offset: 0.0 },
  // Runtime state (not saved in preset)
  activeVoiceCount: 0,
  lastVoiceCount: 0,
  lastNoteTriggerTime: 0,
  visualAlphaLerp: 0,
  lastFreq: 440
};

const INIT_STATE = JSON.parse(JSON.stringify(synthState));

const logMap = (val, min, max) => min * Math.pow(max / min, val);
const inverseLogMap = (val, min, max) => Math.log(val / min) / Math.log(max / min);

const COLORS = {
  ORANGE: "#ff8c00",
  CYAN: "#00d2ff",
  WHITE: "#ffffff"
};

class GeometricParticle {
  constructor(p, color, oscIndex) {
    this.p = p;
    this.color = color;
    this.oscIndex = oscIndex;
    this.pos = p.createVector(p.random(p.windowWidth), p.random(p.windowHeight));
    this.vel = p.createVector(p.random(-1, 1), p.random(-1, 1));
    this.size = 24;
    this.noiseOffset = p.random(1000);
  }

  update() {
    const settings = synthState[`osc${this.oscIndex}_settings`];
    if (!settings) return;

    // AUDIO REACTIVITY: Note Boost (Sluggish base, but snappy jump)
    const noteBoost = synthState.activeVoiceCount > 0 ? 3.0 : 0.4;
    
    // Frequency Influence: Ultra-lazy wandering
    const freqScale = this.p.map(synthState.lastFreq, 50, 2000, 0.0002, 0.001, true);

    // Speed: Sluggish, tied to Cutoff AND Volume Level
    const volumeFactor = this.p.map(settings.level, 0, 1, 0.2, 1.5);
    const baseSpeed = this.p.map(Math.log(settings.filter_cutoff), Math.log(50), Math.log(20000), 0.1, 4);
    const speed = baseSpeed * noteBoost * volumeFactor;
    
    // Size pulse based on LFO (Bigger, blobbier)
    const lfo = settings.lfo;
    const lfoPulse = Math.sin(this.p.frameCount * 0.05 * lfo.rate) * lfo.depth * 15;
    
    // UNISON NOTE PULSE: Quick decay expansion
    const timeSinceNote = Date.now() - synthState.lastNoteTriggerTime;
    const notePulse = Math.exp(-timeSinceNote / 150) * 30; // Snappy 150ms decay
    
    this.size = Math.max(8, 24 + lfoPulse + notePulse);

    // LFO RATE: Controls how fast the "wind" currents shift
    const noiseEvolution = this.p.map(lfo.rate, 0, 1, 0.002, 0.04);
    const n = this.p.noise(this.pos.x * freqScale, this.pos.y * freqScale, this.p.frameCount * noiseEvolution + this.noiseOffset);
    
    const angle = n * this.p.TWO_PI * 4;
    const steer = p5.Vector.fromAngle(angle);
    
    // LFO RATE: Adds a rotational "orbit" to the steering
    if (lfo.depth > 0) {
        const spin = this.p.map(lfo.rate, 0, 1, 0, 0.8);
        steer.rotate(Math.sin(this.p.frameCount * 0.05 * lfo.rate) * lfo.depth * spin);
    }
    
    // RESONANCE: Adds turbulence/noise to steering
    if (settings.resonance > 0.1) {
        const turb = p5.Vector.random2D().mult(settings.resonance * 2);
        steer.add(turb);
    }

    // WAVEFORM Influence
    if (settings.waveform === "Square") {
        // Orthogonal snapping for Square waves
        const snappedAngle = Math.round(steer.heading() / (this.p.PI / 4)) * (this.p.PI / 4);
        steer.setHeading(snappedAngle);
    }
    
    this.vel.lerp(steer, 0.02); // Much more sluggish turning
    this.pos.add(p5.Vector.mult(this.vel, speed));

    // Jitter for Saw/Triangle
    if (settings.waveform === "Saw" || settings.waveform === "Triangle") {
        const jitterAmount = settings.waveform === "Triangle" ? 2 : 5;
        this.pos.x += this.p.random(-jitterAmount, jitterAmount) * settings.level;
        this.pos.y += this.p.random(-jitterAmount, jitterAmount) * settings.level;
    }

    // Wrap
    if (this.pos.x < 0) this.pos.x = this.p.width;
    if (this.pos.x > this.p.width) this.pos.x = 0;
    if (this.pos.y < 0) this.pos.y = this.p.height;
    if (this.pos.y > this.p.height) this.pos.y = 0;
  }

  display() {
    const settings = synthState[`osc${this.oscIndex}_settings`];
    if (!settings) return;

    const isNoteActive = synthState.activeVoiceCount > 0;
    
    // Using the smooth global lerp for fading
    const alpha = this.p.map(settings.level * synthState.visualAlphaLerp, 0, 1, 5, 220);
    
    // LFO STUTTER: Random positional glitches based on LFO Depth
    let stutterX = 0;
    let stutterY = 0;
    if (isNoteActive && Math.random() < settings.lfo.depth * 0.25) {
      stutterX = this.p.random(-15, 15) * settings.lfo.depth;
      stutterY = this.p.random(-15, 15) * settings.lfo.depth;
    }

    const c = this.p.color(this.color);
    c.setAlpha(alpha);
    
    this.p.fill(c);
    this.p.noStroke();
    this.p.ellipse(this.pos.x + stutterX, this.pos.y + stutterY, this.size, this.size);
  }
}

listen('synth-status', (event) => {
  // Trigger on ANY new note onset, even if other notes are held (polyphonic re-triggering)
  if (event.payload.count > synthState.activeVoiceCount) {
    synthState.lastNoteTriggerTime = Date.now();
  }
  synthState.lastVoiceCount = synthState.activeVoiceCount;
  synthState.activeVoiceCount = event.payload.count;
  synthState.lastFreq = event.payload.freq;
});

function syncUIToState() {
  if (!osc1LevelEl) return;
  
  // Oscillator 1
  osc1WaveEl.value = WAVEFORMS.indexOf(synthState.osc1_settings.waveform);
  osc1LevelEl.value = Math.sqrt(synthState.osc1_settings.level);
  osc1LpfEl.value = inverseLogMap(synthState.osc1_settings.filter_cutoff, 50, 20000);
  osc1ResEl.value = synthState.osc1_settings.resonance;
  osc1LfoRateEl.value = inverseLogMap(synthState.osc1_settings.lfo.rate, 0.1, 20);
  osc1LfoDepthEl.value = synthState.osc1_settings.lfo.depth;
  osc1LfoShapeEl.value = LFO_SHAPES.indexOf(synthState.osc1_settings.lfo.shape);
  
  // Oscillator 2
  osc2WaveEl.value = WAVEFORMS.indexOf(synthState.osc2_settings.waveform);
  osc2LevelEl.value = Math.sqrt(synthState.osc2_settings.level);
  osc2LpfEl.value = inverseLogMap(synthState.osc2_settings.filter_cutoff, 50, 20000);
  osc2ResEl.value = synthState.osc2_settings.resonance;
  osc2LfoRateEl.value = inverseLogMap(synthState.osc2_settings.lfo.rate, 0.1, 20);
  osc2LfoDepthEl.value = synthState.osc2_settings.lfo.depth;
  osc2LfoShapeEl.value = LFO_SHAPES.indexOf(synthState.osc2_settings.lfo.shape);
  
  osc1AdsrP5?.redraw();
  osc2AdsrP5?.redraw();
  pushStateToBackend();
}

function pushStateToBackend() {
  const preset = {
    version: synthState.version,
    metadata: synthState.metadata,
    osc1_settings: synthState.osc1_settings,
    osc2_settings: synthState.osc2_settings,
    scope_settings: synthState.scope_settings
  };
  invoke("update_synth_params", { preset });
}

function triggerParamUpdate() {
  if (!osc1WaveEl) return;
  
  // OSC 1
  synthState.osc1_settings.waveform = WAVEFORMS[parseInt(osc1WaveEl.value)];
  synthState.osc1_settings.level = Math.pow(parseFloat(osc1LevelEl.value), 2);
  synthState.osc1_settings.filter_cutoff = logMap(parseFloat(osc1LpfEl.value), 50, 20000);
  synthState.osc1_settings.resonance = parseFloat(osc1ResEl.value);
  synthState.osc1_settings.lfo.rate = logMap(parseFloat(osc1LfoRateEl.value), 0.1, 20);
  synthState.osc1_settings.lfo.depth = parseFloat(osc1LfoDepthEl.value);
  synthState.osc1_settings.lfo.shape = LFO_SHAPES[parseInt(osc1LfoShapeEl.value)];

  // OSC 2
  synthState.osc2_settings.waveform = WAVEFORMS[parseInt(osc2WaveEl.value)];
  synthState.osc2_settings.level = Math.pow(parseFloat(osc2LevelEl.value), 2);
  synthState.osc2_settings.filter_cutoff = logMap(parseFloat(osc2LpfEl.value), 50, 20000);
  synthState.osc2_settings.resonance = parseFloat(osc2ResEl.value);
  synthState.osc2_settings.lfo.rate = logMap(parseFloat(osc2LfoRateEl.value), 0.1, 20);
  synthState.osc2_settings.lfo.depth = parseFloat(osc2LfoDepthEl.value);
  synthState.osc2_settings.lfo.shape = LFO_SHAPES[parseInt(osc2LfoShapeEl.value)];

  pushStateToBackend();
}

const getWaveY = (p, type, angle) => {
  const t = (angle % p.TWO_PI + p.TWO_PI) % p.TWO_PI;
  // type can be a string enum or an index string
  const typeIndex = isNaN(type) ? WAVEFORMS.indexOf(type) : parseInt(type);
  switch (typeIndex) {
    case 0: return p.sin(t);
    case 1: return (1.0 - (t / p.PI)); 
    case 2: return t < p.PI ? 1 : -1;  
    case 3: return p.abs((t / p.PI) * 2 - 2) - 1; 
    default: return p.sin(t);
  }
};

const createBasicADSR = (containerId, sourceKey, color) => {
  return new p5((p) => {
    let activeNode = -1;
    const padding = 12;
    p.setup = () => { const canvas = p.createCanvas(p.select(`#${containerId}`).width, p.select(`#${containerId}`).height); canvas.parent(containerId); };
    p.draw = () => {
      p.clear(); p.background(0);
      const w = p.width, h = p.height;
      const settings = synthState[`${sourceKey}_settings`];
      const adsr = settings.adsr;
      const usableW = w - padding * 2, usableH = h - padding * 2;
      
      if (p.mouseIsPressed) {
        if (activeNode === -1) {
          const nodes = getNodes(p, adsr, padding, usableW, usableH);
          for (let i = 0; i < nodes.length; i++) { if (p.dist(p.mouseX, p.mouseY, nodes[i].x, nodes[i].y) < 20) { activeNode = i; break; } }
        }
        if (activeNode !== -1) {
          const val = p.constrain(p.map(p.mouseX, padding, padding + usableW, 0, 1), 0, 1);
          const yVal = p.constrain(p.map(p.mouseY, padding + usableH, padding, 0, 1), 0, 1);
          if (activeNode === 0) adsr.attack = val * val * 5.0;
          if (activeNode === 1) adsr.decay = val * val * 5.0; 
          if (activeNode === 2) adsr.sustain = yVal; 
          if (activeNode === 3) adsr.release = val * val * 5.0;
          triggerParamUpdate();
        }
      } else { activeNode = -1; }
      
      const nodes = getNodes(p, adsr, padding, usableW, usableH);
      p.noFill(); p.stroke(color); p.strokeWeight(2);
      p.beginShape(); p.vertex(padding, h); 
      p.vertex(nodes[0].x, nodes[0].y); p.vertex(nodes[1].x, nodes[1].y); p.vertex(nodes[2].x, nodes[2].y); p.vertex(nodes[3].x, nodes[3].y); 
      p.vertex(padding + usableW, h); p.endShape();
      for (let i = 0; i < nodes.length; i++) { p.fill(255); p.noStroke(); if (activeNode === i) { p.fill(color); p.ellipse(nodes[i].x, nodes[i].y, 14, 14); } else { p.ellipse(nodes[i].x, nodes[i].y, 10, 10); } }
    };
    const getNodes = (p, adsr, pad, uw, uh) => {
      return [
        { x: pad + p.map(Math.sqrt(adsr.attack / 5.0), 0, 1, 0, uw * 0.25), y: pad },
        { x: pad + uw * 0.25 + p.map(Math.sqrt(adsr.decay / 5.0), 0, 1, 0, uw * 0.25), y: pad + p.map(adsr.sustain, 0, 1, uh, 0) },
        { x: pad + uw * 0.75, y: pad + p.map(adsr.sustain, 0, 1, uh, 0) },
        { x: pad + uw * 0.75 + p.map(Math.sqrt(adsr.release / 5.0), 0, 1, 0, uw * 0.25), y: pad + uh }
      ];
    };
  });
};

function getPresetStore() {
  const { activeVoiceCount, lastFreq, ...preset } = synthState;
  return preset;
}

function validatePreset(preset) {
  if (!preset || typeof preset !== "object") return false;
  if (typeof preset.version !== "number") return false;
  // Basic structural check
  if (!preset.osc1_settings || !preset.osc2_settings || !preset.metadata) return false;
  return true;
}

async function refreshMidiDevices() {
  statusEl.textContent = "Scanning...";
  try {
    const ports = await invoke("get_midi_ports");
    midiSelectEl.innerHTML = "";
    if (ports.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No MIDI Devices";
      midiSelectEl.appendChild(opt);
      statusEl.textContent = "No MIDI";
    } else {
      ports.forEach((name, index) => {
        const opt = document.createElement("option");
        opt.value = index;
        opt.textContent = name;
        midiSelectEl.appendChild(opt);
      });
      // Auto-select index 0 to match backend auto-connection
      midiSelectEl.value = 0;
      statusEl.textContent = "MIDI Online";
    }
  } catch (err) { 
    console.error("MIDI Refresh Error:", err);
    statusEl.textContent = "Error."; 
  }
}

async function refreshPresetList() {
  try {
    const presets = await invoke("list_presets");
    presetDropdownEl.innerHTML = '<option value="">Init Preset</option>';
    presets.forEach(preset => {
      const opt = document.createElement("option");
      opt.value = preset;
      opt.textContent = preset;
      presetDropdownEl.appendChild(opt);
    });
  } catch (e) {
    console.error("Failed to load preset list", e);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  console.log("DRAMASTIC PLASTIC ONLINE - MUZOINK INIT");
  
  midiSelectEl = document.querySelector("#midi-select"); refreshBtnEl = document.querySelector("#refresh-btn"); statusEl = document.querySelector("#status");
  presetDropdownEl = document.querySelector("#preset-dropdown"); saveAsBtnEl = document.querySelector("#save-as-btn");
  const deletePresetBtnEl = document.querySelector("#delete-preset-btn");
  const factoryResetBtnEl = document.querySelector("#factory-reset-btn");
  presetModalEl = document.querySelector("#preset-modal"); presetNameInputEl = document.querySelector("#preset-name-input");
  confirmSaveBtnEl = document.querySelector("#confirm-save-btn"); cancelSaveBtnEl = document.querySelector("#cancel-save-btn");
  aboutBtnEl = document.querySelector("#about-btn"); closeAboutEl = document.querySelector("#close-about"); aboutOverlayEl = document.querySelector("#about-overlay");
  
  osc1WaveEl = document.querySelector("#osc1-wave"); osc1LevelEl = document.querySelector("#osc1-level");
  osc2WaveEl = document.querySelector("#osc2-wave"); osc2LevelEl = document.querySelector("#osc2-level");
  osc1LpfEl = document.querySelector("#osc1-lpf"); osc1ResEl = document.querySelector("#osc1-res");
  osc2LpfEl = document.querySelector("#osc2-lpf"); osc2ResEl = document.querySelector("#osc2-res");
  osc1LfoRateEl = document.querySelector("#osc1-lfo-rate"); osc1LfoDepthEl = document.querySelector("#osc1-lfo-depth"); osc1LfoShapeEl = document.querySelector("#osc1-lfo-shape");
  osc2LfoRateEl = document.querySelector("#osc2-lfo-rate"); osc2LfoDepthEl = document.querySelector("#osc2-lfo-depth"); osc2LfoShapeEl = document.querySelector("#osc2-lfo-shape");

  // Sync initial slider values
  syncUIToState();

  new p5((p) => {
    p.setup = () => { const canvas = p.createCanvas(p.select('#master-viz').width, p.select('#master-viz').height); canvas.parent('master-viz'); };
    p.draw = () => {
      p.clear();
      const w = p.width, h = p.height, centerY = h / 2;
      if (synthState.activeVoiceCount === 0) { p.stroke(255, 255, 255, 40); p.line(0, centerY, w, centerY); return; }
      
      const scopeScale = synthState.scope_settings.scale || 1.0;
      const scopeOffset = synthState.scope_settings.offset || 0.0;
      const freqScale = p.map(synthState.lastFreq, 50, 2000, 2, 16, true) * 10 * scopeScale;
      
      p.noFill(); p.strokeWeight(2);
      p.stroke(COLORS.ORANGE); p.beginShape();
      for (let x = 0; x < w; x++) { 
        let a = (x / w) * p.TWO_PI * freqScale + p.frameCount * 0.05 + scopeOffset; 
        p.vertex(x, centerY + getWaveY(p, synthState.osc1_settings.waveform, a) * 40 * synthState.osc1_settings.level); 
      }
      p.endShape();
      
      p.stroke(COLORS.CYAN); p.beginShape();
      for (let x = 0; x < w; x++) { 
        let a = (x / w) * p.TWO_PI * freqScale * 1.5 - p.frameCount * 0.07 + scopeOffset; 
        p.vertex(x, centerY + getWaveY(p, synthState.osc2_settings.waveform, a) * 40 * synthState.osc2_settings.level); 
      }
      p.endShape();
    };
  });

  osc1AdsrP5 = createBasicADSR("osc1-adsr-graph", "osc1", COLORS.ORANGE);
  osc2AdsrP5 = createBasicADSR("osc2-adsr-graph", "osc2", COLORS.CYAN);
  refreshBtnEl.addEventListener("click", refreshMidiDevices);
  midiSelectEl.addEventListener("change", async () => { if (!isNaN(parseInt(midiSelectEl.value))) { statusEl.textContent = "Connecting..."; await invoke("select_midi_port", { index: parseInt(midiSelectEl.value) }); statusEl.textContent = "MIDI Online"; } });
  
  presetDropdownEl?.addEventListener("change", async () => {
    if (!presetDropdownEl.value) {
      synthState = JSON.parse(JSON.stringify(INIT_STATE));
      syncUIToState();
      updateStatus("Loaded Init Preset");
    } else {
      try {
        const loadedPreset = await invoke("load_preset", { name: presetDropdownEl.value });
        if (validatePreset(loadedPreset)) {
          // Atomic update of state
          Object.assign(synthState, loadedPreset);
          syncUIToState();
          updateStatus(`Loaded ${presetDropdownEl.value}`);
        } else {
          updateStatus("Invalid Preset Schema");
        }
      } catch (e) {
        console.error("Failed to load preset", e);
        updateStatus("Load Failed");
      }
    }
  });

  function updateStatus(text) {
    if (!statusEl) return;
    const prevText = statusEl.textContent;
    statusEl.textContent = text;
    setTimeout(() => { if (statusEl.textContent === text) statusEl.textContent = "MIDI Online"; }, 2000);
  }


  saveAsBtnEl?.addEventListener("click", () => { presetModalEl?.classList.remove("hidden"); presetNameInputEl?.focus(); });
  cancelSaveBtnEl?.addEventListener("click", () => { presetModalEl?.classList.add("hidden"); if (presetNameInputEl) presetNameInputEl.value = ""; });

  confirmSaveBtnEl?.addEventListener("click", async () => {
    if (!presetNameInputEl) return;
    const name = presetNameInputEl.value.trim();
    if (!name) return;

    // Overwrite Protection
    const existing = Array.from(presetDropdownEl.options).some(opt => opt.value === name);
    if (existing) {
      if (!confirm(`A preset named "${name}" already exists. Overwrite?`)) return;
    }

    try {
      await invoke("save_preset", { name, preset: getPresetStore() });
      presetModalEl?.classList.add("hidden");
      presetNameInputEl.value = "";
      await refreshPresetList();
      presetDropdownEl.value = name;
      updateStatus("Preset Saved");
    } catch (e) { 
      console.error("Failed to save preset", e); 
      updateStatus("Save Failed");
    }
  });

  deletePresetBtnEl?.addEventListener("click", async () => {
    const name = presetDropdownEl.value;
    if (!name) return;
    if (confirm(`Delete preset "${name}"? This cannot be undone.`)) {
      try {
        await invoke("delete_preset", { name });
        updateStatus("Preset Deleted");
        await refreshPresetList();
        presetDropdownEl.value = "";
        synthState = JSON.parse(JSON.stringify(INIT_STATE));
        syncUIToState();
      } catch (e) { console.error("Deletion failed", e); }
    }
  });

  factoryResetBtnEl?.addEventListener("click", async () => {
    if (confirm("FACTORY RESET: This will delete ALL your saved presets and restore defaults. Are you absolutely sure?")) {
      try {
        await invoke("factory_reset");
        updateStatus("Factory Reset Complete");
        await refreshPresetList();
        presetDropdownEl.value = "";
        synthState = JSON.parse(JSON.stringify(INIT_STATE));
        syncUIToState();
        aboutOverlayEl?.classList.add("hidden");
      } catch (e) { console.error("Reset failed", e); }
    }
  });

  aboutBtnEl?.addEventListener("click", () => aboutOverlayEl?.classList.remove("hidden"));
  closeAboutEl?.addEventListener("click", () => aboutOverlayEl?.classList.add("hidden"));
  aboutOverlayEl?.addEventListener("click", (e) => { if (e.target === aboutOverlayEl) aboutOverlayEl?.classList.add("hidden"); });

  [osc1WaveEl, osc1LevelEl, osc2WaveEl, osc2LevelEl, osc1LpfEl, osc1ResEl, osc2LpfEl, osc2ResEl, 
   osc1LfoRateEl, osc1LfoDepthEl, osc1LfoShapeEl, osc2LfoRateEl, osc2LfoDepthEl, osc2LfoShapeEl].forEach(el => { el.addEventListener("input", triggerParamUpdate); el.addEventListener("change", triggerParamUpdate); });
  
  // BACKGROUND SWARM EXPERIMENT
  new p5((p) => {
    let particles = [];
    p.setup = () => {
      console.log("Geometric Swarm Init: 60 particles");
      p.disableFriendlyErrors = true;
      const canvas = p.createCanvas(p.windowWidth, p.windowHeight);
      canvas.parent('bg-canvas-container');
      for (let i = 0; i < 30; i++) particles.push(new GeometricParticle(p, COLORS.ORANGE, 1));
      for (let i = 0; i < 30; i++) particles.push(new GeometricParticle(p, COLORS.CYAN, 2));
    };
    p.draw = () => {
      p.background(0);
      p.blendMode(p.ADD);
      
      // Update global visual alpha lerp for smooth fading
      const target = synthState.activeVoiceCount > 0 ? 1.0 : 0.05;
      synthState.visualAlphaLerp = p.lerp(synthState.visualAlphaLerp, target, 0.04);

      particles.forEach(pt => {
        pt.update();
        pt.display();
      });
      p.blendMode(p.BLEND);
    };
    p.windowResized = () => p.resizeCanvas(p.windowWidth, p.windowHeight);
  });

  setTimeout(triggerParamUpdate, 100);
  refreshPresetList();
  refreshMidiDevices();
});
