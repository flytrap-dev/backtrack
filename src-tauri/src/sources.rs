use crate::capture::screen::Source;
use serde::Serialize;
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone, Serialize)]
pub struct Monitor {
    pub id: String,
    pub name: String,
    pub width: i32,
    pub height: i32,
    pub primary: bool,
    #[serde(skip)]
    pub handle: isize,
}

#[derive(Serialize)]
pub struct Window {
    handle: isize,
    title: String,
}

unsafe extern "system" fn add_monitor(monitor: HMONITOR, _: HDC, _: *mut RECT, list: LPARAM) -> BOOL {
    let list = &mut *(list.0 as *mut Vec<Monitor>);
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if GetMonitorInfoW(monitor, &mut info as *mut _ as *mut MONITORINFO).as_bool() {
        let area = info.monitorInfo.rcMonitor;
        let end = info.szDevice.iter().position(|unit| *unit == 0).unwrap_or(info.szDevice.len());
        let id = String::from_utf16_lossy(&info.szDevice[..end]);
        list.push(Monitor {
            name: id.replace(r"\\.\DISPLAY", "Display "),
            id,
            width: area.right - area.left,
            height: area.bottom - area.top,
            primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
            handle: monitor.0 as isize,
        });
    }
    true.into()
}

pub fn monitors() -> Vec<Monitor> {
    let mut list = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(add_monitor), LPARAM(&mut list as *mut _ as isize));
    }
    list.sort_by_key(|monitor: &Monitor| !monitor.primary);
    list
}

pub fn monitor_source(id: &str) -> Source {
    let list = monitors();
    let chosen = list.iter().find(|monitor| monitor.id == id).or(list.first());
    let fallback = || unsafe { MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY) }.0 as isize;
    Source::Monitor(chosen.map_or_else(fallback, |monitor| monitor.handle))
}

unsafe extern "system" fn add_window(window: HWND, list: LPARAM) -> BOOL {
    let list = &mut *(list.0 as *mut Vec<Window>);
    let mut cloaked = 0u32;
    let _ = DwmGetWindowAttribute(window, DWMWA_CLOAKED, &mut cloaked as *mut _ as _, 4);
    let style = GetWindowLongPtrW(window, GWL_EXSTYLE) as u32;
    let mut process = 0;
    GetWindowThreadProcessId(window, Some(&mut process));
    let usable = IsWindowVisible(window).as_bool()
        && !IsIconic(window).as_bool()
        && cloaked == 0
        && style & WS_EX_TOOLWINDOW.0 == 0
        && process != std::process::id();
    let mut title = [0u16; 256];
    let length = GetWindowTextW(window, &mut title) as usize;
    if usable && length > 0 {
        let title = String::from_utf16_lossy(&title[..length]);
        if title != "Program Manager" {
            list.push(Window { handle: window.0 as isize, title });
        }
    }
    true.into()
}

pub fn windows() -> Vec<Window> {
    let mut list = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(add_window), LPARAM(&mut list as *mut _ as isize));
    }
    list
}

pub fn window_exists(handle: isize) -> bool {
    unsafe { IsWindow(Some(HWND(handle as _))).as_bool() }
}

#[cfg(test)]
pub fn find_window(title: &str) -> Option<isize> {
    windows().into_iter().find(|window| window.title == title).map(|window| window.handle)
}
