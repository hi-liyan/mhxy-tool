//! 零依赖 Windows 原生画面捕获模块（纯读像素，替代 WebView2 原生共享弹窗与底部共享条）。
//!
//! 严格安全边界：
//! - 仅调用 Windows 官方图形捕获接口（user32 / gdi32 的 BitBlt / PrintWindow）；
//! - 绝不调用 OpenProcess / ReadProcessMemory，绝不注入 DLL，绝不模拟键鼠输入；
//! - 不新增任何第三方 Cargo 依赖，兼容 CI `--locked` 构建。

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSource {
    pub id: String,
    pub kind: &'static str,
    pub title: String,
    pub width: i32,
    pub height: i32,
    pub thumb_base64: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureFrame {
    pub mime: &'static str,
    pub data_base64: String,
    pub width: i32,
    pub height: i32,
}

#[cfg(target_os = "windows")]
mod win {
    use super::{CaptureFrame, CaptureSource};
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use std::mem::size_of;
    use std::ptr::null;

    type HWND = isize;
    type HDC = isize;
    type HBITMAP = isize;
    type HGDIOBJ = isize;
    type HMONITOR = isize;
    type BOOL = i32;
    type LPARAM = isize;

    const SRCCOPY: u32 = 0x00CC_0020;
    const CAPTUREBLT: u32 = 0x4000_0000;
    const PW_RENDERFULLCONTENT: u32 = 0x0000_0002;
    const HALFTONE: i32 = 4;
    const BI_RGB: u32 = 0;
    const DIB_RGB_COLORS: u32 = 0;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOOLWINDOW: i32 = 0x0000_0080;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct RECT {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    struct BITMAPINFOHEADER {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct RGBQUAD {
        rgb_blue: u8,
        rgb_green: u8,
        rgb_red: u8,
        rgb_reserved: u8,
    }

    #[repr(C)]
    struct BITMAPINFO {
        bmi_header: BITMAPINFOHEADER,
        bmi_colors: [RGBQUAD; 1],
    }

    #[repr(C)]
    struct MONITORINFO {
        cb_size: u32,
        rc_monitor: RECT,
        rc_work: RECT,
        dw_flags: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(HWND, LPARAM) -> BOOL,
            l_param: LPARAM,
        ) -> BOOL;
        fn IsWindow(hwnd: HWND) -> BOOL;
        fn IsWindowVisible(hwnd: HWND) -> BOOL;
        fn IsIconic(hwnd: HWND) -> BOOL;
        fn GetWindowTextW(hwnd: HWND, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowTextLengthW(hwnd: HWND) -> i32;
        fn GetWindowRect(hwnd: HWND, lp_rect: *mut RECT) -> BOOL;
        fn GetDC(hwnd: HWND) -> HDC;
        fn ReleaseDC(hwnd: HWND, hdc: HDC) -> i32;
        fn PrintWindow(hwnd: HWND, hdc_blt: HDC, n_flags: u32) -> BOOL;
        fn GetWindowLongW(hwnd: HWND, n_index: i32) -> i32;
        fn EnumDisplayMonitors(
            hdc: HDC,
            lprc_clip: *const RECT,
            lpfn_enum: unsafe extern "system" fn(HMONITOR, HDC, *mut RECT, LPARAM) -> BOOL,
            dw_data: LPARAM,
        ) -> BOOL;
        fn GetMonitorInfoW(h_monitor: HMONITOR, lpmi: *mut MONITORINFO) -> BOOL;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(hdc: HDC) -> HDC;
        fn DeleteDC(hdc: HDC) -> BOOL;
        fn CreateCompatibleBitmap(hdc: HDC, cx: i32, cy: i32) -> HBITMAP;
        fn SelectObject(hdc: HDC, h: HGDIOBJ) -> HGDIOBJ;
        fn DeleteObject(ho: HGDIOBJ) -> BOOL;
        fn BitBlt(
            hdc: HDC,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            hdc_src: HDC,
            x1: i32,
            y1: i32,
            rop: u32,
        ) -> BOOL;
        fn StretchBlt(
            hdc_dest: HDC,
            x_dest: i32,
            y_dest: i32,
            w_dest: i32,
            h_dest: i32,
            hdc_src: HDC,
            x_src: i32,
            y_src: i32,
            w_src: i32,
            h_src: i32,
            rop: u32,
        ) -> BOOL;
        fn SetStretchBltMode(hdc: HDC, mode: i32) -> i32;
        fn GetDIBits(
            hdc: HDC,
            hbm: HBITMAP,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut u8,
            lpbmi: *mut BITMAPINFO,
            usage: u32,
        ) -> i32;
    }

    #[derive(Clone)]
    struct MonitorItem {
        rect: RECT,
        is_primary: bool,
    }

    unsafe extern "system" fn enum_monitor_cb(
        h_monitor: HMONITOR,
        _hdc: HDC,
        _lprc: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        let list = &mut *(data as *mut Vec<MonitorItem>);
        let mut info = MONITORINFO {
            cb_size: size_of::<MONITORINFO>() as u32,
            rc_monitor: RECT::default(),
            rc_work: RECT::default(),
            dw_flags: 0,
        };
        if GetMonitorInfoW(h_monitor, &mut info) != 0 {
            list.push(MonitorItem {
                rect: info.rc_monitor,
                is_primary: (info.dw_flags & 1) != 0,
            });
        }
        1
    }

    fn list_monitors() -> Vec<MonitorItem> {
        let mut monitors = Vec::new();
        unsafe {
            EnumDisplayMonitors(
                0,
                null(),
                enum_monitor_cb,
                (&mut monitors as *mut Vec<MonitorItem>) as LPARAM,
            );
        }
        monitors
    }

    fn should_skip_title(title: &str) -> bool {
        let t = title.trim();
        if t.is_empty() {
            return true;
        }
        matches!(
            t,
            "Program Manager"
                | "Settings"
                | "Windows Input Experience"
                | "XuanZhi"
                | "随手便签"
                | "Default IME"
                | "MSCTFIME UI"
        )
    }

    unsafe extern "system" fn enum_window_cb(hwnd: HWND, data: LPARAM) -> BOOL {
        let list = &mut *(data as *mut Vec<(HWND, String, RECT)>);
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return 1;
        }
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        if (ex_style & WS_EX_TOOLWINDOW) != 0 {
            return 1;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return 1;
        }
        let mut buf = vec![0u16; (len as usize) + 1];
        let got = GetWindowTextW(hwnd, buf.as_mut_ptr(), len + 1);
        if got <= 0 {
            return 1;
        }
        let title = String::from_utf16_lossy(&buf[..got as usize]);
        if should_skip_title(&title) {
            return 1;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return 1;
        }
        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        if w < 180 || h < 120 {
            return 1;
        }
        list.push((hwnd, title, rect));
        1
    }

    fn encode_bmp24_base64(width: i32, height: i32, pixels: &[u8]) -> String {
        let stride = ((width * 3 + 3) / 4) * 4;
        let img_size = (stride * height) as u32;
        let file_size = 54 + img_size;
        let mut bmp = Vec::with_capacity(file_size as usize);
        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&file_size.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&54u32.to_le_bytes());
        bmp.extend_from_slice(&40u32.to_le_bytes());
        bmp.extend_from_slice(&width.to_le_bytes());
        bmp.extend_from_slice(&height.to_le_bytes());
        bmp.extend_from_slice(&1u16.to_le_bytes());
        bmp.extend_from_slice(&24u16.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&img_size.to_le_bytes());
        bmp.extend_from_slice(&0i32.to_le_bytes());
        bmp.extend_from_slice(&0i32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(pixels);
        STANDARD.encode(&bmp)
    }

    fn is_mostly_black(pixels: &[u8]) -> bool {
        if pixels.is_empty() {
            return true;
        }
        let step = (pixels.len() / 64).max(3);
        let mut non_zero = 0usize;
        let mut i = 0;
        while i < pixels.len() {
            if pixels[i] > 2 {
                non_zero += 1;
                if non_zero >= 3 {
                    return false;
                }
            }
            i += step;
        }
        true
    }

    fn read_bitmap_bmp24(hdc: HDC, hbmp: HBITMAP, width: i32, height: i32) -> Option<Vec<u8>> {
        let stride = ((width * 3 + 3) / 4) * 4;
        let img_size = (stride * height) as usize;
        let mut pixels = vec![0u8; img_size];
        let mut bmi = BITMAPINFO {
            bmi_header: BITMAPINFOHEADER {
                bi_size: size_of::<BITMAPINFOHEADER>() as u32,
                bi_width: width,
                bi_height: height,
                bi_planes: 1,
                bi_bit_count: 24,
                bi_compression: BI_RGB,
                bi_size_image: img_size as u32,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            },
            bmi_colors: [RGBQUAD::default()],
        };
        let lines = unsafe {
            GetDIBits(
                hdc,
                hbmp,
                0,
                height as u32,
                pixels.as_mut_ptr(),
                &mut bmi,
                DIB_RGB_COLORS,
            )
        };
        if lines == 0 {
            None
        } else {
            Some(pixels)
        }
    }

    fn make_thumbnail_base64(src_dc: HDC, src_w: i32, src_h: i32, max_w: i32) -> String {
        if src_w <= 0 || src_h <= 0 {
            return String::new();
        }
        let tw = src_w.min(max_w).max(64);
        let th = ((src_h as f64) * (tw as f64) / (src_w as f64))
            .round()
            .max(40.0) as i32;
        unsafe {
            let screen_dc = GetDC(0);
            if screen_dc == 0 {
                return String::new();
            }
            let thumb_dc = CreateCompatibleDC(screen_dc);
            let thumb_bmp = CreateCompatibleBitmap(screen_dc, tw, th);
            let out = if thumb_dc != 0 && thumb_bmp != 0 {
                let old = SelectObject(thumb_dc, thumb_bmp);
                SetStretchBltMode(thumb_dc, HALFTONE);
                StretchBlt(thumb_dc, 0, 0, tw, th, src_dc, 0, 0, src_w, src_h, SRCCOPY);
                let pixels = read_bitmap_bmp24(thumb_dc, thumb_bmp, tw, th);
                SelectObject(thumb_dc, old);
                pixels
                    .map(|p| encode_bmp24_base64(tw, th, &p))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            if thumb_bmp != 0 {
                DeleteObject(thumb_bmp);
            }
            if thumb_dc != 0 {
                DeleteDC(thumb_dc);
            }
            ReleaseDC(0, screen_dc);
            out
        }
    }

    fn capture_rect_dc(rect: RECT, thumb_only: bool) -> Result<(i32, i32, String), String> {
        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        if w <= 0 || h <= 0 {
            return Err("屏幕区域尺寸无效".into());
        }
        unsafe {
            let screen_dc = GetDC(0);
            if screen_dc == 0 {
                return Err("无法获取屏幕绘制上下文".into());
            }
            let mem_dc = CreateCompatibleDC(screen_dc);
            let mem_bmp = CreateCompatibleBitmap(screen_dc, w, h);
            let result = if mem_dc != 0 && mem_bmp != 0 {
                let old = SelectObject(mem_dc, mem_bmp);
                let ok = BitBlt(
                    mem_dc,
                    0,
                    0,
                    w,
                    h,
                    screen_dc,
                    rect.left,
                    rect.top,
                    SRCCOPY | CAPTUREBLT,
                );
                let out = if ok != 0 {
                    if thumb_only {
                        Ok((w, h, make_thumbnail_base64(mem_dc, w, h, 240)))
                    } else {
                        read_bitmap_bmp24(mem_dc, mem_bmp, w, h)
                            .map(|p| (w, h, encode_bmp24_base64(w, h, &p)))
                            .ok_or_else(|| "读取屏幕像素失败".into())
                    }
                } else {
                    Err("截取屏幕失败".into())
                };
                SelectObject(mem_dc, old);
                out
            } else {
                Err("创建屏幕缓存失败".into())
            };
            if mem_bmp != 0 {
                DeleteObject(mem_bmp);
            }
            if mem_dc != 0 {
                DeleteDC(mem_dc);
            }
            ReleaseDC(0, screen_dc);
            result
        }
    }

    fn capture_window_dc(hwnd: HWND, thumb_only: bool) -> Result<(i32, i32, String), String> {
        unsafe {
            if IsWindow(hwnd) == 0 {
                return Err("目标窗口已关闭".into());
            }
            if IsIconic(hwnd) != 0 {
                return Err("目标窗口已最小化，请还原窗口后重试".into());
            }
            let mut rect = RECT::default();
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return Err("无法获取窗口尺寸".into());
            }
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w <= 0 || h <= 0 {
                return Err("目标窗口尺寸无效".into());
            }
            let screen_dc = GetDC(0);
            if screen_dc == 0 {
                return Err("无法获取屏幕绘制上下文".into());
            }
            let mem_dc = CreateCompatibleDC(screen_dc);
            let mem_bmp = CreateCompatibleBitmap(screen_dc, w, h);
            let result = if mem_dc != 0 && mem_bmp != 0 {
                let old = SelectObject(mem_dc, mem_bmp);
                let mut ok = PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT) != 0;
                if !ok {
                    ok = PrintWindow(hwnd, mem_dc, 0) != 0;
                }
                let mut need_bitblt = !ok;
                if ok && !thumb_only {
                    if let Some(p) = read_bitmap_bmp24(mem_dc, mem_bmp, w, h) {
                        if !is_mostly_black(&p) {
                            SelectObject(mem_dc, old);
                            if mem_bmp != 0 {
                                DeleteObject(mem_bmp);
                            }
                            if mem_dc != 0 {
                                DeleteDC(mem_dc);
                            }
                            ReleaseDC(0, screen_dc);
                            return Ok((w, h, encode_bmp24_base64(w, h, &p)));
                        }
                        need_bitblt = true;
                    } else {
                        need_bitblt = true;
                    }
                }
                let mut bitblt_ok = true;
                if need_bitblt {
                    bitblt_ok = BitBlt(
                        mem_dc,
                        0,
                        0,
                        w,
                        h,
                        screen_dc,
                        rect.left,
                        rect.top,
                        SRCCOPY | CAPTUREBLT,
                    ) != 0;
                }
                let out = if !bitblt_ok {
                    Err("复制窗口像素失败，请确认窗口未被最小化或受权限保护".into())
                } else if thumb_only {
                    Ok((w, h, make_thumbnail_base64(mem_dc, w, h, 240)))
                } else {
                    read_bitmap_bmp24(mem_dc, mem_bmp, w, h)
                        .map(|p| (w, h, encode_bmp24_base64(w, h, &p)))
                        .ok_or_else(|| "读取窗口像素失败".into())
                };
                SelectObject(mem_dc, old);
                out
            } else {
                Err("创建窗口缓存失败".into())
            };
            if mem_bmp != 0 {
                DeleteObject(mem_bmp);
            }
            if mem_dc != 0 {
                DeleteDC(mem_dc);
            }
            ReleaseDC(0, screen_dc);
            result
        }
    }

    pub fn list_sources() -> Vec<CaptureSource> {
        let mut sources = Vec::new();
        let monitors = list_monitors();
        for (idx, m) in monitors.iter().enumerate() {
            let label = if m.is_primary {
                format!("主屏幕（显示器 {}）", idx + 1)
            } else {
                format!("扩展屏幕（显示器 {}）", idx + 1)
            };
            if let Ok((w, h, thumb)) = capture_rect_dc(m.rect, true) {
                sources.push(CaptureSource {
                    id: format!("screen:{idx}"),
                    kind: "screen",
                    title: label,
                    width: w,
                    height: h,
                    thumb_base64: thumb,
                });
            }
        }

        let mut windows: Vec<(HWND, String, RECT)> = Vec::new();
        unsafe {
            EnumWindows(
                enum_window_cb,
                (&mut windows as *mut Vec<(HWND, String, RECT)>) as LPARAM,
            );
        }
        // 把梦幻西游窗口排在最前，方便玩家一眼选中
        windows.sort_by_key(|(_, title, _)| {
            let is_game = title.contains("梦幻") || title.contains("XYQ");
            (!is_game, title.clone())
        });
        for (hwnd, title, rect) in windows.into_iter().take(24) {
            let thumb = capture_window_dc(hwnd, true)
                .map(|(_, _, b64)| b64)
                .unwrap_or_default();
            sources.push(CaptureSource {
                id: format!("win:{hwnd}"),
                kind: "window",
                title,
                width: rect.right - rect.left,
                height: rect.bottom - rect.top,
                thumb_base64: thumb,
            });
        }
        sources
    }

    pub fn capture_source(source_id: &str) -> Result<CaptureFrame, String> {
        if let Some(rest) = source_id.strip_prefix("screen:") {
            let idx: usize = rest.parse().map_err(|_| "无效的屏幕编号".to_string())?;
            let monitors = list_monitors();
            let mon = monitors
                .get(idx)
                .ok_or_else(|| "所选显示器已断开".to_string())?;
            let (w, h, data_base64) = capture_rect_dc(mon.rect, false)?;
            return Ok(CaptureFrame {
                mime: "image/bmp",
                data_base64,
                width: w,
                height: h,
            });
        }
        if let Some(rest) = source_id.strip_prefix("win:") {
            let hwnd: HWND = rest.parse().map_err(|_| "无效的窗口标识".to_string())?;
            let (w, h, data_base64) = capture_window_dc(hwnd, false)?;
            return Ok(CaptureFrame {
                mime: "image/bmp",
                data_base64,
                width: w,
                height: h,
            });
        }
        Err("不支持的捕获来源".into())
    }
}

#[tauri::command]
pub async fn cixin_list_capture_sources() -> Result<Vec<CaptureSource>, String> {
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(win::list_sources)
            .await
            .map_err(|e| format!("枚举画面来源失败: {e}"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn cixin_capture_frame(source_id: String) -> Result<CaptureFrame, String> {
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(move || win::capture_source(&source_id))
            .await
            .map_err(|e| format!("抓屏线程失败: {e}"))?
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = source_id;
        Err("当前系统暂不支持原生抓屏，请改用 OBS 直连或 Ctrl+V 粘贴".into())
    }
}
