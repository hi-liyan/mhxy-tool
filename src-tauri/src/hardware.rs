//! 本机硬件配置与推理运行环境探测模块（Windows 原生 DXGI / Win32 FFI，零新增第三方 Crate 依赖）。

use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuAdapterInfo {
    pub adapter_index: u32,
    pub name: String,
    pub vendor_id: u32,
    pub vendor_name: String,
    pub dedicated_vram_mb: u64,
    pub shared_vram_mb: u64,
    pub is_discrete: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemHardwareInfo {
    pub os: String,
    pub cpu_threads: usize,
    pub cpu_avx2: bool,
    pub total_ram_mb: u64,
    pub available_ram_mb: u64,
    pub gpus: Vec<GpuAdapterInfo>,
    pub preferred_gpu_index: Option<u32>,
    pub directml_runtime_ready: bool,
    pub directml_runtime_source: String,
    pub ollama_available: bool,
    pub ollama_models: Vec<String>,
}

fn vendor_label(vendor_id: u32) -> &'static str {
    match vendor_id {
        0x10DE => "NVIDIA",
        0x1002 | 0x1022 => "AMD",
        0x8086 => "Intel",
        0x1414 => "Microsoft",
        _ => "Other",
    }
}

#[cfg(target_os = "windows")]
mod win {
    use super::{vendor_label, GpuAdapterInfo};
    use std::ffi::c_void;
    use std::ptr::null_mut;

    const DXGI_ADAPTER_FLAG_SOFTWARE: u32 = 2;

    #[repr(C)]
    #[derive(Clone, Copy)]
    #[allow(clippy::upper_case_acronyms)]
    struct GUID {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    const IID_IDXGIFACTORY1: GUID = GUID {
        data1: 0x770aae78,
        data2: 0xf26f,
        data3: 0x4dba,
        data4: [0xa8, 0x29, 0x25, 0x3c, 0x83, 0xd1, 0xb3, 0x87],
    };

    #[repr(C)]
    struct DXGI_ADAPTER_DESC1 {
        description: [u16; 128],
        vendor_id: u32,
        device_id: u32,
        sub_sys_id: u32,
        revision: u32,
        dedicated_video_memory: usize,
        dedicated_system_memory: usize,
        shared_system_memory: usize,
        adapter_luid: [u32; 2],
        flags: u32,
    }

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    struct MEMORYSTATUSEX {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }

    #[link(name = "dxgi")]
    extern "system" {
        fn CreateDXGIFactory1(riid: *const GUID, pp_factory: *mut *mut c_void) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(lp_buffer: *mut MEMORYSTATUSEX) -> i32;
    }

    unsafe fn com_release(obj: *mut c_void) {
        if obj.is_null() {
            return;
        }
        let vtable = *(obj as *const *const usize);
        let release: unsafe extern "system" fn(*mut c_void) -> u32 =
            std::mem::transmute(*vtable.add(2));
        let _ = release(obj);
    }

    pub(super) fn query_memory_mb() -> (u64, u64) {
        let mut status = MEMORYSTATUSEX {
            dw_length: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            dw_memory_load: 0,
            ull_total_phys: 0,
            ull_avail_phys: 0,
            ull_total_page_file: 0,
            ull_avail_page_file: 0,
            ull_total_virtual: 0,
            ull_avail_virtual: 0,
            ull_avail_extended_virtual: 0,
        };
        let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
        if ok == 0 {
            return (0, 0);
        }
        (
            status.ull_total_phys / (1024 * 1024),
            status.ull_avail_phys / (1024 * 1024),
        )
    }

    pub(super) fn enumerate_gpus() -> Vec<GpuAdapterInfo> {
        let mut factory: *mut c_void = null_mut();
        let hr = unsafe { CreateDXGIFactory1(&IID_IDXGIFACTORY1, &mut factory) };
        if hr < 0 || factory.is_null() {
            return Vec::new();
        }

        let mut gpus = Vec::new();
        unsafe {
            let factory_vtbl = *(factory as *const *const usize);
            let enum_adapters1: unsafe extern "system" fn(
                *mut c_void,
                u32,
                *mut *mut c_void,
            ) -> i32 = std::mem::transmute(*factory_vtbl.add(12));

            let mut idx: u32 = 0;
            loop {
                let mut adapter: *mut c_void = null_mut();
                let ahr = enum_adapters1(factory, idx, &mut adapter);
                if ahr < 0 || adapter.is_null() {
                    break;
                }

                let adapter_vtbl = *(adapter as *const *const usize);
                let get_desc1: unsafe extern "system" fn(
                    *mut c_void,
                    *mut DXGI_ADAPTER_DESC1,
                ) -> i32 = std::mem::transmute(*adapter_vtbl.add(10));

                let mut desc: DXGI_ADAPTER_DESC1 = std::mem::zeroed();
                if get_desc1(adapter, &mut desc) >= 0
                    && (desc.flags & DXGI_ADAPTER_FLAG_SOFTWARE) == 0
                {
                    let end = desc
                        .description
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(desc.description.len());
                    let name = String::from_utf16_lossy(&desc.description[..end])
                        .trim()
                        .to_string();
                    let dedicated_vram_mb = (desc.dedicated_video_memory as u64) / (1024 * 1024);
                    let shared_vram_mb = (desc.shared_system_memory as u64) / (1024 * 1024);
                    // 独立显卡通常拥有专用显存（≥ 1024 MB）且非微软基本显示适配器
                    let is_discrete = desc.vendor_id != 0x1414
                        && (dedicated_vram_mb >= 1024
                            || (desc.vendor_id == 0x10DE && dedicated_vram_mb >= 512));
                    gpus.push(GpuAdapterInfo {
                        adapter_index: idx,
                        name,
                        vendor_id: desc.vendor_id,
                        vendor_name: vendor_label(desc.vendor_id).to_string(),
                        dedicated_vram_mb,
                        shared_vram_mb,
                        is_discrete,
                    });
                }
                com_release(adapter);
                idx += 1;
                if idx >= 16 {
                    break;
                }
            }
            com_release(factory);
        }
        gpus
    }
}

pub(crate) fn pick_preferred_gpu(gpus: &[GpuAdapterInfo]) -> Option<u32> {
    gpus.iter()
        .filter(|g| g.vendor_id != 0x1414)
        .max_by_key(|g| (g.is_discrete, g.dedicated_vram_mb, g.shared_vram_mb))
        .map(|g| g.adapter_index)
}

pub(crate) fn check_directml_runtime(ocr_dir: &Path, runtime_dir: &Path) -> (bool, String) {
    let user_ort = runtime_dir.join("onnxruntime.dll");
    let user_cuda = runtime_dir.join("onnxruntime_providers_cuda.dll");
    let user_dml = runtime_dir.join("DirectML.dll");
    if user_ort.is_file() && user_cuda.is_file() {
        return (true, "外置 CUDA 运行库（models/_runtime）".to_string());
    }
    if user_ort.is_file() && user_dml.is_file() {
        return (true, "外置 DirectML 运行库（models/_runtime）".to_string());
    }
    let bundled_cuda = ocr_dir.join("onnxruntime_providers_cuda.dll");
    if ocr_dir.join("onnxruntime.dll").is_file() && bundled_cuda.is_file() {
        return (true, "随包 CUDA 运行库".to_string());
    }
    let bundled_dml = ocr_dir.join("DirectML.dll");
    if ocr_dir.join("onnxruntime.dll").is_file() && bundled_dml.is_file() {
        return (true, "随包 DirectML 运行库".to_string());
    }
    (false, "当前仅内置 CPU 版 onnxruntime.dll".to_string())
}

async fn probe_ollama() -> (bool, Vec<String>) {
    let Ok(client) = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(350))
        .build()
    else {
        return (false, Vec::new());
    };
    let Ok(resp) = client.get("http://127.0.0.1:11434/api/tags").send().await else {
        return (false, Vec::new());
    };
    if !resp.status().is_success() {
        return (false, Vec::new());
    }
    let Ok(val) = resp.json::<serde_json::Value>().await else {
        return (true, Vec::new());
    };
    let models = val
        .get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    item.get("name")
                        .and_then(|n| n.as_str())
                        .map(str::to_string)
                })
                .collect()
        })
        .unwrap_or_default();
    (true, models)
}

#[tauri::command]
pub async fn detect_system_hardware(app: tauri::AppHandle) -> Result<SystemHardwareInfo, String> {
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    let cpu_avx2 = std::arch::is_x86_feature_detected!("avx2");
    #[cfg(not(any(target_arch = "x86", target_arch = "x86_64")))]
    let cpu_avx2 = false;

    #[cfg(target_os = "windows")]
    let ((total_ram_mb, available_ram_mb), gpus, (directml_runtime_ready, directml_runtime_source)) = {
        use tauri::Manager;
        let mem = win::query_memory_mb();
        let gpus = win::enumerate_gpus();
        let ocr_dir = app
            .path()
            .resource_dir()
            .map(|d| d.join("resources/ocr"))
            .unwrap_or_default();
        let runtime_dir = crate::data_dir(&app)
            .map(|d| d.join("models/_runtime"))
            .unwrap_or_default();
        let dml = check_directml_runtime(&ocr_dir, &runtime_dir);
        (mem, gpus, dml)
    };

    #[cfg(not(target_os = "windows"))]
    let ((total_ram_mb, available_ram_mb), gpus, (directml_runtime_ready, directml_runtime_source)) = {
        let _ = app;
        (
            (0, 0),
            Vec::new(),
            (false, "仅 Windows 支持 DirectML".to_string()),
        )
    };

    let preferred_gpu_index = pick_preferred_gpu(&gpus);
    let (ollama_available, ollama_models) = probe_ollama().await;

    Ok(SystemHardwareInfo {
        os: std::env::consts::OS.to_string(),
        cpu_threads,
        cpu_avx2,
        total_ram_mb,
        available_ram_mb,
        gpus,
        preferred_gpu_index,
        directml_runtime_ready,
        directml_runtime_source,
        ollama_available,
        ollama_models,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_dxgi_and_memory_probe_succeeds() {
        let (total, avail) = win::query_memory_mb();
        assert!(total > 1024, "total_ram_mb={total}");
        assert!(avail <= total);
        let gpus = win::enumerate_gpus();
        // 物理机或云 runner 至少能正常返回列表而不崩溃
        for g in &gpus {
            assert!(!g.name.is_empty());
        }
    }

    #[test]
    fn preferred_gpu_prefers_discrete_high_vram() {
        let list = vec![
            GpuAdapterInfo {
                adapter_index: 0,
                name: "Intel(R) UHD Graphics".into(),
                vendor_id: 0x8086,
                vendor_name: "Intel".into(),
                dedicated_vram_mb: 128,
                shared_vram_mb: 8000,
                is_discrete: false,
            },
            GpuAdapterInfo {
                adapter_index: 1,
                name: "NVIDIA GeForce RTX 5060 Laptop GPU".into(),
                vendor_id: 0x10DE,
                vendor_name: "NVIDIA".into(),
                dedicated_vram_mb: 8192,
                shared_vram_mb: 8000,
                is_discrete: true,
            },
        ];
        assert_eq!(pick_preferred_gpu(&list), Some(1));
    }
}
