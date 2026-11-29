mod synth;
mod midi;
mod presets;
mod storage;

use std::fs;
use tauri::{AppHandle, Manager, Emitter};
use crate::synth::{start_audio_engine, SynthStatus, SynthEvent};
use crate::midi::{get_midi_input, list_midi_ports, connect_to_port};
use crate::presets::Preset;
use crate::storage::{save_preset_async, load_preset_async, DplasticError};
use crossbeam_channel::{Sender, unbounded};
use serde::Serialize;
use std::sync::Arc;
use parking_lot::RwLock;


#[derive(Serialize, Clone, Copy)]
pub struct JsStatus { pub count: usize, pub freq: f32 }

pub enum ManagerEvent {
    Synth(SynthEvent),
    SetMidiPort(usize),
}

pub struct AppState { 
    pub manager_tx: Sender<ManagerEvent>,
    pub current_preset: Arc<RwLock<Preset>>,
}

#[tauri::command]
fn get_midi_ports() -> Vec<String> { if let Ok(m) = get_midi_input() { list_midi_ports(&m) } else { Vec::new() } }

#[tauri::command]
fn select_midi_port(state: tauri::State<AppState>, index: usize) { let _ = state.manager_tx.send(ManagerEvent::SetMidiPort(index)); }

#[tauri::command]
async fn update_synth_params(
    state: tauri::State<'_, AppState>,
    preset: Preset,
) -> Result<(), String> {
    // Update global state
    {
        let mut current = state.current_preset.write();
        *current = preset.clone();
    }
    
    // Notify audio engine
    let _ = state.manager_tx.send(ManagerEvent::Synth(SynthEvent::UpdateParams(Box::new(preset))));
    Ok(())
}

fn get_presets_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let presets_dir = app_dir.join("presets");
    if !presets_dir.exists() {
        fs::create_dir_all(&presets_dir).map_err(|e| e.to_string())?;
    }
    Ok(presets_dir)
}

#[tauri::command]
fn list_presets(app: AppHandle) -> Result<Vec<String>, String> {
    let presets_dir = get_presets_dir(&app)?;
    let mut presets = Vec::new();
    for entry in fs::read_dir(presets_dir).map_err(|e| e.to_string())?.filter_map(Result::ok) {
        let path = entry.path();
        if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("dplastic") {
            if let Some(name) = path.file_stem().and_then(|n| n.to_str()) {
                presets.push(name.to_string());
            }
        }
    }
    Ok(presets)
}

#[tauri::command]
async fn save_preset(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    name: String,
    preset: Preset,
) -> Result<(), DplasticError> {
    let presets_dir = get_presets_dir(&app).map_err(|e| DplasticError::Io(e))?;
    let path = presets_dir.join(format!("{}.dplastic", name));
    
    // Save to disk
    save_preset_async(path, &preset).await?;
    
    // Update current state if it's the active one
    {
        let mut current = state.current_preset.write();
        *current = preset;
    }
    
    Ok(())
}

#[tauri::command]
async fn load_preset(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    name: String,
) -> Result<Preset, DplasticError> {
    let presets_dir = get_presets_dir(&app).map_err(|e| DplasticError::Io(e))?;
    let path = presets_dir.join(format!("{}.dplastic", name));
    
    let preset = load_preset_async(path).await?;
    
    // Atomic Swap: Update global state
    {
        let mut current = state.current_preset.write();
        *current = preset.clone();
    }
    
    // Notify audio engine
    let _ = state.manager_tx.send(ManagerEvent::Synth(SynthEvent::UpdateParams(Box::new(preset.clone()))));
    
    Ok(preset)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[tauri::command]
async fn delete_preset(app: AppHandle, name: String) -> Result<(), String> {
    let presets_dir = get_presets_dir(&app)?;
    let preset_path = presets_dir.join(format!("{}.dplastic", name));
    if preset_path.exists() {
        fs::remove_file(preset_path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn factory_reset(app: AppHandle) -> Result<(), String> {
    let presets_dir = get_presets_dir(&app)?;
    if presets_dir.exists() {
        for entry in fs::read_dir(presets_dir).map_err(|e| e.to_string())?.filter_map(Result::ok) {
            let path = entry.path();
            if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("dplastic") {
                let _ = fs::remove_file(path);
            }
        }
    }
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            update_synth_params, save_preset, load_preset, list_presets, 
            get_midi_ports, select_midi_port, delete_preset, factory_reset
        ])
        .setup(|app| {
            let (manager_tx, manager_rx) = unbounded::<ManagerEvent>();
            let manager_tx_clone = manager_tx.clone();
            let handle = app.handle().clone();

            std::thread::spawn(move || {
                if let Ok((_stream, synth_tx, status_rx)) = start_audio_engine() {
                    let mut _midi_conn = None;
                    if let Ok(m) = get_midi_input() { if !m.ports().is_empty() { _midi_conn = connect_to_port(m, 0, synth_tx.clone()).ok(); } }
                    
                    let h_clone = handle.clone();
                    std::thread::spawn(move || {
                        let mut last_s = SynthStatus { active_count: 0, last_freq: 0.0 };
                        while let Ok(s) = status_rx.recv() {
                            if s.active_count != last_s.active_count || (s.active_count > 0 && (s.last_freq - last_s.last_freq).abs() > 1.0) {
                                let _ = h_clone.emit("synth-status", JsStatus { count: s.active_count, freq: s.last_freq });
                                last_s = s;
                            }
                        }
                    });

                    while let Ok(event) = manager_rx.recv() { match event {
                        ManagerEvent::Synth(se) => { let _ = synth_tx.send(se); }
                        ManagerEvent::SetMidiPort(i) => { _midi_conn = None; if let Ok(m) = get_midi_input() { _midi_conn = connect_to_port(m, i, synth_tx.clone()).ok(); } }
                    }}
                }
            });
            app.manage(AppState { 
                manager_tx: manager_tx_clone,
                current_preset: Arc::new(RwLock::new(Preset::default())),
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
