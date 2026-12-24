use super::{explain, Res};
use windows::core::Interface;
use std::sync::mpsc::{sync_channel, Receiver};
use std::time::Duration;
use windows::Foundation::{TimeSpan, TypedEventHandler};
use windows::Graphics::Capture::*;
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Direct3D::*;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::HMONITOR;
use windows::Win32::System::WinRT::Direct3D11::*;
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;

const FRAMES_HELD: i32 = 3;
const POOL: usize = 14;
const HIGHEST_GPU_PRIORITY: i32 = 7;
const BT709_LIMITED: u32 = 0b1_0100;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Source {
    Monitor(isize),
    Window(isize),
}

pub struct Gpu {
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
}

impl Gpu {
    pub fn new() -> Res<Self> {
        let (mut device, mut context) = (None, None);
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(explain("Could not open the graphics card"))?;
        }
        let device: ID3D11Device = device.ok_or("No graphics device")?;
        let context: ID3D11DeviceContext = context.ok_or("No graphics context")?;
        let threading: ID3D11Multithread = context.cast().map_err(explain("Graphics threading"))?;
        unsafe {
            let _ = threading.SetMultithreadProtected(true);
            if let Ok(dxgi) = device.cast::<IDXGIDevice>() {
                let _ = dxgi.SetGPUThreadPriority(HIGHEST_GPU_PRIORITY);
            }
        }
        Ok(Self { device, context })
    }
}

pub struct Frame {
    pub texture: ID3D11Texture2D,
    pub time: i64,
    _held: Direct3D11CaptureFrame,
}

pub struct Screen {
    device: IDirect3DDevice,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    item: GraphicsCaptureItem,
    size: SizeInt32,
    arrivals: Receiver<()>,
}

impl Screen {
    pub fn open(gpu: &Gpu, source: Source, cursor: bool, fps: u32) -> Res<Self> {
        let step = "Could not capture that screen or window";
        let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
            .map_err(explain(step))?;
        let item: GraphicsCaptureItem = unsafe {
            match source {
                Source::Monitor(handle) => interop.CreateForMonitor(HMONITOR(handle as _)),
                Source::Window(handle) => interop.CreateForWindow(HWND(handle as _)),
            }
        }
        .map_err(explain(step))?;
        let dxgi: IDXGIDevice = gpu.device.cast().map_err(explain(step))?;
        let device: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }
            .and_then(|device| device.cast())
            .map_err(explain(step))?;
        let size = item.Size().map_err(explain(step))?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            FRAMES_HELD,
            size,
        )
        .map_err(explain(step))?;
        let (arrived, arrivals) = sync_channel(1);
        pool.FrameArrived(&TypedEventHandler::new(move |_, _| {
            let _ = arrived.try_send(());
            Ok(())
        }))
        .map_err(explain(step))?;
        let session = pool.CreateCaptureSession(&item).map_err(explain(step))?;
        let _ = session.SetIsCursorCaptureEnabled(cursor);
        let _ = session.SetIsBorderRequired(false);
        let interval = TimeSpan { Duration: super::TICKS / fps as i64 / 2 };
        let _ = session.SetMinUpdateInterval(interval);
        session.StartCapture().map_err(explain(step))?;
        Ok(Self { device, pool, session, item, size, arrivals })
    }

    pub fn size(&self) -> (u32, u32) {
        (self.size.Width.max(2) as u32, self.size.Height.max(2) as u32)
    }

    pub fn wait(&self, longest: Duration) {
        let _ = self.arrivals.recv_timeout(longest);
    }

    pub fn latest(&mut self) -> Option<Frame> {
        let mut newest = None;
        while let Ok(frame) = self.pool.TryGetNextFrame() {
            newest = Some(frame);
        }
        let frame = newest?;
        let size = frame.ContentSize().ok()?;
        if size != self.size && size.Width > 0 && size.Height > 0 {
            self.size = size;
            let format = DirectXPixelFormat::B8G8R8A8UIntNormalized;
            let _ = self.pool.Recreate(&self.device, format, FRAMES_HELD, size);
            return None;
        }
        let access: IDirect3DDxgiInterfaceAccess = frame.Surface().ok()?.cast().ok()?;
        let texture = unsafe { access.GetInterface().ok()? };
        let time = frame.SystemRelativeTime().ok()?.Duration;
        Some(Frame { texture, time, _held: frame })
    }
}

pub fn screenshot(source: Source, cursor: bool) -> Res<(Vec<u8>, u32, u32)> {
    let step = "Could not take the screenshot";
    let gpu = Gpu::new()?;
    let mut screen = Screen::open(&gpu, source, cursor, 60)?;
    let started = std::time::Instant::now();
    let frame = loop {
        if let Some(found) = screen.latest() {
            break found;
        }
        if started.elapsed().as_secs() >= 2 {
            return Err(step.into());
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    unsafe {
        let mut description = D3D11_TEXTURE2D_DESC::default();
        frame.texture.GetDesc(&mut description);
        description.Usage = D3D11_USAGE_STAGING;
        description.BindFlags = 0;
        description.MiscFlags = 0;
        description.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        let mut staging = None;
        gpu.device.CreateTexture2D(&description, None, Some(&mut staging)).map_err(explain(step))?;
        let staging = staging.ok_or(step)?;
        gpu.context.CopyResource(&staging, &frame.texture);
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        gpu.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).map_err(explain(step))?;
        let (width, height) = (description.Width as usize, description.Height as usize);
        let mut pixels = Vec::with_capacity(width * height * 3);
        for row in 0..height {
            let start = (mapped.pData as *const u8).add(row * mapped.RowPitch as usize);
            let line = std::slice::from_raw_parts(start, width * 4);
            pixels.extend(line.chunks_exact(4).flat_map(|pixel| [pixel[2], pixel[1], pixel[0]]));
        }
        gpu.context.Unmap(&staging, 0);
        Ok((pixels, width as u32, height as u32))
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
        let _ = &self.item;
    }
}

pub struct Converter {
    immediate: ID3D11DeviceContext,
    context: ID3D11VideoContext,
    device: ID3D11VideoDevice,
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    outputs: Vec<(ID3D11Texture2D, ID3D11VideoProcessorOutputView)>,
    input_size: (u32, u32),
    output_size: (u32, u32),
    next: usize,
}

impl Converter {
    pub fn new(gpu: &Gpu, input_size: (u32, u32), output_size: (u32, u32)) -> Res<Self> {
        let step = "Could not set up color conversion";
        unsafe {
            let device: ID3D11VideoDevice = gpu.device.cast().map_err(explain(step))?;
            let context: ID3D11VideoContext = gpu.context.cast().map_err(explain(step))?;
            let content = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
                InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
                InputWidth: input_size.0,
                InputHeight: input_size.1,
                OutputWidth: output_size.0,
                OutputHeight: output_size.1,
                Usage: D3D11_VIDEO_USAGE_OPTIMAL_SPEED,
                ..Default::default()
            };
            let enumerator = device.CreateVideoProcessorEnumerator(&content).map_err(explain(step))?;
            let processor = device.CreateVideoProcessor(&enumerator, 0).map_err(explain(step))?;
            context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            let full = D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: 0 };
            let limited = D3D11_VIDEO_PROCESSOR_COLOR_SPACE { _bitfield: BT709_LIMITED };
            context.VideoProcessorSetStreamColorSpace(&processor, 0, &full);
            context.VideoProcessorSetOutputColorSpace(&processor, &limited);
            let mut outputs = Vec::new();
            for _ in 0..POOL {
                let description = D3D11_TEXTURE2D_DESC {
                    Width: output_size.0,
                    Height: output_size.1,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_NV12,
                    SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                    Usage: D3D11_USAGE_DEFAULT,
                    BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
                    ..Default::default()
                };
                let mut texture = None;
                gpu.device
                    .CreateTexture2D(&description, None, Some(&mut texture))
                    .map_err(explain(step))?;
                let texture = texture.ok_or(step)?;
                let view = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                    ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
                    ..Default::default()
                };
                let mut output = None;
                device
                    .CreateVideoProcessorOutputView(&texture, &enumerator, &view, Some(&mut output))
                    .map_err(explain(step))?;
                outputs.push((texture, output.ok_or(step)?));
            }
            Ok(Self { immediate: gpu.context.clone(), context, device, enumerator, processor, outputs, input_size, output_size, next: 0 })
        }
    }

    pub fn input_size(&self) -> (u32, u32) {
        self.input_size
    }

    fn fitted(&self) -> RECT {
        let (width, height) = (self.input_size.0 as f64, self.input_size.1 as f64);
        let (out_width, out_height) = (self.output_size.0 as f64, self.output_size.1 as f64);
        let scale = (out_width / width).min(out_height / height);
        let left = ((out_width - width * scale) / 2.0).round() as i32;
        let top = ((out_height - height * scale) / 2.0).round() as i32;
        RECT { left, top, right: self.output_size.0 as i32 - left, bottom: self.output_size.1 as i32 - top }
    }

    pub fn convert(&mut self, source: &ID3D11Texture2D) -> Res<ID3D11Texture2D> {
        let step = "Could not convert a frame";
        unsafe {
            let description = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                ..Default::default()
            };
            let mut view = None;
            self.device
                .CreateVideoProcessorInputView(source, &self.enumerator, &description, Some(&mut view))
                .map_err(explain(step))?;
            let target = self.fitted();
            self.context.VideoProcessorSetStreamDestRect(&self.processor, 0, true, Some(&target));
            let (texture, output) = &self.outputs[self.next];
            self.next = (self.next + 1) % self.outputs.len();
            let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: std::mem::ManuallyDrop::new(view),
                ..Default::default()
            };
            let result = self.context.VideoProcessorBlt(
                &self.processor,
                output,
                0,
                std::slice::from_ref(&stream),
            );
            std::mem::ManuallyDrop::drop(&mut stream.pInputSurface);
            result.map_err(explain(step))?;
            self.immediate.Flush();
            Ok(texture.clone())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore]
    fn probe_arrivals() {
        let title = std::env::var("BACKTRACK_TEST_WINDOW").unwrap();
        let handle = crate::sources::find_window(&title).unwrap();
        for fps in [60, 120, 240] {
            let gpu = Gpu::new().unwrap();
            let mut screen = Screen::open(&gpu, Source::Window(handle), true, fps).unwrap();
            let started = std::time::Instant::now();
            let mut times = Vec::new();
            while started.elapsed().as_secs() < 3 {
                screen.wait(Duration::from_millis(50));
                if let Some(frame) = screen.latest() {
                    times.push(frame.time);
                }
            }
            let mut gaps = std::collections::BTreeMap::new();
            for pair in times.windows(2) {
                *gaps.entry((pair[1] - pair[0] + 5000) / 10_000).or_insert(0) += 1;
            }
            println!("limit for {fps}: {} frames, gaps in ms {gaps:?}", times.len());
        }
    }
}
