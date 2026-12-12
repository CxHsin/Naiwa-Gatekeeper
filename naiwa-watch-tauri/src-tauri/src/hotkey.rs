use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::Duration;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, MOD_WIN,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY};

const HOTKEY_ID: i32 = 0x4E57; // 'NW'

/// 解析类似 "Alt+Q" / "Ctrl+Shift+Q" / "F9" 为 Win32 (modifiers, vk)
pub fn parse_hotkey(spec: &str) -> Option<(u32, u32)> {
    let mut mods: u32 = MOD_NOREPEAT;
    let mut vk: Option<u32> = None;

    for raw_part in spec.split('+') {
        let part = raw_part.trim().to_uppercase();
        if part.is_empty() {
            continue;
        }
        match part.as_str() {
            "CTRL" | "CONTROL" => mods |= MOD_CONTROL,
            "ALT" => mods |= MOD_ALT,
            "SHIFT" => mods |= MOD_SHIFT,
            "WIN" | "META" | "SUPER" => mods |= MOD_WIN,
            "ESC" | "ESCAPE" => vk = Some(0x1B),
            "SPACE" => vk = Some(0x20),
            "TAB" => vk = Some(0x09),
            "ENTER" | "RETURN" => vk = Some(0x0D),
            "BACKSPACE" => vk = Some(0x08),
            "DELETE" | "DEL" => vk = Some(0x2E),
            s if s.len() == 1 => {
                let b = s.as_bytes()[0];
                if b.is_ascii_uppercase() || b.is_ascii_digit() {
                    vk = Some(b as u32);
                }
            }
            s if s.starts_with('F') => {
                if let Ok(n) = s[1..].parse::<u32>() {
                    if (1..=12).contains(&n) {
                        vk = Some(0x6F + n); // VK_F1 = 0x70
                    }
                }
            }
            _ => {}
        }
    }

    vk.map(|k| (mods, k))
}

/// 启动独立的 Windows 全局热键监听线程，支持运行时动态更换快捷键
pub fn spawn_hotkey_listener<F>(initial_spec: String, on_trigger: F) -> Sender<String>
where
    F: Fn() + Send + 'static,
{
    let (tx, rx) = mpsc::channel::<String>();

    thread::spawn(move || {
        let mut registered = false;
        let register_spec = |spec: &str, was_reg: &mut bool| {
            unsafe {
                if *was_reg {
                    UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID);
                    *was_reg = false;
                }
                if let Some((mods, vk)) = parse_hotkey(spec) {
                    if RegisterHotKey(std::ptr::null_mut(), HOTKEY_ID, mods, vk) != 0 {
                        *was_reg = true;
                    }
                }
            }
        };

        register_spec(&initial_spec, &mut registered);

        let mut msg: MSG = unsafe { std::mem::zeroed() };
        loop {
            // 检查是否有新的快捷键需要热更新
            while let Ok(new_spec) = rx.try_recv() {
                register_spec(&new_spec, &mut registered);
            }

            unsafe {
                while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                    if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID as usize {
                        on_trigger();
                    }
                }
            }

            thread::sleep(Duration::from_millis(25));
        }
    });

    tx
}
