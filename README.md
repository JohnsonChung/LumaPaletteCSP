# Luma Palette CSP — 本版本修復與功能強化說明 (v0.1.3 Custom Build)

本分支整合了 Windows 多螢幕 / 自訂縮放環境下之介面裁切修復、OKLCH 感知色盤預設色域遮罩，以及針對繪圖板日常使用的五大功能強化。完整架構決策紀錄請見：

- [`docs/adr/0001-palette-dpi-sizing-and-oklch-gamut-masking.md`](docs/adr/0001-palette-dpi-sizing-and-oklch-gamut-masking.md)
- [`docs/adr/0002-palette-enhancements-integration.md`](docs/adr/0002-palette-enhancements-integration.md)

---

## 本版本修復與新增功能

### 1. 彈出式選色器跨 DPI 與輔助縮放防裁切（ADR-0001）
- 固定 `.topbar`（`min-height: 32px`）與 `#gamut-btn`（`height: 24px`）盒模型高度，將安全基準尺寸上調至 `340 × 324`。
- 啟動時重設並鎖定調色盤 WebView2 縮放倍率為 `1.0`（`win.set_zoom(1.0)` + `zoomHotkeysEnabled: false` + `touch-action: none`）。
- 喚出時先 `setPosition` 移至目標螢幕，再結合 Win32 `scaleFactor` 與 WebView2 實測倍率（含 Windows 11「協助工具 → 文字大小 110%」等情境）套用 `PhysicalSize`，並在顯示後執行即時 CSS 可視區（`window.innerWidth` / `window.innerHeight`）閉迴路補償。

### 2. OKLCH (perceptual) / Lab 預設 sRGB 色域遮罩與持久化（ADR-0001）
- `OklchWheel` 與 `LabWheel` 預設開啟 sRGB 色域遮罩（`gamutWarning = true`），自動以深灰遮蔽超出 sRGB 色域的不合理區域。
- 於 `Settings` 新增向下相容欄位 `gamut_warning: bool`（預設 `true`），右上角 `⚠` 切換狀態會寫入 `settings.json` 永久記憶。

### 3. 支援「無修飾鍵」單鍵快捷鍵與獨立啟用開關（ADR-0002）
- 允許設定單一按鍵（例如單按 `` ` `` 鍵）直接喚出調色盤，標點符號鍵透過 Win32 `VkKeyScanW` 依當前鍵盤配置解析。
- 設定視窗改為「修飾鍵下拉選單（含 `無 / None`）＋點擊錄製按鍵框」，並新增獨立 `hotkey_enabled` 開關（暫時停用快捷鍵時保留已錄製按鍵）。

### 4. 修正快捷鍵漏鍵卡死、`Esc` 關閉、無遮罩外部點擊收起與選用診斷日誌（ADR-0002）
- 喚出時改以 `SWP_NOACTIVATE` 置頂、不強制呼叫 `setFocus()` 搶焦點，搭配 `1100ms` 防卡鍵機制，徹底解決按住快捷鍵時漏失 `WM_KEYUP` 導致「每按兩次漏一次」的問題；非 `ALT` 吸色喚出路徑改為 `0ms` 即時彈出。
- 調色盤開啟時支援按 `Esc` 立即關閉（攔截該次 `Esc` 不影響 CSP）。
- 不使用全螢幕遮罩視窗（保留點擊畫布外第一筆直接落筆作畫的手感），由低階滑鼠 Hook 偵測按下起點位於調色盤視窗外時自動收起調色盤（在色輪內按住往邊界外拖曳極限彩度不會誤關）。
- 支援設定環境變數 `LUMA_DEBUG_LOG=<檔案路徑>` 輸出毫秒級事件診斷日誌。

### 5. WebGL GPU 色盤渲染、頂部列色塊（Top-bar Swatch）與細化選色環（ADR-0002）
- 新增 [`src/wheel-gl.js`](src/wheel-gl.js)，四種色盤（OKLCH / HSV / HSL / Lab）皆由 WebGL Fragment Shader 以裝置實體像素解析度（DPR）於 GPU 即時繪製（拉動明度滑桿延遲 `< 1ms`，無 WebGL 環境自動退回 CPU 渲染器），滑桿亦同步支援高解析度背板。
- 移除色輪正中央的目前顏色圓點，改為頂部列左側 `#swatch` 色塊，不再遮擋中心低彩度區域；選色標記改為 `1px` 細白環搭配微暗外暈。

### 6. CSP Companion 協定 HLS 色環相容與開啟期間 `250ms` 即時同步（ADR-0002）
- 支援解析 CSP 在三角形 `HLS` 色環模式下回傳的 `HLSColorMain/Sub*` 欄位與差異式封包合併，修正 HLS 模式下讀出黑色的問題。
- 調色盤顯示期間每 `250ms` 增量輪詢 CSP 顏色（自身寫入後退避 `700ms` 並過濾 `±2` 量化誤差），在 CSP 端改色或切換主/副色時即時同步更新。

---

## 測試與驗證

- 前端單元測試（`npm test`）：**14 / 14 通過**
- Rust 單元測試（`cargo test --manifest-path src-tauri/Cargo.toml`）：**18 / 18 通過**

---

## 授權與來源聲明 (License & Attribution)

本修改版本依據 [GNU General Public License v3.0 or later](LICENSE) 釋出（修改日期：2027-01-01），上游專案與原始著作權聲明請見 [`NOTICE`](NOTICE)。
