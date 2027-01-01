# ADR-0002：單鍵快捷鍵、防卡鍵與無遮罩外部收起、WebGL 色盤、頂部色塊及 CSP HLS 即時同步整合

- **狀態 (Status)**：Accepted
- **日期 (Date)**：2027-01-01
- **前置依賴 (Depends on)**：[ADR-0001](./0001-palette-dpi-sizing-and-oklch-gamut-masking.md)
- **影響元件 (Components)**：
  - `src-tauri/src/diag.rs`、`src-tauri/src/settings.rs`、`src-tauri/src/input_hook.rs`
  - `src-tauri/src/color.rs`、`src-tauri/src/csp/connection.rs`、`src-tauri/src/commands.rs`、`src-tauri/src/lib.rs`
  - `src/wheel-gl.js`、`src/wheel.js`、`src/slider.js`、`src/index.html`、`src/styles.css`、`src/main.js`
  - `src/settings.html`、`src/settings.css`、`src/settings.js`、`PROTOCOL.md`

---

## 1. 背景與目標 (Context & Goals)

在 [ADR-0001](./0001-palette-dpi-sizing-and-oklch-gamut-masking.md) 確立跨 DPI / WebView2 `1.10x` 閉迴路尺寸補償與 OKLCH 預設色域遮罩持久化後，為進一步提升繪圖板日常作畫流暢度與 CSP 色環相容性，本決策整合五項核心強化，同時嚴格保護 ADR-0001 的視窗幾何與色域遮罩不變量。

---

## 2. 架構決策 (Decisions)

### 決策 A：支援無修飾鍵單鍵觸發與獨立 `hotkey_enabled` 開關
1. `src-tauri/src/settings.rs` 新增 `#[serde(default)] pub hotkey_enabled: bool` 與 `active_hotkey()`；讀取舊版不含 `hotkey_enabled` 的 `settings.json` 時，若 `global_hotkey` 非空則自動推導為 `true`。
2. `src-tauri/src/input_hook.rs` 移除「必須包含修飾鍵」限制，並透過 Win32 `VkKeyScanW`（附美式鍵盤映射兜底）支援標點符號鍵（如 `` ` ``）。
3. `src/settings.html` / `src/settings.js` 重構為「修飾鍵下拉選單（含 `無 / None`）＋點擊錄製按鍵框」，停用快捷鍵時保留已儲存按鍵。

### 決策 B：不搶焦點防卡鍵、`Esc` 攔截關閉與「無 Click Shield」視窗外按下自動收起
1. **消除每按兩次漏一次卡鍵**：喚出調色盤時移除 `win.setFocus()`（避免按住快捷鍵期間呼叫 `SetForegroundWindow` 導致 Windows 漏送 `WM_KEYUP`），改由 Rust `mark_palette_shown` 以 `SetWindowPos(..., HWND_TOPMOST, ..., SWP_NOACTIVATE)` 置頂；鍵盤 Hook 加入 `1100ms` 重複視窗超時自動解鎖與 `rearm_shortcut()`。
2. **`Esc` 關閉與無遮罩外部按下收起**：
   - **不引入**全螢幕透明 Click Shield 視窗，保留繪圖筆點擊畫布外側時第一筆直接落筆作畫的手感。
   - 當 `PALETTE_VISIBLE == true` 時，`WH_KEYBOARD_LL` 攔截 `VK_ESCAPE` 關閉調色盤並吞掉該次 `Esc`；`WH_MOUSE_LL` 在滑鼠／繪圖筆**按下瞬間**比對 `GetWindowRect(palette_hwnd)`，僅在按下起點位於調色盤視窗外時背景呼叫 `hide_palette("outside-press")`（在視窗內按住並往外拖曳極限彩度時不會誤關），搭配 `WindowEvent::Focused(false)` 作為切換視窗兜底。
3. **非吸色路徑 `0ms` 即時開啟與選用診斷日誌**：`180ms` 取色延遲僅套用於 `ALT + 左鍵` 吸色路徑；新增 `src-tauri/src/diag.rs` 支援 `LUMA_DEBUG_LOG=<file>` 零開銷選用追蹤。

### 決策 C：WebGL GPU 色盤渲染（保留 CPU 兜底與預設色域遮罩）＋頂部列色塊
1. 新增 `src/wheel-gl.js` 以 WebGL Fragment Shader 依 `backingScale()`（`devicePixelRatio`）在 GPU 繪製四種色盤，並同步升級 `src/slider.js` 高解析度背板與 `requestAnimationFrame` 每幀合併重繪；當環境無 WebGL（如無頭測試或受限環境）時自動退回 `CpuSurface`。
2. **保留 ADR-0001 色域遮罩預設值**：`OklchWheel`、`LabWheel` 與 WebGL `renderImage` 的 `gamutWarning` 預設皆維持 `true`。
3. 移除色輪中心當前顏色圓點，改為 `.topbar` 左側 `#swatch` 色塊，並將選色環細化為 `1px` 白環加微暗外暈；視窗尺寸維持 ADR-0001 的 `340 × 324` 基準與 WebView2 CSS viewport 閉迴路補償。

### 決策 D：CSP Companion 協定 HLS 色環解析與開啟期間 `250ms` 即時同步
1. `src-tauri/src/color.rs` 新增 `hls_to_rgb`；`src-tauri/src/csp/connection.rs` 按主/副色槽與色彩模型（`HSV` / `HLS` / `RGB`）合併 CSP 差異式回包，解決 CSP 處於三角形 HLS 色環時讀出黑色的問題。
2. `src-tauri/src/lib.rs` 新增 `250ms` 背景輪詢（僅在 `palette_visible()` 為 `true` 且距離上次 `set_color_hex` 超過 `700ms` 時執行 `poll_color()`，並忽略 `±2` 量化誤差），使調色盤開啟期間即時跟隨 CSP 端顏色與主/副色切換。
