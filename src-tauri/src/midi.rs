use midir::{MidiInput, Ignore, MidiInputConnection};
use crate::synth::SynthEvent;
use crossbeam_channel::Sender;
use anyhow::{Result, anyhow};

pub fn get_midi_input() -> Result<MidiInput> {
    let mut midi_in = MidiInput::new("Dramastic Plastic Input")?;
    midi_in.ignore(Ignore::None);
    Ok(midi_in)
}

pub fn list_midi_ports(midi_in: &MidiInput) -> Vec<String> {
    midi_in.ports().iter()
        .filter_map(|p| midi_in.port_name(p).ok())
        .collect()
}

pub fn connect_to_port(
    midi_in: MidiInput,
    port_index: usize,
    event_tx: Sender<SynthEvent>
) -> Result<MidiInputConnection<()>> {
    let ports = midi_in.ports();
    let port = ports.get(port_index).ok_or_else(|| anyhow!("Invalid MIDI port index: {}", port_index))?;

    let conn_in = midi_in.connect(
        port,
        "dramastic-plastic-input-port",
        move |_stamp, message, _| {
            if message.len() >= 3 {
                let status = message[0];
                let note = message[1];
                let velocity = message[2];

                match status & 0xF0 {
                    0x90 => { // Note On
                        if velocity > 0 {
                            let _ = event_tx.send(SynthEvent::NoteOn { note, velocity });
                        } else {
                            let _ = event_tx.send(SynthEvent::NoteOff { note });
                        }
                    }
                    0x80 => { // Note Off
                        let _ = event_tx.send(SynthEvent::NoteOff { note });
                    }
                    _ => {}
                }
            }
        },
        (),
    ).map_err(|e| anyhow!("Connection error: {}", e))?;

    Ok(conn_in)
}
