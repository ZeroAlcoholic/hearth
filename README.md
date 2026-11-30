# Hearth — 擬真雙主題互動動態桌布

**線上展示：<https://zeroalcoholic.github.io/hearth/>**

WebGL2 + Canvas 2D + Web Audio 打造的全螢幕互動桌布（營火 / 極光雙主題），無任何外部依賴、無外部素材（音效全為程序合成）。

## 操作

- 桌面：滑鼠移至底部邊緣浮出控制列；可直接點擊／拖曳左側柴堆投柴、點擊／拖曳火焰撥火
- 觸控大螢幕：輕點或上滑底部微光提示條展開控制列；所有燃料支援單點投擲或拖曳拋投；燒烤時單指拖曳移動、輕點畫面／第二指輕點／右側翻面鈕即可 90° 翻面、快速左右搖晃熄滅棉花糖起火
- 控制列：投擲燃料（橡木柴／松果／舊信紙／海鹽銅粉／雪球）、棉花糖／牛排燒烤、風箱（`Space`）、切換壁爐／極光、靜音、全螢幕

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
