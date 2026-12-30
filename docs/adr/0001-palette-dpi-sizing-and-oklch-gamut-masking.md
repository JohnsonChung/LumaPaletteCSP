# ADR-0001：彈出式選色器跨 DPI 視窗裁切修正與 OKLCH 預設色域遮罩持久化

- **狀態 (Status)**：Accepted
- **日期 (Date)**：2026-12-30
- **影響元件 (Components)**：
  - `src-tauri/src/settings.rs`、`src-tauri/src/commands.rs`、`src-tauri/src/lib.rs`
  - `src-tauri/tauri.conf.json`
  - `src/styles.css`、`src/palette-layout.js`、`src/main.js`、`src/wheel.js`
  - `tests/palette-layout.test.mjs`、`tests/wheel-axis.test.mjs`

---

## 1. 背景與問題現象 (Context & Problem Statement)

在實際 Windows 使用環境（特別是 125% / 150% 系統縮放或多螢幕不同 DPI 配置）下，目前版本（`v0.1.3`）存在兩個直接影響核心選色體驗的問題：

1. **彈出式選色器（`main` 視窗 / `src/index.html`）下方被視窗邊界裁切遮蔽**
   - 喚出選色器時，視窗本身高度不足，導致色輪（`#wheel`）與右側明度滑桿（`#slider`）底部被裁切，無法完整顯示與操作最底端的低明度／藍色區段。
2. **OKLCH (perceptual) 色盤未預設遮蔽超出 sRGB 色域的不合理顏色**
   - 使用者切換或預設進入 `OKLCH (perceptual)` 時，畫面完整顯示了填滿整圈的圓形色輪（超出 sRGB 色域的像素被 `gamutClamp` 硬壓回邊界色並往外塗滿整圈），而非如 `README.md` 中 `OKLCHdemo.png` 所示將超出 sRGB 色域的區域以深灰色遮罩遮蔽；且右上角 `⚠` 色域遮罩按鈕的切換狀態不會被保存。

---

## 2. 根因分析 (Root Cause Analysis)

### 2.1 視窗底部裁切的四層成因

1. **靜態最小高度低於實際 DOM 內容高度（`310px` < `314~320px`）**
   - `src/wheel.js` 與 `src/slider.js` 中畫布高度皆為 `WHEEL_RADIUS * 2 = 280px`。
   - `src/styles.css` 中 `.container` 帶有 `padding: 0 4px 4px`（底部 `+4px`，合計 `284px`）。
   - `.topbar` 帶有 `padding: 4px 6px 2px`（垂直 `+6px`），內部 `#gamut-btn`（`&#9888;` `⚠` 符號）與 `#info`（含繁體中文 `[主色]` / `[副色]` 字元）在 Windows 字體回退（Segoe UI Symbol / Microsoft JhengHei）下的行盒高度加按鈕邊框與內距約為 `24~28px`，使 `.topbar` 實際高度達 `30~34px`。
   - 因此內容實際所需邏輯高度為 **`314~318px`**，但 `v0.1.3`（commit `39950a8`）將 `src-tauri/tauri.conf.json` 的 `main` 高度與 `src/palette-layout.js` 的 `MIN_PALETTE_H` 下調為 **`310`**，天生短少 `4~8px` 以上。

2. **跨螢幕不同 DPI 下的 `setSize` → `setPosition` 順序倒置**
   - `src/main.js` 的 `showPaletteAt()` 先呼叫 `resizePaletteForMonitor(win, monitor)` 執行 `win.setSize(new LogicalSize(w, h))`，**之後**才呼叫 `win.setPosition(new PhysicalPosition(wx, wy))`。
   - 在 Tauri 2 / Win32 (`tao`) 中，`setSize(LogicalSize)` 會以視窗「**搬移前所在螢幕**」的 `scaleFactor` 換算實體像素。當視窗原本位於 100% DPI 螢幕、而游標在 125% 或 150% DPI 螢幕喚出時，視窗搬移後 WebView2 內容依目標螢幕放大為 1.25x / 1.5x，但不可縮放視窗（`resizable: false`）的實體大小仍停留在舊螢幕比例或發生整數捨入誤差，導致底部被嚴重裁切。

3. **隱藏視窗（`visible: false`）下的排版量測與 `requestAnimationFrame` 風險**
   - `main` 視窗預設為 `visible: false`，失焦即 `hide()`。`resizePaletteForMonitor()` 在 `win.show()` **之前**執行量測並 `await nextFrame()`（`requestAnimationFrame`）。
   - WebView2 在視窗隱藏時可能對 `requestAnimationFrame` 節流，且當 `#info` 從啟動時的純英文狀態切換為 `[主色] #...` 時，若量測發生在字體排版穩定前或 `getBoundingClientRect()` 回傳未更新值，高度就會退回過小的 `MIN_PALETTE_H`。

4. **移除 `innerSize()` 實際工作區校驗**
   - `v0.1.3` 移除了 `win.innerSize()` 的實體像素比對邏輯；一旦 Win32 視窗實際 client area 因 DPI 捨入或邊框樣式小於預期實體高度，前端無從補償。

### 2.2 OKLCH 色域遮罩未生效與未持久化的成因

1. **預設值與設計展示（`OKLCHdemo.png`）不一致**
   - `src/main.js` 中 `let gamutWarning = false;`（以及 `src/wheel.js` 的 `OklchWheel` / `LabWheel` 建構子 `this.gamutWarning = false`）預設關閉色域遮罩。
   - 在關閉狀態下，`renderOklchImage(L, false)` 會對所有超出 sRGB 的 `(L, C, H)` 呼叫 `gamutClamp(L, chroma, hue)` 並繪製到 `WHEEL_RADIUS` 外圈，使感知色盤看起來像填滿整圈的傳統色輪，無法辨識當前明度 `L` 下真正合法的 sRGB 色域範圍。

2. **狀態所有權違反專案架構且未寫入 `settings.json`**
   - 依據 `AGENTS.md`，持久化狀態應由 Rust 端 `AppState.settings`（`src-tauri/src/settings.rs`）統一管理，前端僅作為無狀態渲染器。
   - 目前 `Settings` 結構體缺少 `gamut_warning` 欄位，導致右上角 `⚠` 按鈕僅修改前端暫態變數，程式重啟後即遺失設定。

---

## 3. 修正依賴關係 (Fix Dependency Graph)

這兩項問題共享「設定載入 → 頂部列渲染（含 `⚠` 按鈕狀態與多語系文字）→ 邏輯尺寸計算 → 目標螢幕定位與實體尺寸校驗 → 顯示視窗」的單一喚出路徑，因此存在明確的前置依賴順序：

```mermaid
flowchart TD
    D1["1. Rust 設定結構與 IPC 契約<br/>Settings.gamut_warning (預設 true) + set_gamut_warning"]
    D2["2. 前端色域遮罩預設值與雙向同步<br/>OklchWheel / LabWheel 預設啟用遮罩並綁定 Settings"]
    D3["3. Topbar 穩定盒模型與安全最小高度<br/>.topbar 定高防跳動 + MIN_PALETTE_H / tauri.conf.json 上調"]
    D4["4. 跨 DPI 定位與尺寸順序重構<br/>先 setPosition 到目標螢幕 -> PhysicalSize 設定 -> innerSize 補償 -> show"]
    D5["5. 自動化測試與跨 DPI 驗證<br/>Serde 相容測試 + 版面量測測試 + 色域遮罩測試"]

    D1 --> D2
    D2 --> D3
    D3 --> D4
    D4 --> D5
```

### 為什麼必須依此順序實作？

1. **D1 → D2（狀態契約優先）**：`bootstrap()` 與 `show-palette` 初次渲染色盤時，必須從 `get_settings` 取得一致的 `gamut_warning` 初始值（預設 `true`），避免視窗初次顯示時在「完整色輪」與「色域遮罩色輪」之間閃爍切換。
2. **D2 → D3（DOM 高度穩定優先於視窗縮放）**：`#gamut-btn.active` 樣式與中英文狀態文字（`[主色]` vs `[main]`）皆位於 `.topbar` 內；必須先固定 `.topbar` 的盒模型高度與 `MIN_PALETTE_H` 基準，才能保證任何語言與按鈕狀態下邏輯高度恆定。
3. **D3 → D4（確定性邏輯尺寸優先於跨螢幕 DPI 換算）**：唯有邏輯尺寸不再依賴隱藏視窗下的非同步 `requestAnimationFrame` 或字體動態撐高，`showPaletteAt()` 才能在 `win.show()` 之前精準算出目標螢幕的 `PhysicalSize`，同時嚴格保留 `AGENTS.md` 要求的 **single-phase sample-then-show**（游標標記不跳動、視窗不在顯示後二次抽動）。

---

## 4. 架構決策 (Decisions)

### 決策 A：將 sRGB 色域遮罩預設改為開啟（`true`），並納入 Rust `Settings` 持久化

1. **Rust 設定層（`src-tauri/src/settings.rs`）**：
   - 於 `Settings` 新增欄位：
     ```rust
     /// Whether out-of-sRGB regions are masked on perceptual wheels (OKLCH / Lab).
     #[serde(default = "always_true")]
     pub gamut_warning: bool,
     ```
   - `Settings::default()` 中設為 `gamut_warning: true`。利用既有的 `always_true` serde default helper，舊版沒有此欄位的 `settings.json` 升級後會自動預設啟用色域遮罩，且不破壞任何既有設定與 `session.json`。
2. **Tauri 指令與事件（`src-tauri/src/commands.rs`、`src-tauri/src/lib.rs`）**：
   - 新增 `#[tauri::command] pub fn set_gamut_warning(app: AppHandle, state: State<'_, AppState>, enabled: bool)`，更新 `settings.json` 並發送 `gamut-warning-changed` 與 `settings-changed` 事件。
3. **前端色盤與按鈕行為（`src/main.js`、`src/wheel.js`）**：
   - `gamutWarning` 與 `OklchWheel`、`LabWheel` 的預設值改為 `true`，使 `OKLCH (perceptual)` 與 `Photoshop Lab` 開箱即呈現如 `OKLCHdemo.png` / `LABdemo.png` 的合法 sRGB 色域遮罩。
   - 右上角 `#gamut-btn`（`⚠`）點擊時呼叫 `invoke("set_gamut_warning", { enabled })`，即時切換遮罩並持久化保存。
   - `HSV` 與 `HSL` 本身完全位於 sRGB 內，維持 `#gamut-btn` 停用（disabled）且不套用遮罩，但不會覆寫使用者在 `OKLCH` / `Lab` 儲存的 `gamut_warning` 偏好。
   - 在遮罩開啟時，使用者若於色盤內拖曳超出 sRGB 邊界，維持透過 `gamutClamp` 平滑夾限至該色相與明度下的最大合法 sRGB 彩度，避免拖曳中斷。

### 決策 B：固定 `.topbar` 垂直盒模型並上調視窗基準高度

1. **CSS 穩定化（`src/styles.css`）**：
   - 為 `.topbar` 設定明確的 `min-height: 32px` 與固定 `line-height`，並規範 `#gamut-btn` 的 `height` / `line-height` 與 `display: inline-flex; align-items: center; justify-content: center`，消除 `⚠` 符號字體與 CJK 字體回退造成的行高差異。
2. **基準尺寸同步（`src/palette-layout.js`、`src-tauri/tauri.conf.json`）**：
   - `.topbar`（`32px`）+ `.container`（`280px` 畫布 + `4px` 下內距 = `284px`）+ 安全緩衝 = **`320px`**（或 `324px`）。
   - 將 `MIN_PALETTE_H` 與 `src-tauri/tauri.conf.json` 中 `main` 視窗的初始 `height` 由 `310` 同步上調至 **`324`**（`width` 維持 `340`），確保即使在任何未完成動態縮放的邊界情境下也絕不裁切底部。

### 決策 C：以「先移至目標螢幕、再套用實體尺寸並校驗 `innerSize`」重構視窗喚出流程

重構 `src/main.js` 的 `showPaletteAt()` 與 `resizePaletteForMonitor()`，遵循以下順序：

1. **移除隱藏狀態下的 `requestAnimationFrame` 等待**：不再於 `visible: false` 時 `await nextFrame()`，避免 Chromium / WebView2 對隱藏視窗節流。
2. **以目標螢幕 `scaleFactor` 計算實體尺寸與落點座標**：
   - 由 `measurePaletteLogicalSize(topbar, container)` 取得邏輯寬高 `(lw, lh)`。
   - 以 `monitorForPoint(x, y)` 取得目標螢幕的 `scaleFactor`（回退至 `await win.scaleFactor()` 或 `window.devicePixelRatio || 1`），算出預期實體像素 `pw = Math.ceil(lw * scaleFactor)`、`ph = Math.ceil(lh * scaleFactor)`。
   - 依 `paletteOffset` 與 `monitorBounds(monitor)` 完成螢幕邊界翻轉與夾限，得出 `(wx, wy)`。
3. **先定位、後設尺寸（Position before Size）**：
   - 先執行 `await win.setPosition(new PhysicalPosition(wx, wy))`，讓視窗進入目標螢幕的 Win32 DPI 上下文。
   - 再以 `PhysicalSize(pw, ph)` 呼叫 `await win.setSize(...)` 設定視窗大小。
4. **`innerSize()` 實測補償後才顯示（Verify before Show）**：
   - 讀取 `const actual = await win.innerSize()`；若 `actual.width < pw` 或 `actual.height < ph`（例如外框或 fractional DPI 捨入短少 `1~2px`），將差額 `(pw - actual.width, ph - actual.height)` 補回 `PhysicalSize` 並重新夾限位置。
   - 最後才呼叫 `await win.show()` 與 `await win.setFocus()`，完整保留 `AGENTS.md` 規範的單階段無閃爍喚出體驗。

---

## 5. 必須遵守的既有架構不變量 (Invariants Preserved)

本次修正嚴格不動到以下載重設計（參考 `AGENTS.md`）：

- **Companion Mode 通訊協定與加密金鑰**（`src-tauri/src/csp/`）完全不變。
- **`MAX_CHROMA = 0.20` 與 `WHEEL_RADIUS = 140`** 的配對比例完全不變。
- **`sample_and_show` 的 `180ms` 取色延遲**與 **single-phase sample-then-show** 順序完全保留。
- **舊版 `settings.json` / `session.json` 相容性**：透過 `#[serde(default = "always_true")]` 無縫升級。

---

## 6. 後續實作與驗證清單 (Implementation & Verification Plan)

待本 ADR 確認後，依序執行以下實作與測試：

1. **Rust 單元測試（`cargo test --manifest-path src-tauri/Cargo.toml`）**：
   - 驗證舊版不含 `gamut_warning` 的 JSON 反序列化後 `gamut_warning == true`。
   - 驗證顯式設定 `"gamut_warning": false` 後可正確讀寫保留。
2. **前端自動化測試（`npm test`）**：
   - 更新 `tests/palette-layout.test.mjs`，驗證新的安全基準高度 `MIN_PALETTE_H = 324` 與內容成長量測。
   - 於 `tests/` 新增測試，驗證 `OklchWheel` / `LabWheel` 預設啟用 `gamutWarning`（超出 sRGB 的像素渲染為遮罩灰而非夾限邊界色），以及切換 `setGamutWarning(false)` 後恢復完整填滿行為。
3. **Windows 實機 DPI 矩陣驗收**：
   - 單螢幕 `100%`、`125%`、`150%` 縮放下喚出選色器，確認 `#wheel` 圓底邊緣與 `#slider` 最底端 `L=0%` 完整可見且有 `4px` 底部留白。
   - 雙螢幕不同縮放（例如主螢幕 `150%` + 副螢幕 `100%`，以及反向）跨螢幕 `ALT + 左鍵` 喚出選色器，確認底部與右側均無裁切。
   - 切換 `OKLCH (perceptual)`、點擊 `⚠` 切換遮罩並重啟程式，確認遮罩狀態與 `OKLCHdemo.png` 一致且可持久化記憶。
