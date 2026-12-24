use std::sync::OnceLock;
use windows::core::PCWSTR;
use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};

const RATE: u32 = 44_100;

#[derive(Clone, Copy)]
pub enum Cue {
    Saved,
    Started,
    Stopped,
}

fn wave(notes: &[f32]) -> Vec<u8> {
    let length = RATE as usize * 9 / 100;
    let samples: Vec<i16> = notes
        .iter()
        .flat_map(|pitch| {
            (0..length).map(move |index| {
                let time = index as f32 / RATE as f32;
                let fade = (-time * 38.0).exp() * (time * 700.0).min(1.0);
                ((time * pitch * std::f32::consts::TAU).sin() * fade * 7000.0) as i16
            })
        })
        .collect();
    let size = samples.len() as u32 * 2;
    let mut bytes = Vec::with_capacity(44 + size as usize);
    bytes.extend(b"RIFF");
    bytes.extend((36 + size).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(RATE.to_le_bytes());
    bytes.extend((RATE * 2).to_le_bytes());
    bytes.extend(2u16.to_le_bytes());
    bytes.extend(16u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(size.to_le_bytes());
    bytes.extend(samples.iter().flat_map(|sample| sample.to_le_bytes()));
    bytes
}

pub fn play(cue: Cue) {
    static WAVES: OnceLock<[Vec<u8>; 3]> = OnceLock::new();
    let waves = WAVES.get_or_init(|| [wave(&[880.0, 1318.5]), wave(&[659.3]), wave(&[659.3, 440.0])]);
    let data = &waves[cue as usize];
    unsafe {
        let _ = PlaySoundW(PCWSTR(data.as_ptr() as _), None, SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
    }
}
