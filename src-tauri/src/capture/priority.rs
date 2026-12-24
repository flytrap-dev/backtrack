use std::sync::Once;
use windows::core::{w, PCWSTR};
use windows::Wdk::Graphics::Direct3D::{D3DKMTSetProcessSchedulingPriorityClass, D3DKMT_SCHEDULINGPRIORITYCLASS_HIGH};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::Threading::*;

pub fn prepare_process() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| unsafe {
        let process = GetCurrentProcess();
        let _ = D3DKMTSetProcessSchedulingPriorityClass(process, D3DKMT_SCHEDULINGPRIORITYCLASS_HIGH);
        let full_speed = PROCESS_POWER_THROTTLING_STATE {
            Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
            StateMask: 0,
        };
        let size = std::mem::size_of_val(&full_speed) as u32;
        let _ = SetProcessInformation(process, ProcessPowerThrottling, &full_speed as *const _ as _, size);
    });
}

pub struct RealTime(Option<HANDLE>);

impl RealTime {
    pub fn video() -> Self {
        Self::join(w!("Capture"))
    }

    pub fn audio() -> Self {
        Self::join(w!("Audio"))
    }

    fn join(task: PCWSTR) -> Self {
        let mut index = 0;
        let handle = unsafe { AvSetMmThreadCharacteristicsW(task, &mut index) }.ok();
        if handle.is_none() {
            unsafe {
                let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
            }
        }
        Self(handle)
    }
}

impl Drop for RealTime {
    fn drop(&mut self) {
        if let Some(handle) = self.0.take() {
            unsafe {
                let _ = AvRevertMmThreadCharacteristics(handle);
            }
        }
    }
}
