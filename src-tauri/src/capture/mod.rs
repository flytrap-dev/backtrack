pub mod audio;
pub mod encoder;
pub mod engine;
pub mod mux;
pub mod priority;
pub mod screen;

use std::sync::Arc;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};

pub type Res<T> = Result<T, String>;

pub const TICKS: i64 = 10_000_000;

#[derive(Clone)]
pub struct Packet {
    pub data: Arc<[u8]>,
    pub time: i64,
    pub duration: i64,
    pub key: bool,
}

pub fn now() -> i64 {
    let (mut count, mut frequency) = (0i64, 0i64);
    unsafe {
        let _ = QueryPerformanceCounter(&mut count);
        let _ = QueryPerformanceFrequency(&mut frequency);
    }
    (count as i128 * TICKS as i128 / frequency.max(1) as i128) as i64
}

pub fn explain(step: &str) -> impl Fn(windows::core::Error) -> String + '_ {
    move |error| format!("{step}: {} ({:#010x})", error.message(), error.code().0)
}
