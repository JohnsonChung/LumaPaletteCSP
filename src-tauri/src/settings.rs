use serde::{Deserialize, Serialize};
use std::fs;
use std::fs::OpenOptions;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Settings {
    /// When true, ALT+click / tray click only activates while the CSP window is
    /// the foreground window.
    pub restrict_to_csp: bool,
    /// Always-on: QR scanner + auto-reconnect only run while CSP is detected.
    /// Kept in the struct for save-file compatibility but no longer toggleable.
    #[serde(default = "always_true")]
    pub require_csp_running: bool,
    /// UI language: "en" | "zh-TW".
    #[serde(default = "default_language")]
    pub language: String,
    /// Color wheel model: "oklch" | "hsv" | "hsl" | "lab".
    pub wheel_type: String,
    /// Custom global shortcut accelerator string. Empty string disables it.
    #[serde(default = "default_hotkey")]
    pub global_hotkey: String,
    /// Whether `global_hotkey` is active. Lets the user switch the shortcut off
    /// without losing the key they configured.
    #[serde(default)]
    pub hotkey_enabled: bool,
    /// Whether ALT+left-click should summon Luma after CSP's own eyedropper
    /// commits the sampled brush color.
    #[serde(default = "always_true")]
    pub show_after_alt_pick: bool,
    /// Whether the first-run Status & Settings guide has been shown.
    #[serde(default)]
    pub has_seen_welcome: bool,
    /// Whether to show a once-per-launch tray notification after the first run.
    #[serde(default = "always_true")]
    pub notify_on_startup: bool,
    /// Where the palette appears relative to the summon point (cursor / hotkey
    /// invocation point). One of:
    /// "bottom-right" (default, right-handed),
    /// "bottom-left"  (left-handed mirror),
    /// "top-right",
    /// "top-left",
    /// "center"       (pin at cursor, palette centered on cursor).
    #[serde(default = "default_palette_offset")]
    pub palette_offset: String,
    /// Whether out-of-sRGB regions are masked on perceptual wheels (OKLCH / Lab).
    #[serde(default = "always_true")]
    pub gamut_warning: bool,
}

fn default_hotkey() -> String {
    String::new()
}
fn default_language() -> String {
    "en".into()
}
fn default_palette_offset() -> String {
    "bottom-right".into()
}
fn always_true() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            restrict_to_csp: false,
            require_csp_running: true,
            language: default_language(),
            wheel_type: "oklch".into(),
            global_hotkey: default_hotkey(),
            hotkey_enabled: false,
            show_after_alt_pick: true,
            has_seen_welcome: false,
            notify_on_startup: true,
            palette_offset: default_palette_offset(),
            gamut_warning: true,
        }
    }
}

impl Settings {
    /// The accelerator the hook should listen for: empty when disabled.
    pub fn active_hotkey(&self) -> String {
        if self.hotkey_enabled {
            self.global_hotkey.clone()
        } else {
            String::new()
        }
    }
}

pub fn exe_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.to_path_buf())
}

pub fn settings_path() -> Option<PathBuf> {
    Some(exe_dir()?.join("settings.json"))
}

pub fn exe_dir_is_writable() -> bool {
    let Some(dir) = exe_dir() else {
        return false;
    };
    let probe = dir.join(format!(".luma-write-test-{}", std::process::id()));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(probe);
            true
        }
        Err(_) => false,
    }
}

pub fn parse_settings_str(txt: &str) -> Settings {
    let mut settings: Settings = serde_json::from_str(txt).unwrap_or_default();
    // Save files written before `hotkey_enabled` existed signalled "on" by a
    // non-empty hotkey; preserve that so upgrading doesn't silently disable it.
    let has_enabled_field = serde_json::from_str::<serde_json::Value>(txt)
        .map(|v| v.get("hotkey_enabled").is_some())
        .unwrap_or(false);
    if !has_enabled_field {
        settings.hotkey_enabled = !settings.global_hotkey.is_empty();
    }
    settings
}

pub fn load() -> Settings {
    let Some(path) = settings_path() else {
        return Settings::default();
    };
    let Ok(txt) = fs::read_to_string(&path) else {
        return Settings::default();
    };
    parse_settings_str(&txt)
}

pub fn save(s: &Settings) {
    let Some(path) = settings_path() else {
        return;
    };
    if let Ok(json) = serde_json::to_string_pretty(s) {
        let _ = fs::write(path, json);
    }
}

pub struct SettingsStore {
    inner: Mutex<Settings>,
}

impl SettingsStore {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(load()),
        }
    }
    pub fn get(&self) -> Settings {
        self.inner.lock().unwrap().clone()
    }
    pub fn update<F: FnOnce(&mut Settings)>(&self, f: F) {
        let mut s = self.inner.lock().unwrap();
        f(&mut s);
        save(&s);
    }
}

impl Default for SettingsStore {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_settings_str, Settings};

    #[test]
    fn default_settings_enable_gamut_warning() {
        let s = Settings::default();
        assert!(s.gamut_warning);
        assert!(!s.hotkey_enabled);
        assert_eq!(s.active_hotkey(), "");
        assert_eq!(s.wheel_type, "oklch");
    }

    #[test]
    fn legacy_settings_json_without_gamut_warning_defaults_to_true() {
        let legacy = r#"{
            "restrict_to_csp": false,
            "wheel_type": "oklch",
            "palette_offset": "bottom-right"
        }"#;
        let parsed = parse_settings_str(legacy);
        assert!(parsed.gamut_warning);
        assert!(!parsed.hotkey_enabled);
    }

    #[test]
    fn explicit_gamut_warning_false_is_preserved() {
        let saved = r#"{
            "restrict_to_csp": true,
            "wheel_type": "oklch",
            "gamut_warning": false
        }"#;
        let parsed = parse_settings_str(saved);
        assert!(!parsed.gamut_warning);
    }

    #[test]
    fn legacy_non_empty_hotkey_auto_enables_hotkey_enabled_while_explicit_false_keeps_key() {
        let legacy_with_key = r#"{
            "restrict_to_csp": true,
            "wheel_type": "oklch",
            "global_hotkey": "Alt+P"
        }"#;
        let migrated = parse_settings_str(legacy_with_key);
        assert!(migrated.hotkey_enabled);
        assert_eq!(migrated.active_hotkey(), "Alt+P");

        let disabled_with_saved_key = r#"{
            "restrict_to_csp": true,
            "wheel_type": "oklch",
            "global_hotkey": "`",
            "hotkey_enabled": false
        }"#;
        let disabled = parse_settings_str(disabled_with_saved_key);
        assert!(!disabled.hotkey_enabled);
        assert_eq!(disabled.global_hotkey, "`");
        assert_eq!(disabled.active_hotkey(), "");
    }
}
