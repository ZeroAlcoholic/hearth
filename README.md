# Hearth — 擬真三主題互動動態桌布

**線上展示：<https://zeroalcoholic.github.io/hearth/>**

WebGL2 + Canvas 2D + Web Audio 打造的全螢幕互動桌布（阿爾卑斯壁爐 / 羅浮敦極光 / 星夜海岸浪湧營火），零外部依賴、零外部素材（音效與材質全為程序合成），專為大螢幕單點觸控與零疲勞長時間背景播放優化。

## 操作

- 桌面：滑鼠移至底部邊緣浮出控制列；可直接點擊／拖曳左側柴堆投柴、點擊／拖曳火焰撥火
- 觸控大螢幕（單點觸控友善）：輕點或上滑底部微光提示條展開控制列；所有燃料支援單點投擲或拖曳拋投；鼓風單點即噴發 0.78s 氧氣射流、長按持續鼓風；燒烤時單點翻面、輕點熟度環或享用鈕即可開吃
- 控制列：投擲燃料（橡木柴／松果／舊信紙／海鹽銅粉／極光雪球）、棉花糖／牛排燒烤、風箱（`Space`）、單鍵三主題循環（壁爐 → 極光 → 星夜海岸）、靜音、全螢幕

## 結構

```
index.html                 頁面骨架 + CSS + 控制列
standalone.html            單檔版（由 build.ps1 產生，可直接雙擊開啟）
src/main.js                進入點：FPS 調速、主迴圈、UI 綁定
src/shaders/*.glsl.js      GLSL ES 3.00 著色器字串（common / backdrop / aurora / scene / post）
src/gl/noiseTexture.js     無縫噪聲紋理、黑體輻射 LUT
src/gl/pbrMaterials.js     程序化 PBR 材質
src/gl/renderer.js         WebGL2Renderer（多 pass + bloom + 合成）
src/game/state.js          GameState、火力常數、THROW_ITEMS、clamp
src/game/particles.js      ParticleSystem
src/game/interactions.js   InteractionController（拖曳投擲、撥火、風箱、燒烤）
src/game/overlay2d.js      Overlay2D（2D 疊加層繪製）
src/audio/soundscape.js    SoundscapeEngine（程序化柴火音景）
build.ps1                  打包成單一 HTML
```

## 本機開發（ES modules）

瀏覽器不允許 `file://` 載入 ES module，需透過本機伺服器開啟：

```
npx serve .            # 或
python -m http.server
```

## 打包成單檔

```
powershell -ExecutionPolicy Bypass -File build.ps1
```

輸出 `standalone.html`（可用 `-OutFile` 指定其他路徑）。

打包器的約定：僅支援 `import { a, b } from './x.js';` 與 `export const|let|class|function NAME` 兩種寫法；新增模組時須依相依順序加入 `build.ps1` 的 `$modules` 清單。

## 無人值守自癒

- **聲音**：每 0.5 秒檢查音訊（狀態、時鐘、實際輸出音量），靜音時也檢查。壞了就在頁面內重建，不重新載入。規則在 `src/audio/audioSupervisor.js`。
- **畫面**：畫面無法繼續時顯示原因與倒數，然後自動重新載入；重載後保留場景、靜音、全螢幕意願。顯示晶片重置過的裝置下次從較輕的畫質開始。規則在 `src/app/recoveryPolicy.js`。
- **全螢幕**：觸控螢幕上，只有按全螢幕鈕才算主動離開；其他情況掉出全螢幕，下一次觸碰自動還原（瀏覽器規定進全螢幕必須有觸碰）。
- **離線備份**：`sw.js` 保留一份頁面檔案，斷網時重新載入仍能開啟。https 自動啟用；localhost 需加 `?sw=1`。
- **事件紀錄**：隨時記錄全螢幕、音訊、顯示晶片、錯誤等事件，存在瀏覽器內。網址加 `?debug=1` 可在左上角看到最近的紀錄。

網址選項：`?debug=1` 診斷面板、`?quality=0..4` 指定畫質、`?lowend=1|0` 指定精簡模式、`?noreload=1` 故障時不自動重載。

## 測試

```
npm test              # 單元測試（規則模組）
npm run test:browser  # 瀏覽器實測，需要本機有 Chrome 或 Edge，約 4 分鐘
```

兩者都不需要安裝任何套件。改動 `src/` 後要重跑 `build.ps1`，否則單檔版測試會轉紅。
