# 🧱 HOLE IN THE WALL — 鑽牆體感音遊派對

專為 **iPhone 11+（iOS Safari）** 與桌面瀏覽器最佳化的跨平台 **AI 去背體感＋音遊派對網頁遊戲**！  
結合日本經典綜藝《腦壁（Brain Wall）》粉紅立體人牆、**MediaPipe Selfie Segmentation** 即時去背、**Web Audio 動態節拍＋日綜主持人與觀眾語音系統**，手機直接立起來或 AirPlay 投放到客廳電視就能開玩！

👉 **立即遊玩（GitHub Pages）：[https://ysoul999-crypto.github.io/holeinthewall/](https://ysoul999-crypto.github.io/holeinthewall/)**

![Hole in the Wall Arcade Edition](public/logo-splash.jpg)

---

## 🎮 玩法說明

1. **站位校準**：開啟前鏡頭後，退後讓全身（頭到腳）進入引導框，**雙手觸碰上方發光「開始鍵」約 1.6 秒**，聽到起步倒數即可開局！（無鏡頭也可點擊「🤖 無鏡頭模擬試玩」）
2. **踩點閃牆**：粉紅立體人牆會隨音樂節拍沿著黃色跑道逼近，在牆面抵達前方時擺出對應姿勢，讓身體穿過透明洞口！
3. **音遊判定與 Combo**：
   - `PERFECT!!`（>= 96% 吻合度）：高分＋金黃衝擊波＋星芒粒子爆發，連續 2 次以上觸發 DDR 風格連擊大字與升調音效。
   - `GREAT` / `GOOD`：安全過關並維持連擊。
   - `MISS`（< 82%）：定格 1.2 秒、紅色碰撞標示、碎牆與落水水花特效，並觸發主持人吐槽！

---

## 🕹️ 遊戲模式

### 🧍 單人模式（SOLO）
- **單人・挑戰賽**：100 HP 血量制，從 Stage 1 無盡推進至 Stage 16，紀錄最長存活關卡與題數。
- **單人・積分賽**：自由選擇已解鎖關卡（Stage 1～16，每關 10 題不重複），衝刺 S 級與 Combo 倍率高分榜。

### 👯 雙人派對（DUO，共用同一顆前鏡頭）
- **雙人・挑戰賽**：共同 100 HP，使用雙人合作姿勢題庫，考驗兩人默契。
- **雙人・對戰賽**：P1／P2 各自獨立 100 HP，累積 `PERFECT` 觸發 **七龍珠集氣光環**，滿氣自動對對手發動干擾技（牆速暴衝、洞口鏡像、縮短預覽、提高門檻）！
- **雙人・積分賽**：挑戰 Stage 1～16 團隊總分與合體 Combo。

---

## 🛠️ 本機開發與部署

```bash
npm install
npm run dev
```

推送至 `main` 分支後，GitHub Actions（`.github/workflows/deploy.yml`）會自動建置並部署至 GitHub Pages。
