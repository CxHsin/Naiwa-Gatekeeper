#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod hotkey;
mod monitor;

use config::AppConfig;
use monitor::SlackingMonitor;
use serde::Serialize;
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent};
use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
};

extern "system" {
    fn CreateMutexW(
        lp_mutex_attributes: *const core::ffi::c_void,
        b_initial_owner: i32,
        lp_name: *const u16,
    ) -> *mut core::ffi::c_void;
}

/// 单实例检测：如果程序已在后台/托盘运行，再次双击时直接把已有窗口唤醒到前台
fn focus_existing_instance_if_running() -> bool {
    unsafe {
        let mutex_name: Vec<u16> = "Local\\NaiwaGatekeeperSingleInstanceMutex\0"
            .encode_utf16()
            .collect();
        let _handle = CreateMutexW(std::ptr::null(), 0, mutex_name.as_ptr());
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let title: Vec<u16> = "Naiwa-Gatekeeper\0".encode_utf16().collect();
            let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
            if !hwnd.is_null() {
                ShowWindow(hwnd, SW_SHOW);
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
            }
            return true;
        }
    }
    false
}

struct AppState {
    config: Arc<Mutex<AppConfig>>,
    monitor: Arc<Mutex<SlackingMonitor>>,
    preview_mode: Arc<Mutex<bool>>,
    hotkey_tx: Mutex<Option<Sender<String>>>,
}

#[derive(Debug, Clone, Serialize)]
struct OverlayCommand {
    cmd: String, // "peek" | "preview_peek" | "hide_peek" | "laugh" | "retreat" | "praise" | "stop_all" | "sync_config"
    label: String,
    duration: f64,
    remaining: f64,
    progress_ratio: f64,
    escalation_level: u32,
    is_relapse: bool,
    message: String,
    sound_enabled: bool,
    volume: f64,
}

fn default_cmd(cmd: &str, cfg: &AppConfig) -> OverlayCommand {
    OverlayCommand {
        cmd: cmd.to_string(),
        label: String::new(),
        duration: 0.0,
        remaining: 0.0,
        progress_ratio: 0.0,
        escalation_level: 0,
        is_relapse: false,
        message: String::new(),
        sound_enabled: cfg.sound_enabled,
        volume: cfg.volume,
    }
}

/// 覆盖层全程保持纯透明 + 鼠标穿透（无底部按钮，随时可切回工作窗口或按全局快捷键退场）
fn ensure_overlay_visible(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("overlay") {
        if let Ok(Some(mon)) = win.primary_monitor() {
            let pos = mon.position();
            let sz = mon.size();
            let _ = win.set_position(PhysicalPosition::new(pos.x, pos.y));
            let _ = win.set_size(PhysicalSize::new(sz.width, sz.height));
        }
        let _ = win.set_ignore_cursor_events(true);
        let _ = win.show();
        let _ = win.set_always_on_top(true);
    }
}

fn trigger_dismiss(
    app: &AppHandle,
    cfg_arc: &Arc<Mutex<AppConfig>>,
    mon_arc: &Arc<Mutex<SlackingMonitor>>,
    preview_arc: &Arc<Mutex<bool>>,
) {
    let was_preview = {
        let mut pm = preview_arc.lock().unwrap();
        let prev = *pm;
        *pm = false;
        prev
    };
    let cfg = cfg_arc.lock().unwrap().clone();
    let was_laughing = {
        let mut mon = mon_arc.lock().unwrap();
        let active = mon.stage == "laugh" || mon.stage == "escalate";
        mon.repent(cfg.relapse_window_seconds);
        active
    };

    if was_preview || was_laughing {
        ensure_overlay_visible(app);
        let _ = app.emit("overlay-command", default_cmd("retreat", &cfg));
    } else {
        let _ = app.emit("overlay-command", default_cmd("stop_all", &cfg));
    }
}

#[tauri::command]
fn get_config(state: State<AppState>) -> AppConfig {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
fn save_config(app: AppHandle, state: State<AppState>, new_config: AppConfig) -> Result<(), String> {
    new_config.save()?;
    let hotkey_changed = {
        let mut cfg = state.config.lock().unwrap();
        let changed = cfg.dismiss_hotkey != new_config.dismiss_hotkey;
        *cfg = new_config.clone();
        changed
    };

    if hotkey_changed {
        if let Some(ref tx) = *state.hotkey_tx.lock().unwrap() {
            let _ = tx.send(new_config.dismiss_hotkey.clone());
        }
    }

    let payload = default_cmd("sync_config", &new_config);
    let _ = app.emit("overlay-command", payload);
    let in_focus = state.monitor.lock().unwrap().focus_remaining.is_some();
    if !new_config.enabled && !in_focus {
        *state.preview_mode.lock().unwrap() = false;
        let stop_cmd = default_cmd("stop_all", &new_config);
        let _ = app.emit("overlay-command", stop_cmd);
    }
    Ok(())
}

#[tauri::command]
fn start_focus(app: AppHandle, state: State<AppState>, minutes: u32) {
    let mins = minutes.max(1);
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.focus_reward_minutes = mins;
        let _ = cfg.save();
    }
    state.monitor.lock().unwrap().start_focus(mins);
    let cfg = state.config.lock().unwrap().clone();
    let _ = app.emit("config-updated", cfg);
}

#[tauri::command]
fn stop_focus(app: AppHandle, state: State<AppState>) {
    *state.preview_mode.lock().unwrap() = false;
    state.monitor.lock().unwrap().stop_focus();
    let cfg = state.config.lock().unwrap().clone();
    let _ = app.emit("overlay-command", default_cmd("stop_all", &cfg));
}

#[tauri::command]
fn dismiss_overlay(app: AppHandle, state: State<AppState>) {
    trigger_dismiss(&app, &state.config, &state.monitor, &state.preview_mode);
}

#[tauri::command]
fn snooze(app: AppHandle, state: State<AppState>) {
    *state.preview_mode.lock().unwrap() = false;
    let cfg = state.config.lock().unwrap().clone();
    let mins = cfg.snooze_minutes.max(1);
    let was_laughing = {
        let mut mon = state.monitor.lock().unwrap();
        let active = mon.stage == "laugh" || mon.stage == "escalate";
        mon.snooze((mins as u64) * 60);
        active
    };

    if was_laughing {
        ensure_overlay_visible(&app);
        let _ = app.emit("overlay-command", default_cmd("retreat", &cfg));
    } else {
        let _ = app.emit("overlay-command", default_cmd("stop_all", &cfg));
    }
}

#[tauri::command]
fn cancel_snooze(state: State<AppState>) {
    state.monitor.lock().unwrap().cancel_snooze();
}

#[tauri::command]
fn preview_action(app: AppHandle, state: State<AppState>, action: String) {
    let cfg = state.config.lock().unwrap().clone();
    match action.as_str() {
        "peek" => {
            *state.preview_mode.lock().unwrap() = false;
            ensure_overlay_visible(&app);
            let mut cmd = default_cmd("preview_peek", &cfg);
            cmd.label = "哔哩哔哩".to_string();
            let _ = app.emit("overlay-command", cmd);
        }
        "laugh" => {
            *state.preview_mode.lock().unwrap() = true;
            ensure_overlay_visible(&app);
            let mut cmd = default_cmd("laugh", &cfg);
            cmd.label = "哔哩哔哩".to_string();
            cmd.duration = cfg.threshold_seconds as f64;
            cmd.escalation_level = 0;
            let _ = app.emit("overlay-command", cmd);
        }
        "escalate" => {
            *state.preview_mode.lock().unwrap() = true;
            ensure_overlay_visible(&app);
            let mut cmd = default_cmd("laugh", &cfg);
            cmd.label = "哔哩哔哩".to_string();
            cmd.duration = (cfg.threshold_seconds + 30) as f64;
            cmd.escalation_level = 2;
            let _ = app.emit("overlay-command", cmd);
        }
        "praise" => {
            *state.preview_mode.lock().unwrap() = false;
            ensure_overlay_visible(&app);
            let mut cmd = default_cmd("praise", &cfg);
            cmd.message = "专注完成".to_string();
            let _ = app.emit("overlay-command", cmd);
        }
        _ => {}
    }
}

#[tauri::command]
fn hide_overlay_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_ignore_cursor_events(true);
        let _ = win.hide();
    }
}

#[tauri::command]
fn minimize_main_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.minimize();
    }
}

#[tauri::command]
fn hide_main_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn main() {
    if focus_existing_instance_if_running() {
        return;
    }

    let initial_cfg = AppConfig::load();
    let initial_hotkey = initial_cfg.dismiss_hotkey.clone();
    let config = Arc::new(Mutex::new(initial_cfg));
    let monitor = Arc::new(Mutex::new(SlackingMonitor::new()));
    let preview_mode = Arc::new(Mutex::new(false));

    let bg_config = Arc::clone(&config);
    let bg_monitor = Arc::clone(&monitor);
    let bg_preview = Arc::clone(&preview_mode);

    let hk_config = Arc::clone(&config);
    let hk_monitor = Arc::clone(&monitor);
    let hk_preview = Arc::clone(&preview_mode);

    tauri::Builder::default()
        .manage(AppState {
            config,
            monitor,
            preview_mode,
            hotkey_tx: Mutex::new(None),
        })
        .setup(move |app| {
            // 1. 透明全屏覆盖层默认全程鼠标穿透
            if let Some(ov) = app.get_webview_window("overlay") {
                let _ = ov.set_ignore_cursor_events(true);
            }

            // 2. 启动 Win32 全局退场快捷键线程
            let hk_app = app.handle().clone();
            let tx = hotkey::spawn_hotkey_listener(initial_hotkey, move || {
                trigger_dismiss(&hk_app, &hk_config, &hk_monitor, &hk_preview);
            });
            *app.state::<AppState>().hotkey_tx.lock().unwrap() = Some(tx);

            // 3. 极简 Windows 系统托盘菜单
            let show_i = MenuItem::with_id(app, "show", "打开 Naiwa-Gatekeeper", true, None::<&str>)?;
            let stop_i = MenuItem::with_id(app, "dismiss", "退场 / 停止大笑", true, None::<&str>)?;
            let toggle_i = MenuItem::with_id(app, "toggle", "切换全天监控", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &stop_i, &toggle_i, &quit_i])?;

            let tray_cfg = Arc::clone(&bg_config);
            let tray_mon = Arc::clone(&bg_monitor);
            let tray_preview = Arc::clone(&bg_preview);
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Naiwa-Gatekeeper")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "dismiss" => trigger_dismiss(app, &tray_cfg, &tray_mon, &tray_preview),
                    "toggle" => {
                        let cfg = {
                            let mut c = tray_cfg.lock().unwrap();
                            c.enabled = !c.enabled;
                            let _ = c.save();
                            c.clone()
                        };
                        let _ = app.emit("config-updated", cfg.clone());
                        let in_focus = tray_mon.lock().unwrap().focus_remaining.is_some();
                        if !cfg.enabled && !in_focus {
                            *tray_preview.lock().unwrap() = false;
                            let _ = app.emit("overlay-command", default_cmd("stop_all", &cfg));
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;

            // 4. 后台 500ms 桌面窗口监控线程
            let app_handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut last_stage = String::from("calm");
                loop {
                    std::thread::sleep(Duration::from_millis(500));
                    let cfg = bg_config.lock().unwrap().clone();
                    let snap = bg_monitor.lock().unwrap().tick(&cfg);
                    let _ = app_handle.emit("monitor-snapshot", &snap);

                    let in_preview = *bg_preview.lock().unwrap();
                    if snap.focus_completed_just_now && !in_preview {
                        ensure_overlay_visible(&app_handle);
                        let mut cmd = default_cmd("praise", &cfg);
                        cmd.message = "专注完成".to_string();
                        let _ = app_handle.emit("overlay-command", cmd);
                    }

                    if in_preview {
                        continue;
                    }

                    match snap.stage.as_str() {
                        "peek" => {
                            ensure_overlay_visible(&app_handle);
                            let mut cmd = default_cmd("peek", &cfg);
                            cmd.label = snap.matched_label.clone();
                            cmd.remaining = (snap.threshold_seconds as f64 - snap.slacking_seconds).max(0.0);
                            cmd.progress_ratio = snap.slacking_seconds / (snap.threshold_seconds.max(1) as f64);
                            let _ = app_handle.emit("overlay-command", cmd);
                        }
                        "laugh" | "escalate" => {
                            ensure_overlay_visible(&app_handle);
                            let mut cmd = default_cmd("laugh", &cfg);
                            cmd.label = snap.matched_label.clone();
                            cmd.duration = snap.slacking_seconds;
                            cmd.escalation_level = snap.escalation_level;
                            cmd.is_relapse = snap.is_relapse;
                            let _ = app_handle.emit("overlay-command", cmd);
                        }
                        _ => {
                            if last_stage == "laugh" || last_stage == "escalate" {
                                ensure_overlay_visible(&app_handle);
                                let _ = app_handle.emit("overlay-command", default_cmd("retreat", &cfg));
                            } else if last_stage == "peek" {
                                let _ = app_handle.emit("overlay-command", default_cmd("hide_peek", &cfg));
                            }
                        }
                    }

                    last_stage = snap.stage.clone();
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            start_focus,
            stop_focus,
            dismiss_overlay,
            snooze,
            cancel_snooze,
            preview_action,
            hide_overlay_window,
            minimize_main_window,
            hide_main_window,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
