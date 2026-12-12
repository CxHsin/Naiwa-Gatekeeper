use crate::config::AppConfig;
use serde::Serialize;
use std::path::Path;
use std::time::Instant;
use windows_sys::Win32::Foundation::CloseHandle;
use windows_sys::Win32::System::SystemInformation::GetTickCount;
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
};

#[derive(Debug, Clone, Serialize)]
pub struct ForegroundInfo {
    pub title: String,
    pub process_name: String,
    pub idle_seconds: f64,
    pub has_window: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MonitorSnapshot {
    pub foreground: ForegroundInfo,
    pub always_monitor: bool,
    pub monitoring_active: bool,
    pub in_focus_session: bool,
    pub focus_remaining_seconds: f64,
    pub focus_total_seconds: f64,
    pub focus_completed_just_now: bool,
    pub focus_reward_minutes: u32,
    pub is_slacking: bool,
    pub matched_label: String,
    pub is_idle: bool,
    pub is_snoozed: bool,
    pub snooze_remaining: f64,
    pub slacking_seconds: f64,
    pub threshold_seconds: u32,
    pub stage: String, // "calm" | "peek" | "laugh" | "escalate"
    pub escalation_level: u32,
    pub is_relapse: bool,
}

pub fn get_idle_seconds() -> f64 {
    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut lii) != 0 {
            let now = GetTickCount();
            let diff = now.wrapping_sub(lii.dwTime);
            return (diff as f64) / 1000.0;
        }
    }
    0.0
}

pub fn get_foreground_info() -> ForegroundInfo {
    let idle = get_idle_seconds();
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return ForegroundInfo {
                title: String::new(),
                process_name: String::new(),
                idle_seconds: idle,
                has_window: false,
            };
        }

        let len = GetWindowTextLengthW(hwnd);
        let title = if len > 0 {
            let mut buf = vec![0u16; (len + 1) as usize];
            let read = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if read > 0 {
                String::from_utf16_lossy(&buf[..read as usize]).trim().to_string()
            } else {
                String::new()
            }
        } else {
            String::new()
        };

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut process_name = String::new();
        if pid != 0 {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !handle.is_null() {
                let mut buf = vec![0u16; 512];
                let mut size = buf.len() as u32;
                if QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size) != 0 {
                    let full = String::from_utf16_lossy(&buf[..size as usize]);
                    if let Some(fname) = Path::new(&full).file_name() {
                        process_name = fname.to_string_lossy().to_string();
                    }
                }
                CloseHandle(handle);
            }
        }

        ForegroundInfo {
            title,
            process_name,
            idle_seconds: idle,
            has_window: true,
        }
    }
}

pub struct SlackingMonitor {
    pub slacking_seconds: f64,
    pub recovery_elapsed: f64,
    pub laugh_elapsed: f64,
    pub focus_remaining: Option<f64>,
    pub focus_total: f64,
    pub stage: String,
    pub escalation_level: u32,
    pub last_matched_label: String,
    pub snooze_until: Option<Instant>,
    pub relapse_watch_until: Option<Instant>,
    pub is_relapse: bool,
    last_tick: Instant,
}

impl SlackingMonitor {
    pub fn new() -> Self {
        Self {
            slacking_seconds: 0.0,
            recovery_elapsed: 0.0,
            laugh_elapsed: 0.0,
            focus_remaining: None,
            focus_total: 0.0,
            stage: "calm".to_string(),
            escalation_level: 0,
            last_matched_label: String::new(),
            snooze_until: None,
            relapse_watch_until: None,
            is_relapse: false,
            last_tick: Instant::now(),
        }
    }

    pub fn start_focus(&mut self, minutes: u32) {
        let total = (minutes.max(1) as f64) * 60.0;
        self.focus_remaining = Some(total);
        self.focus_total = total;
        self.snooze_until = None;
        self.relapse_watch_until = None;
        self.reset_slacking();
    }

    pub fn stop_focus(&mut self) {
        self.focus_remaining = None;
        self.focus_total = 0.0;
        self.relapse_watch_until = None;
        self.reset_slacking();
    }

    pub fn match_slacking(&self, cfg: &AppConfig, info: &ForegroundInfo) -> Option<String> {
        let title_lower = info.title.to_lowercase();
        let proc_lower = info.process_name.to_lowercase();

        for wl in &cfg.whitelist_keywords {
            let clean = wl.trim().to_lowercase();
            if !clean.is_empty() && title_lower.contains(&clean) {
                return None;
            }
        }

        for kw in &cfg.keywords {
            let clean = kw.trim();
            if !clean.is_empty() && title_lower.contains(&clean.to_lowercase()) {
                return Some(clean.to_string());
            }
        }

        for proc in &cfg.processes {
            let clean = proc.trim();
            if !clean.is_empty() && proc_lower == clean.to_lowercase() {
                let label = info
                    .process_name
                    .strip_suffix(".exe")
                    .or_else(|| info.process_name.strip_suffix(".EXE"))
                    .unwrap_or(&info.process_name)
                    .to_string();
                return Some(label);
            }
        }

        None
    }

    pub fn repent(&mut self, relapse_secs: u32) {
        self.reset_slacking();
        self.relapse_watch_until =
            Some(Instant::now() + std::time::Duration::from_secs(relapse_secs.max(10) as u64));
    }

    pub fn snooze(&mut self, seconds: u64) {
        self.reset_slacking();
        self.snooze_until = Some(Instant::now() + std::time::Duration::from_secs(seconds.max(30)));
    }

    pub fn cancel_snooze(&mut self) {
        self.snooze_until = None;
    }

    pub fn reset_slacking(&mut self) {
        self.slacking_seconds = 0.0;
        self.recovery_elapsed = 0.0;
        self.laugh_elapsed = 0.0;
        self.escalation_level = 0;
        self.stage = "calm".to_string();
        self.is_relapse = false;
    }

    pub fn tick(&mut self, cfg: &AppConfig) -> MonitorSnapshot {
        let now = Instant::now();
        let dt = now.duration_since(self.last_tick).as_secs_f64().clamp(0.0, 2.0);
        self.last_tick = now;

        let info = get_foreground_info();
        let snooze_remaining = match self.snooze_until {
            Some(until) if until > now => until.duration_since(now).as_secs_f64(),
            _ => {
                self.snooze_until = None;
                0.0
            }
        };
        let is_snoozed = snooze_remaining > 0.0;
        let is_idle = info.idle_seconds >= cfg.idle_pause_seconds as f64;
        let in_focus = self.focus_remaining.is_some();
        let monitoring_active = !is_snoozed && (in_focus || cfg.enabled);
        let mut focus_completed_just_now = false;

        let matched = if monitoring_active {
            self.match_slacking(cfg, &info)
        } else {
            None
        };
        let is_slacking = matched.is_some();

        if let Some(ref lbl) = matched {
            self.last_matched_label = lbl.clone();
        }

        let threshold = cfg.threshold_seconds.max(3);

        if !monitoring_active {
            self.reset_slacking();
        } else if is_idle {
            // 离开电脑暂停计时（不扣专注倒计时，也不涨摸鱼进度）
        } else if is_slacking {
            self.recovery_elapsed = 0.0;

            // 二进宫抓包暴击
            if let Some(until) = self.relapse_watch_until {
                if now < until && self.stage == "calm" {
                    self.is_relapse = true;
                    self.slacking_seconds = threshold as f64;
                    self.laugh_elapsed = cfg.escalation_interval.max(5) as f64;
                    self.relapse_watch_until = None;
                } else {
                    if now >= until {
                        self.relapse_watch_until = None;
                    }
                    self.slacking_seconds += dt;
                }
            } else {
                self.slacking_seconds += dt;
            }

            // 仅在超时前最后 2 秒悄悄探头预警，干脆利落不拖沓
            let peek_window = 2.0_f64.min((threshold as f64) * 0.35);
            let peek_at = (threshold as f64) - peek_window;
            if self.slacking_seconds >= threshold as f64 {
                self.laugh_elapsed += dt;
                let interval = cfg.escalation_interval.max(5) as f64;
                self.escalation_level = (self.laugh_elapsed / interval).floor() as u32;
                self.stage = if self.escalation_level >= 1 {
                    "escalate".to_string()
                } else {
                    "laugh".to_string()
                };
            } else if self.slacking_seconds >= peek_at {
                self.stage = "peek".to_string();
                self.laugh_elapsed = 0.0;
                self.escalation_level = 0;
            } else {
                self.stage = "calm".to_string();
                self.laugh_elapsed = 0.0;
                self.escalation_level = 0;
            }
        } else {
            // 切回正经工作窗口
            if self.stage != "calm" {
                self.recovery_elapsed += dt;
                if self.recovery_elapsed >= cfg.recovery_seconds.max(1) as f64 {
                    self.reset_slacking();
                }
            } else {
                self.slacking_seconds = (self.slacking_seconds - dt * 1.5).max(0.0);
                // 只有在专注倒计时中且未摸鱼时，专注倒计时才会往前走！
                if let Some(rem) = self.focus_remaining {
                    let next = rem - dt;
                    if next <= 0.0 {
                        self.focus_remaining = None;
                        self.focus_total = 0.0;
                        self.reset_slacking();
                        focus_completed_just_now = true;
                    } else {
                        self.focus_remaining = Some(next);
                    }
                }
            }
        }

        MonitorSnapshot {
            foreground: info,
            always_monitor: cfg.enabled,
            monitoring_active,
            in_focus_session: self.focus_remaining.is_some(),
            focus_remaining_seconds: self.focus_remaining.unwrap_or(0.0),
            focus_total_seconds: self.focus_total,
            focus_completed_just_now,
            focus_reward_minutes: cfg.focus_reward_minutes,
            is_slacking,
            matched_label: matched.unwrap_or_else(|| self.last_matched_label.clone()),
            is_idle,
            is_snoozed,
            snooze_remaining,
            slacking_seconds: self.slacking_seconds,
            threshold_seconds: threshold,
            stage: self.stage.clone(),
            escalation_level: self.escalation_level,
            is_relapse: self.is_relapse,
        }
    }
}
