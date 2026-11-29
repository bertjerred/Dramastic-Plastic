use std::path::PathBuf;
use tokio::fs;
use serde::{Serialize, Deserialize};
use crate::presets::Preset;

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", content = "message")]
pub enum DplasticError {
    Io(String),
    Serialization(String),
    NotFound(String),
}

impl From<std::io::Error> for DplasticError {
    fn from(err: std::io::Error) -> Self {
        DplasticError::Io(err.to_string())
    }
}

impl From<serde_json::Error> for DplasticError {
    fn from(err: serde_json::Error) -> Self {
        DplasticError::Serialization(err.to_string())
    }
}

pub type Result<T> = std::result::Result<T, DplasticError>;

pub async fn save_preset_async(path: PathBuf, preset: &Preset) -> Result<()> {
    let mut final_path = path;
    if final_path.extension().and_then(|s| s.to_str()) != Some("dplastic") {
        final_path.set_extension("dplastic");
    }
    
    let json = serde_json::to_string_pretty(preset)?;
    fs::write(final_path, json).await?;
    Ok(())
}

pub async fn load_preset_async(path: PathBuf) -> Result<Preset> {
    if !path.exists() {
        return Err(DplasticError::NotFound(format!("File not found: {:?}", path)));
    }
    
    let content = fs::read_to_string(path).await?;
    let preset: Preset = serde_json::from_str(&content)?;
    Ok(preset)
}
