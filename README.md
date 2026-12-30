# Luma Palette CSP — 本版本修復說明 (v0.1.3 Custom Fix)

本分支為針對 Windows 多螢幕 / 自訂縮放環境下之介面裁切與 OKLCH 感知色盤色域遮罩行為的穩定修復版本（完整架構決策與根因分析請參閱 [`docs/adr/0001-palette-dpi-sizing-and-oklch-gamut-masking.md`](docs/adr/0001-palette-dpi-sizing-and-oklch-gamut-masking.md)）。

---

## 修復項目摘要

### 1. 修正彈出式選色器右緣與底緣被裁切的問題

- **穩定頂部列與安全基準尺寸**
  - 於 [`src/styles.css`](src/styles.css) 固定 `.topbar`（`min-height: 32px`）與 `#gamut-btn`（`height: 24px`）盒模型高度，消除 `⚠` 符號字體與繁體中文字體回退造成的行高差異，並調整 `.container` 對稱內距與底部留白。
  - 將 [`src/palette-layout.js`](src/palette-layout.js) 的 `MIN_PALETTE_H` 與 [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json) 中 `main` 視窗初始高度由 `310` 同步上調至 `324`。
- **重設並鎖定調色盤 WebView2 頁面縮放為 `1.0`**
  - 於 [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs) 啟動時對 `main` 視窗執行 `win.set_zoom(1.0)`，自動清除 WebView2 設定檔（`EBWebView`）中可能殘留的非 `1.0` 縮放倍率。
  - 於 [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json) 顯式設定 `"zoomHotkeysEnabled": false`，並在前端加入 `touch-action: none` 與攔截 `Ctrl + 滾輪` 縮放手勢，避免繪圖操作時誤觸放大。
- **跨螢幕 DPI 定位順序與 WebView2 CSS 可視區閉迴路補償**
  - 重構 [`src/main.js`](src/main.js) 的 `showPaletteAt()`：移除隱藏視窗下的 `requestAnimationFrame` 等待，改為先執行 `setPosition` 移至目標螢幕取得正確 DPI，再結合 Win32 `scaleFactor` 與 WebView2 實測倍率（`window.devicePixelRatio` / `innerSize` 對 `window.innerWidth` 比值，涵蓋 Windows 11「協助工具 → 文字大小」如 `110%` 等情境）計算並套用 `PhysicalSize`。
  - 在 `win.innerSize()` 與 `win.show()` 後加入即時 CSS 可視區（`window.innerWidth` / `window.innerHeight`）短少補償與邊界重夾限，確保右上角 `⚠` 按鈕、右側明度滑桿與色輪底部完整顯示。

### 2. 修正 OKLCH (perceptual) / Lab 預設色域遮罩與設定持久化

- **預設啟用 sRGB 色域遮罩**
  - 將 [`src/wheel.js`](src/wheel.js) 的 `OklchWheel`、`LabWheel` 與 [`src/main.js`](src/main.js) 的 `gamutWarning` 預設值改為 `true`，開箱即遮蔽超出 sRGB 色域的不合理區域，不再以 `gamutClamp` 邊界色填滿整圈色輪。
- **色域遮罩狀態持久化**
  - 於 [`src-tauri/src/settings.rs`](src-tauri/src/settings.rs) 的 `Settings` 新增向下相容欄位 `#[serde(default = "always_true")] pub gamut_warning: bool`（舊版 `settings.json` 升級後自動預設啟用），並新增 `set_gamut_warning` Tauri 指令，使右上角 `⚠` 切換狀態可寫入 `settings.json` 永久保存。

---

## 測試與驗證

- 前端單元測試（`npm test`：[`tests/palette-layout.test.mjs`](tests/palette-layout.test.mjs)、[`tests/wheel-axis.test.mjs`](tests/wheel-axis.test.mjs)）：**14 / 14 通過**
- Rust 單元測試（`cargo test --manifest-path src-tauri/Cargo.toml`）：**13 / 13 通過**
- Windows 實機 `.exe` 介面與跨縮放倍率驗證通過

---

## 授權與來源聲明 (License & Attribution)

本修改版本依據 [GNU General Public License v3.0 or later](LICENSE) 釋出（修改日期：2026-12-30），上游專案與原始著作權聲明請見 [`NOTICE`](NOTICE)。
