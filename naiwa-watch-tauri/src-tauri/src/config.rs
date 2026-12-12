use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub enabled: bool, // false = 仅专注期间监控；true = 全天监控
    pub threshold_seconds: u32,
    pub peek_ratio: f64,
    pub recovery_seconds: u32,
    pub escalation_interval: u32,
    pub idle_pause_seconds: u32,
    pub relapse_window_seconds: u32,
    pub focus_reward_minutes: u32,
    pub snooze_minutes: u32,
    pub dismiss_hotkey: String, // 例如 "Alt+Q", "Ctrl+Shift+Q", "F9"
    pub sound_enabled: bool,
    pub volume: f64,
    pub keywords: Vec<String>,
    pub processes: Vec<String>,
    pub whitelist_keywords: Vec<String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            threshold_seconds: 15,
            peek_ratio: 0.80,
            recovery_seconds: 3, // 切回工作保持 3 秒干脆退场
            escalation_interval: 15,
            idle_pause_seconds: 60,
            relapse_window_seconds: 60,
            focus_reward_minutes: 45,
            snooze_minutes: 15,
            dismiss_hotkey: "Alt+Q".to_string(),
            sound_enabled: true,
            volume: 0.85,
            keywords: vec![
                "哔哩哔哩",
                "bilibili",
                "抖音",
                "douyin",
                "youtube",
                "小红书",
                "微博",
                "weibo",
                "快手",
                "斗鱼",
                "虎牙",
                "爱奇艺",
                "腾讯视频",
                "芒果tv",
                "优酷",
                "netflix",
                "tiktok",
                "twitch",
                "知乎",
                "贴吧",
                "虎扑",
                "nga",
            ]
            .into_iter()
            .map(String::from)
            .collect(),
            processes: vec![
                "douyin.exe",
                "bilibili.exe",
                "iqiyiclient.exe",
                "qqlive.exe",
                "youkumedia.exe",
                "steam.exe",
                "steamwebhelper.exe",
                "epicgameslauncher.exe",
                "wegame.exe",
                "cloudmusic.exe",
            ]
            .into_iter()
            .map(String::from)
            .collect(),
            whitelist_keywords: vec![
                "腾讯会议",
                "wemeet",
                "zoom",
                "teams",
                "钉钉会议",
                "飞书会议",
                "Naiwa-Gatekeeper",
                "奶蛙监督官",
            ]
            .into_iter()
            .map(String::from)
            .collect(),
        }
    }
}

pub fn config_path() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join("naiwa_config.json");
            if candidate.exists() || !dir.to_string_lossy().contains("target") {
                return candidate;
            }
        }
    }
    PathBuf::from("naiwa_config.json")
}

impl AppConfig {
    pub fn load() -> Self {
        let path = config_path();
        if let Ok(text) = fs::read_to_string(&path) {
            if let Ok(cfg) = serde_json::from_str::<AppConfig>(&text) {
                return cfg;
            }
        }
        let cfg = Self::default();
        let _ = cfg.save();
        cfg
    }

    pub fn save(&self) -> Result<(), String> {
        let path = config_path();
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        fs::write(path, text).map_err(|e| e.to_string())
    }
}
