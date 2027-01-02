//! 桌面端：托盘菜单与主窗口控制。
//!
//! 记账数据只由主窗口的前端读写。托盘把操作通过事件发给主窗口执行，
//! 主窗口调用 `tray_update` 刷新托盘，避免后台并发写数据文件。

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, Wry,
};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

pub const MAIN: &str = "main";
pub const QUICK_PAD: &str = "quick-pad";
pub const ZHUAGUI_PAD: &str = "zhuagui-pad";
pub const XIANGYAO_PAD: &str = "xiangyao-pad";
const TRAY_ID: &str = "main-tray";

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// 托盘里需要随状态更新的菜单项
struct TrayMenu {
    status: MenuItem<Wry>,
    start: MenuItem<Wry>,
    offline: MenuItem<Wry>,
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_main_window(app);
        }
    }
}

pub fn setup(app: &App) -> tauri::Result<()> {
    let status = MenuItem::with_id(app, "status", "未上线", false, None::<&str>)?;
    let start = MenuItem::with_id(app, "start", "开刷（默认上线的号）", true, None::<&str>)?;
    let offline = MenuItem::with_id(app, "offline", "下线结算…", false, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "打开主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&status, &sep1, &start, &offline, &sep2, &show, &sep3, &quit],
    )?;

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("XuanZhi")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "quit" => {
                let _ = app.save_window_state(
                    StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED,
                );
                app.exit(0);
            }
            id @ ("start" | "offline") => {
                let _ = app.emit_to(MAIN, "tray-action", id);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } => show_main_window(tray.app_handle()),
            // 主窗口隐藏时前端定时器可能被节流，悬停时请前端立即刷新提示
            TrayIconEvent::Enter { .. } => {
                let _ = tray.app_handle().emit_to(MAIN, "tray-hover", ());
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    app.manage(TrayMenu {
        status,
        start,
        offline,
    });
    Ok(())
}

/// 前端同步托盘状态：提示文字、菜单状态行以及开刷 / 下线结算是否可用
#[tauri::command]
pub fn tray_update(app: AppHandle, status: String, tooltip: String, active: bool) -> Res<()> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_tooltip(Some(tooltip)).map_err(err)?;
    }
    let menu = app.state::<TrayMenu>();
    menu.status.set_text(status).map_err(err)?;
    menu.start.set_enabled(!active).map_err(err)?;
    menu.offline.set_enabled(active).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub fn main_show(app: AppHandle) {
    show_main_window(&app);
}

#[tauri::command]
pub fn main_toggle(app: AppHandle) {
    toggle_main_window(&app);
}

const QUICK_PAD_DEFAULT_W: f64 = 292.0;
const QUICK_PAD_DEFAULT_H: f64 = 416.0;
const QUICK_PAD_MIN_W: f64 = 292.0;
const QUICK_PAD_MIN_H: f64 = 360.0;

/// 打开置顶不抢焦点的独立悬浮小窗（随手便签）
#[tauri::command]
pub async fn cixin_overlay_show(
    app: AppHandle,
    width: Option<f64>,
    height: Option<f64>,
) -> Res<()> {
    if let Some(win) = app.get_webview_window(QUICK_PAD) {
        win.show().map_err(err)?;
        return Ok(());
    }
    let w = width
        .filter(|v| v.is_finite())
        .unwrap_or(QUICK_PAD_DEFAULT_W)
        .clamp(QUICK_PAD_MIN_W, 1200.0);
    let h = height
        .filter(|v| v.is_finite())
        .unwrap_or(QUICK_PAD_DEFAULT_H)
        .clamp(QUICK_PAD_MIN_H, 1200.0);
    WebviewWindowBuilder::new(
        &app,
        QUICK_PAD,
        WebviewUrl::App("index.html?window=quick-pad".into()),
    )
    .title("随手便签")
    .inner_size(w, h)
    .min_inner_size(QUICK_PAD_MIN_W, QUICK_PAD_MIN_H)
    .resizable(true)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .initialization_script("window.__QUICK_PAD__ = true;")
    .build()
    .map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn cixin_overlay_hide(app: AppHandle) -> Res<()> {
    if let Some(win) = app.get_webview_window(QUICK_PAD) {
        win.close().map_err(err)?;
    }
    Ok(())
}

const ZHUAGUI_PAD_DEFAULT_W: f64 = 256.0;
const ZHUAGUI_PAD_DEFAULT_H: f64 = 44.0;
const ZHUAGUI_PAD_MIN_W: f64 = 220.0;
const ZHUAGUI_PAD_MIN_H: f64 = 40.0;

/// 打开独立的抓鬼悬浮小窗（方案 C：灵动胶囊按需展开，纯透明窗壳避免 Win11 拖拽闪烁）
#[tauri::command]
pub async fn zhuagui_overlay_show(
    app: AppHandle,
    width: Option<f64>,
    height: Option<f64>,
) -> Res<()> {
    if let Some(win) = app.get_webview_window(ZHUAGUI_PAD) {
        win.show().map_err(err)?;
        return Ok(());
    }
    let w = width
        .filter(|v| v.is_finite())
        .unwrap_or(ZHUAGUI_PAD_DEFAULT_W)
        .clamp(ZHUAGUI_PAD_MIN_W, 1200.0);
    let h = height
        .filter(|v| v.is_finite())
        .unwrap_or(ZHUAGUI_PAD_DEFAULT_H)
        .clamp(ZHUAGUI_PAD_MIN_H, 1200.0);
    WebviewWindowBuilder::new(
        &app,
        ZHUAGUI_PAD,
        WebviewUrl::App("index.html?window=zhuagui-pad".into()),
    )
    .title("抓鬼便签")
    .inner_size(w, h)
    .min_inner_size(ZHUAGUI_PAD_MIN_W, ZHUAGUI_PAD_MIN_H)
    .resizable(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .initialization_script("window.__ZHUAGUI_PAD__ = true;")
    .build()
    .map_err(err)?;
    Ok(())
}

/// 动态调整抓鬼悬浮窗尺寸（用于待命胶囊与展开地图面板之间无缝切换，免除额外前端权限）
#[tauri::command]
pub async fn zhuagui_overlay_resize(app: AppHandle, width: f64, height: f64) -> Res<()> {
    if !width.is_finite() || !height.is_finite() {
        return Err("无效的悬浮窗尺寸".into());
    }
    let Some(win) = app.get_webview_window(ZHUAGUI_PAD) else {
        return Ok(());
    };
    let w = width.clamp(ZHUAGUI_PAD_MIN_W, 1200.0);
    let h = height.clamp(ZHUAGUI_PAD_MIN_H, 1200.0);
    win.set_size(tauri::LogicalSize::new(w, h)).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn zhuagui_overlay_hide(app: AppHandle) -> Res<()> {
    if let Some(win) = app.get_webview_window(ZHUAGUI_PAD) {
        win.close().map_err(err)?;
    }
    Ok(())
}

const XIANGYAO_PAD_DEFAULT_W: f64 = 256.0;
const XIANGYAO_PAD_DEFAULT_H: f64 = 44.0;
const XIANGYAO_PAD_MIN_W: f64 = 220.0;
const XIANGYAO_PAD_MIN_H: f64 = 40.0;

/// 打开独立的降妖伏魔悬浮小窗（纯透明窗壳，待命胶囊按需展开地图卡片）
#[tauri::command]
pub async fn xiangyao_overlay_show(
    app: AppHandle,
    width: Option<f64>,
    height: Option<f64>,
) -> Res<()> {
    if let Some(win) = app.get_webview_window(XIANGYAO_PAD) {
        win.show().map_err(err)?;
        return Ok(());
    }
    let w = width
        .filter(|v| v.is_finite())
        .unwrap_or(XIANGYAO_PAD_DEFAULT_W)
        .clamp(XIANGYAO_PAD_MIN_W, 1200.0);
    let h = height
        .filter(|v| v.is_finite())
        .unwrap_or(XIANGYAO_PAD_DEFAULT_H)
        .clamp(XIANGYAO_PAD_MIN_H, 1200.0);
    WebviewWindowBuilder::new(
        &app,
        XIANGYAO_PAD,
        WebviewUrl::App("index.html?window=xiangyao-pad".into()),
    )
    .title("降妖便签")
    .inner_size(w, h)
    .min_inner_size(XIANGYAO_PAD_MIN_W, XIANGYAO_PAD_MIN_H)
    .resizable(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .initialization_script("window.__XIANGYAO_PAD__ = true;")
    .build()
    .map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn xiangyao_overlay_resize(app: AppHandle, width: f64, height: f64) -> Res<()> {
    if !width.is_finite() || !height.is_finite() {
        return Err("无效的悬浮窗尺寸".into());
    }
    let Some(win) = app.get_webview_window(XIANGYAO_PAD) else {
        return Ok(());
    };
    let w = width.clamp(XIANGYAO_PAD_MIN_W, 1200.0);
    let h = height.clamp(XIANGYAO_PAD_MIN_H, 1200.0);
    win.set_size(tauri::LogicalSize::new(w, h)).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn xiangyao_overlay_hide(app: AppHandle) -> Res<()> {
    if let Some(win) = app.get_webview_window(XIANGYAO_PAD) {
        win.close().map_err(err)?;
    }
    Ok(())
}

/// 窗口关闭按钮只隐藏窗口：主窗口隐藏后托盘和快捷键继续工作
pub fn on_close_requested(window: &tauri::Window) -> bool {
    if window.label() == MAIN {
        let _ = window
            .app_handle()
            .save_window_state(StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED);
        let _ = window.hide();
        true
    } else if window.label() == ZHUAGUI_PAD {
        let _ = window
            .app_handle()
            .emit_to(MAIN, "zhuagui-overlay-closed", ());
        false
    } else if window.label() == XIANGYAO_PAD {
        let _ = window
            .app_handle()
            .emit_to(MAIN, "xiangyao-overlay-closed", ());
        false
    } else {
        false
    }
}
