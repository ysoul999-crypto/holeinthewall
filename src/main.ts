import './style.css';
import {
  FullGameMode,
  GameSessionResult,
  GameSettings,
  PlayerMode,
  SubMode,
} from './types/game';
import { STAGE_CONFIGS, getStageConfig } from './levels';
import { beatEngine } from './audio/beatEngine';
import { visionSegmenter } from './vision/segmenter';
import { GameSession, HudSnapshot, getComboMultiplier } from './game/gameSession';
import { getUnlockedStage, loadSettings, saveSettings } from './storage/settings';
import {
  clearLeaderboard,
  exportLeaderboardJson,
  getTotalDominanceBoard,
  importLeaderboardJson,
  loadLeaderboard,
  recordSessionToLeaderboard,
} from './storage/leaderboard';

const app = document.getElementById('app')!;

let settings: GameSettings = loadSettings();
let playerMode: PlayerMode = 'solo';
let subMode: SubMode = 'challenge';
let selectedStage = 1;
let activeSession: GameSession | null = null;
let rafId: number | null = null;
let lastResult: GameSessionResult | null = null;
let cameraInitStarted = false;
let clearConfirmStep = 0;

// Leaderboard UI state
let lbTab: FullGameMode = 'solo-challenge';
let lbSubView: 'stage' | 'combo' | 'accuracy' | 'dominance' = 'stage';
let lbStageFilter = 1;

function getFullMode(): FullGameMode {
  if (playerMode === 'solo') {
    return subMode === 'score' ? 'solo-score' : 'solo-challenge';
  }
  if (subMode === 'versus') return 'duo-versus';
  if (subMode === 'score') return 'duo-score';
  return 'duo-challenge';
}

function buildShell(): void {
  app.innerHTML = `
    <div class="stage-frame">
      <video id="cam-video" class="hidden" playsinline muted autoplay></video>

      <!-- Top-Right Global Controls -->
      <div class="top-right-controls">
        <button id="btn-fullscreen" class="icon-btn" title="全螢幕切換">⛶</button>
        <button id="btn-bgm-mute" class="icon-btn" title="BGM 靜音切換">🎵</button>
        <button id="btn-sfx-mute" class="icon-btn" title="SFX 靜音切換">🔊</button>
        <button id="btn-open-lb" class="icon-btn">🏆 排行榜</button>
        <button id="btn-open-settings" class="icon-btn">⚙️</button>
      </div>

      <!-- HOME SCREEN -->
      <div id="home-screen" class="screen home-screen">
        <div>
          <div class="hero-header">
            <div>
              <h1 class="brand-title">HOLE IN THE WALL — 音遊派對完整版</h1>
              <p class="brand-sub">iOS Safari 最佳化・MediaPipe 去背體感・Web Audio 動態節拍同步</p>
            </div>
            <span id="vision-badge" class="pill-badge">📷 待命中</span>
          </div>

          <!-- Step 1: Solo or Duo -->
          <div class="mode-tabs">
            <button id="tab-solo" class="player-card active">
              <h2>🧍 單人模式 (SOLO)</h2>
              <p>挑戰極限關卡或衝刺 20 題音遊 Combo 高分榜</p>
            </button>
            <button id="tab-duo" class="player-card">
              <h2>👯 雙人派對 (DUO)</h2>
              <p>共用前鏡頭左右分區：合作闖關、對戰干擾、團隊積分</p>
            </button>
          </div>

          <!-- Step 2: Sub-mode -->
          <div id="submode-grid" class="submode-grid"></div>

          <!-- Step 3: Stage selector (for Score / Versus) -->
          <div id="stage-selector-wrap">
            <div style="font-size:12px;color:var(--text-muted);margin-top:8px;">
              選擇關卡 (Stage 1～8，達 B 級自動解鎖下一關)：
            </div>
            <div id="stage-grid" class="stage-grid"></div>
          </div>
        </div>

        <div class="home-footer">
          <div style="font-size:12px;color:var(--text-muted);">
            💡 iPhone 可點分享「加入主畫面」全螢幕遊玩，或 AirPlay 投放電視！
          </div>
          <div style="display:flex;gap:10px;align-items:center;">
            <button id="btn-demo-start" class="btn-secondary">🤖 無鏡頭模擬試玩</button>
            <button id="btn-start-game" class="btn-primary">▶ 開始遊戲</button>
          </div>
        </div>
      </div>

      <!-- GAMEPLAY SCREEN -->
      <div id="game-screen" class="game-screen hidden">
        <canvas id="game-canvas" width="960" height="540"></canvas>

        <div class="hud-layer">
          <div class="hud-top">
            <div id="hud-left" class="hud-box"></div>
            <div id="hud-center" style="display:flex;flex-direction:column;align-items:center;gap:6px;"></div>
            <div id="hud-right" class="hud-box"></div>
          </div>

          <div id="judgment-center" class="judgment-center"></div>

          <div class="hud-bottom">
            <div class="next-card">
              <span>NEXT 預覽</span>
              <canvas id="next-canvas" width="128" height="72"></canvas>
            </div>
            <div id="pose-banner" class="pose-banner">
              <div class="pose-name" id="pose-name">準備站位</div>
              <div class="pose-tag" id="pose-tag">請站入框內並舉起雙手 2 秒</div>
            </div>
            <div style="display:flex;gap:8px;pointer-events:auto;">
              <button id="btn-skip-calib" class="btn-secondary hidden">⏭ 略過站位</button>
              <button id="btn-quit-game" class="btn-secondary">✖ 結束</button>
            </div>
          </div>
        </div>
      </div>

      <!-- RESULTS MODAL -->
      <div id="results-modal" class="modal-backdrop hidden"></div>

      <!-- LEADERBOARD MODAL -->
      <div id="lb-modal" class="modal-backdrop hidden"></div>

      <!-- SETTINGS MODAL -->
      <div id="settings-modal" class="modal-backdrop hidden"></div>
    </div>
  `;

  bindGlobalEvents();
  syncAudioButtons();
  renderHomeSelectors();
}

function syncAudioButtons(): void {
  beatEngine.setVolumes(
    settings.bgmVolume,
    settings.sfxVolume,
    settings.bgmMuted,
    settings.sfxMuted,
  );
  const bgmBtn = document.getElementById('btn-bgm-mute')!;
  const sfxBtn = document.getElementById('btn-sfx-mute')!;
  bgmBtn.textContent = settings.bgmMuted ? '🎵✕' : '🎵';
  sfxBtn.textContent = settings.sfxMuted ? '🔇' : '🔊';
}

function requestBrowserFullscreen(): void {
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => {
        // Ignore if blocked (e.g. iOS Safari)
      });
    }
  } catch {
    // ignore
  }
}

function bindGlobalEvents(): void {
  document.getElementById('btn-fullscreen')!.addEventListener('click', () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      requestBrowserFullscreen();
    }
  });

  document.getElementById('btn-bgm-mute')!.addEventListener('click', () => {
    void beatEngine.ensureContext();
    settings.bgmMuted = !settings.bgmMuted;
    saveSettings(settings);
    syncAudioButtons();
  });

  document.getElementById('btn-sfx-mute')!.addEventListener('click', () => {
    void beatEngine.ensureContext();
    settings.sfxMuted = !settings.sfxMuted;
    saveSettings(settings);
    syncAudioButtons();
  });

  document.getElementById('btn-open-lb')!.addEventListener('click', () => {
    renderLeaderboardModal();
    document.getElementById('lb-modal')!.classList.remove('hidden');
  });

  document.getElementById('btn-open-settings')!.addEventListener('click', () => {
    renderSettingsModal();
    document.getElementById('settings-modal')!.classList.remove('hidden');
  });

  document.getElementById('tab-solo')!.addEventListener('click', () => {
    playerMode = 'solo';
    if (subMode === 'versus') subMode = 'challenge';
    renderHomeSelectors();
  });

  document.getElementById('tab-duo')!.addEventListener('click', () => {
    playerMode = 'duo';
    renderHomeSelectors();
  });

  document.getElementById('btn-start-game')!.addEventListener('click', () => {
    // Must be called synchronously inside user click before any await for Chrome!
    requestBrowserFullscreen();
    void startGameFlow(false);
  });

  document.getElementById('btn-demo-start')!.addEventListener('click', () => {
    requestBrowserFullscreen();
    void startGameFlow(true);
  });

  document.getElementById('btn-skip-calib')!.addEventListener('click', () => {
    activeSession?.skipCalibration();
  });

  document.getElementById('btn-quit-game')!.addEventListener('click', () => {
    stopActiveGame();
    document.body.classList.remove('is-playing');
    document.getElementById('game-screen')!.classList.add('hidden');
    document.getElementById('home-screen')!.classList.remove('hidden');
    renderHomeSelectors();
  });
}

function renderHomeSelectors(): void {
  document.getElementById('tab-solo')!.classList.toggle('active', playerMode === 'solo');
  document.getElementById('tab-duo')!.classList.toggle('active', playerMode === 'duo');

  const subGrid = document.getElementById('submode-grid')!;
  const subOptions: Array<{ id: SubMode; title: string; desc: string }> =
    playerMode === 'solo'
      ? [
          {
            id: 'challenge',
            title: '🔥 單人・挑戰賽',
            desc: '100 HP 血量制，從 Stage 1 無盡推進，紀錄最長存活關卡與題數',
          },
          {
            id: 'score',
            title: '🎯 單人・積分賽',
            desc: '任選已解鎖關卡，20 題不重複，音遊 Combo 倍率衝刺 S 級',
          },
        ]
      : [
          {
            id: 'challenge',
            title: '🤝 雙人・挑戰賽',
            desc: '共同 100 HP，雙人合作姿勢題庫，看兩人能撐到第幾關！',
          },
          {
            id: 'versus',
            title: '⚔️ 雙人・對戰賽',
            desc: 'P1 / P2 獨立 100 HP！PERFECT 充能與干擾球互害對手',
          },
          {
            id: 'score',
            title: '🏆 雙人・積分賽',
            desc: '任選 Stage 1～8（20 題），計算雙人團隊總分與合體 Combo',
          },
        ];

  subGrid.innerHTML = subOptions
    .map(
      (opt) => `
      <button class="submode-btn ${subMode === opt.id ? 'selected' : ''}" data-sub="${opt.id}">
        <strong>${opt.title}</strong>
        <span>${opt.desc}</span>
      </button>
    `,
    )
    .join('');

  subGrid.querySelectorAll<HTMLButtonElement>('.submode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      subMode = btn.dataset.sub as SubMode;
      renderHomeSelectors();
    });
  });

  // Stage selector visibility (for Score Attack & Versus)
  const stageWrap = document.getElementById('stage-selector-wrap')!;
  const showStages = subMode !== 'challenge';
  stageWrap.classList.toggle('hidden', !showStages);

  if (showStages) {
    const unlocked = getUnlockedStage(settings);
    if (selectedStage > unlocked) selectedStage = unlocked;
    const stageGrid = document.getElementById('stage-grid')!;
    stageGrid.innerHTML = STAGE_CONFIGS.map((cfg) => {
      const isLocked = cfg.stage > unlocked;
      return `
        <button class="stage-chip ${selectedStage === cfg.stage ? 'selected' : ''} ${
          isLocked ? 'locked' : ''
        }" data-stage="${cfg.stage}" ${isLocked ? 'disabled' : ''}>
          <div class="st-num">${isLocked ? '🔒 ' : ''}Stage ${cfg.stage}</div>
          <div class="st-bpm">${cfg.bpm} BPM・${cfg.beatsPerWall}拍</div>
        </button>
      `;
    }).join('');

    stageGrid.querySelectorAll<HTMLButtonElement>('.stage-chip:not(.locked)').forEach((chip) => {
      chip.addEventListener('click', () => {
        selectedStage = Number(chip.dataset.stage);
        renderHomeSelectors();
      });
    });
  }
}

async function startGameFlow(forceDemo: boolean): Promise<void> {
  // iOS Safari & Chrome requirement: resume AudioContext directly inside user gesture
  await beatEngine.ensureContext();
  beatEngine.playStartCountdownBeep(true);

  const badge = document.getElementById('vision-badge')!;
  if (forceDemo) {
    visionSegmenter.enableDemoMode();
    badge.textContent = '🤖 模擬玩家模式';
  } else if (!cameraInitStarted || !visionSegmenter.isReady() || visionSegmenter.isDemoMode()) {
    cameraInitStarted = true;
    const videoEl = document.getElementById('cam-video') as HTMLVideoElement;
    const initRes = await visionSegmenter.init(videoEl, (msg) => {
      badge.textContent = msg;
    });
    if (initRes.ok) {
      badge.textContent = `📷 去背就緒 (${initRes.backend})`;
    } else {
      badge.textContent = `🤖 ${initRes.error ?? '模擬模式'}`;
    }
  }

  const fullMode = getFullMode();
  const startStage = subMode === 'challenge' ? 1 : selectedStage;

  document.body.classList.add('is-playing');
  document.getElementById('home-screen')!.classList.add('hidden');
  document.getElementById('results-modal')!.classList.add('hidden');
  document.getElementById('game-screen')!.classList.remove('hidden');

  stopActiveGame();
  activeSession = new GameSession(
    fullMode,
    startStage,
    settings,
    renderHud,
    (result) => {
      stopActiveGame();
      lastResult = result;
      renderResultsModal(result);
    },
  );

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const nextCanvas = document.getElementById('next-canvas') as HTMLCanvasElement;

  const loop = (nowMs: number) => {
    if (!activeSession) return;
    activeSession.tick(ctx, canvas.width, canvas.height, nextCanvas, nowMs);
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}

function stopActiveGame(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (activeSession) {
    activeSession.dispose();
    activeSession = null;
  }
}

function renderHud(snap: HudSnapshot): void {
  const leftEl = document.getElementById('hud-left')!;
  const centerEl = document.getElementById('hud-center')!;
  const rightEl = document.getElementById('hud-right')!;
  const judgeEl = document.getElementById('judgment-center')!;
  const skipBtn = document.getElementById('btn-skip-calib')!;

  skipBtn.classList.toggle(
    'hidden',
    snap.phase !== 'calibrating' && snap.phase !== 'stage_break',
  );
  if (snap.phase === 'stage_break') {
    skipBtn.textContent = `▶ 準備好了！開始 Stage ${snap.stageCfg.stage}`;
  } else {
    skipBtn.textContent = '⏭ 略過站位';
  }

  const subStageNum = snap.questionIndex + 1;
  const subStageLabel =
    snap.totalQuestions === Infinity
      ? `第 ${subStageNum} / 20 小關`
      : `第 ${Math.min(snap.totalQuestions, subStageNum)} / ${snap.totalQuestions} 小關`;

  if (snap.mode === 'duo-versus' && snap.p2) {
    leftEl.innerHTML = `
      <div style="font-size:12px;font-weight:800;color:#38bdf8;">P1 左側・${snap.p1.hp} HP</div>
      <div class="hp-bar-wrap"><div class="hp-bar-fill ${snap.p1.hp <= 30 ? 'low' : ''}" style="width:${snap.p1.hp}%"></div></div>
      <div class="sabotage-bar-wrap"><div class="sabotage-bar-fill" style="width:${snap.p1.sabotageEnergy}%"></div></div>
      <div class="hud-mono" style="font-size:12px;margin-top:2px;">幹擾充能 ${snap.p1.sabotageEnergy}%・${snap.p1.score.toLocaleString()}</div>
    `;
    rightEl.innerHTML = `
      <div style="font-size:12px;font-weight:800;color:#f472b6;">P2 右側・${snap.p2.hp} HP</div>
      <div class="hp-bar-wrap"><div class="hp-bar-fill ${snap.p2.hp <= 30 ? 'low' : ''}" style="width:${snap.p2.hp}%"></div></div>
      <div class="sabotage-bar-wrap"><div class="sabotage-bar-fill" style="width:${snap.p2.sabotageEnergy}%"></div></div>
      <div class="hud-mono" style="font-size:12px;margin-top:2px;">幹擾充能 ${snap.p2.sabotageEnergy}%・${snap.p2.score.toLocaleString()}</div>
    `;
  } else {
    const showHp = snap.mode.endsWith('-challenge');
    leftEl.innerHTML = `
      <div class="hud-mono hud-score">${snap.p1.score.toLocaleString()}</div>
      <div class="hud-mono hud-combo">${snap.p1.combo} COMBO (${getComboMultiplier(snap.p1.combo).toFixed(1)}x)</div>
      ${
        showHp
          ? `<div class="hp-bar-wrap"><div class="hp-bar-fill ${snap.p1.hp <= 30 ? 'low' : ''}" style="width:${snap.p1.hp}%"></div></div>
             <div class="hud-mono" style="font-size:11px;margin-top:2px;">HP ${snap.p1.hp} / ${snap.p1.maxHp}</div>`
          : ''
      }
    `;
    rightEl.innerHTML = `
      <div style="font-size:13px;font-weight:900;color:${snap.stageCfg.accentColor};">${snap.stageCfg.title}</div>
      <div class="hud-mono" style="font-size:16px;margin-top:2px;">${subStageLabel}</div>
      <div class="hud-mono" style="font-size:11px;color:var(--text-muted);">${snap.stageCfg.bpm} BPM</div>
    `;
  }

  // Center warnings, HUGE current stage/sub-stage badge & sabotage alerts
  const centerItems: string[] = [];
  if (snap.phase === 'playing' || snap.phase === 'miss_freeze') {
    centerItems.push(
      `<div class="hud-box hud-mono stage-huge-badge" style="border-color:${snap.stageCfg.accentColor};">STAGE ${snap.stageCfg.stage}・${subStageLabel}</div>`,
    );
  } else if (snap.mode === 'duo-versus') {
    centerItems.push(
      `<div class="hud-box hud-mono stage-huge-badge">STAGE ${snap.stageCfg.stage}・${subStageLabel}</div>`,
    );
  }
  if (snap.duoWarning) {
    centerItems.push(`<div class="warning-pill">⚠️ ${snap.duoWarning}</div>`);
  }
  if (snap.orbBanner) {
    centerItems.push(`<div class="sabotage-pill">${snap.orbBanner}</div>`);
  }
  for (const sab of snap.activeSabotages) {
    centerItems.push(`<div class="sabotage-pill">${sab.label}</div>`);
  }
  centerEl.innerHTML = centerItems.join('');

  // Pose banner
  const poseNameEl = document.getElementById('pose-name')!;
  const poseTagEl = document.getElementById('pose-tag')!;
  if (snap.phase === 'calibrating') {
    poseNameEl.textContent = `現在是 ${snap.stageCfg.title}`;
    poseTagEl.textContent = snap.mode.startsWith('duo')
      ? '請兩位玩家站入左右框內並觸碰高處開始鍵 2 秒'
      : '請站入框內並雙手觸碰高處開始鍵 2 秒';
  } else if (snap.phase === 'stage_break') {
    poseNameEl.textContent = `☕ 關卡休息時間｜下一關：${snap.stageCfg.title}`;
    poseTagEl.textContent = `${snap.stageCfg.subtitle}（${snap.stageCfg.bpm} BPM）— 觸碰高處開始鍵或點右下「準備好了」`;
  } else if (snap.currentQuestion) {
    poseNameEl.textContent = `【${subStageLabel}】${snap.currentQuestion.name}`;
    poseTagEl.textContent = snap.currentQuestion.funnyTag;
  }

  // Countdown, Stage Break, or Judgment popup
  const now = performance.now();
  if (snap.phase === 'stage_break') {
    judgeEl.innerHTML = `
      <div class="hud-box" style="padding:14px 24px;border-color:var(--gold);background:rgba(15,23,42,0.9);">
        <div style="font-size:20px;font-weight:900;color:var(--green);">🎉 上一關通過！休息一下</div>
        <div style="font-size:28px;font-weight:900;color:var(--gold);margin-top:4px;">即將進入 ${snap.stageCfg.title}</div>
        <div style="font-size:13px;color:var(--text-muted);margin-top:4px;">準備好後請雙手觸碰高處開始鍵 2 秒，或點擊右下「準備好了」</div>
      </div>
    `;
  } else if (snap.phase === 'wall_countdown') {
    // Giant zooming 3-2-1 is drawn directly on canvas by renderZoomCountdown
    judgeEl.innerHTML = '';
  } else if (snap.lastJudgmentP1 && now - snap.lastJudgmentP1.atMs < 950) {
    if (snap.mode === 'duo-versus' && snap.lastJudgmentP2) {
      judgeEl.innerHTML = `
        <div style="display:flex;gap:32px;align-items:center;">
          <div>
            <div style="font-size:14px;font-weight:900;color:#38bdf8;">P1 (${snap.lastJudgmentP1.fitRate.toFixed(0)}%)</div>
            <div class="grade-text grade-${snap.lastJudgmentP1.grade}" style="font-size:34px;">${snap.lastJudgmentP1.grade}</div>
          </div>
          <div>
            <div style="font-size:14px;font-weight:900;color:#f472b6;">P2 (${snap.lastJudgmentP2.fitRate.toFixed(0)}%)</div>
            <div class="grade-text grade-${snap.lastJudgmentP2.grade}" style="font-size:34px;">${snap.lastJudgmentP2.grade}</div>
          </div>
        </div>
      `;
    } else {
      judgeEl.innerHTML = `
        <div class="grade-text grade-${snap.lastJudgmentP1.grade}">${snap.lastJudgmentP1.grade}</div>
        <div class="hud-mono" style="font-size:18px;color:#fff;text-shadow:0 2px 8px #000;">
          FIT ${snap.lastJudgmentP1.fitRate.toFixed(1)}% ${
            snap.lastJudgmentP1.pts > 0 ? `+${snap.lastJudgmentP1.pts}` : ''
          }
        </div>
      `;
    }
  } else {
    judgeEl.innerHTML = '';
  }
}

function renderResultsModal(res: GameSessionResult): void {
  const modal = document.getElementById('results-modal')!;
  const isDuo = res.mode.startsWith('duo-');
  const defaultName = isDuo ? settings.lastDuoName : settings.lastSoloName;
  const stageCfg = getStageConfig(res.stage);

  modal.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <h2 style="margin:0;font-size:24px;">🎉 結算成績單 — ${stageCfg.title}</h2>
      <span id="new-record-slot"></span>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;">
      <div class="setting-card">
        <span style="color:var(--text-muted);">總評級 RANK</span>
        <strong class="hud-mono" style="font-size:38px;color:var(--gold);">${res.rank}</strong>
      </div>
      <div class="setting-card">
        <span style="color:var(--text-muted);">總分 SCORE</span>
        <strong class="hud-mono" style="font-size:28px;">${res.score.toLocaleString()}</strong>
      </div>
      <div class="setting-card">
        <span style="color:var(--text-muted);">平均吻合度 FIT</span>
        <strong class="hud-mono" style="font-size:28px;color:var(--green);">${res.avgFitRate.toFixed(1)}%</strong>
      </div>
      <div class="setting-card">
        <span style="color:var(--text-muted);">最高連擊 / 進度</span>
        <strong class="hud-mono" style="font-size:22px;">${res.maxCombo} Combo・Stage ${res.highestStageReached} (${res.questionsCleared}題)</strong>
      </div>
    </div>

    ${
      res.winner
        ? `<div class="setting-card" style="border-color:var(--gold);">
            <strong>⚔️ 對戰結果：${res.winner === 'DRAW' ? '雙方平手！' : `${res.winner} 獲勝！`}</strong>
            <span>P1 剩餘 ${res.p1Stats?.hp ?? 0} HP (干擾命中 ${res.p1Stats?.sabotageHits ?? 0} / 觸碰球 ${res.p1Stats?.orbSabotageHits ?? 0}) ｜ P2 剩餘 ${res.p2Stats?.hp ?? 0} HP (干擾命中 ${res.p2Stats?.sabotageHits ?? 0} / 觸碰球 ${res.p2Stats?.orbSabotageHits ?? 0})</span>
          </div>`
        : ''
    }

    ${
      res.unlockedNextStage
        ? `<div class="pill-badge" style="align-self:flex-start;">🔓 已達成 B 級以上！解鎖 Stage ${res.unlockedNextStage}</div>`
        : ''
    }

    <div class="setting-card" style="flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:10px;">
        <label for="lb-name-input"><strong>${isDuo ? '隊伍名稱' : '玩家暱稱'}：</strong></label>
        <input id="lb-name-input" type="text" maxlength="20" value="${defaultName}" style="padding:8px 12px;border-radius:8px;border:1px solid var(--border-subtle);background:#0f172a;color:#fff;font-size:14px;" />
      </div>
      <button id="btn-save-score" class="btn-primary" style="padding:9px 18px;font-size:14px;">💾 儲存至排行榜</button>
    </div>

    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:auto;">
      <button id="btn-res-home" class="btn-secondary">🏠 回首頁</button>
      <button id="btn-res-retry" class="btn-secondary">🔄 再玩一次</button>
      ${
        res.unlockedNextStage
          ? `<button id="btn-res-next" class="btn-primary">▶ 挑戰 Stage ${res.unlockedNextStage}</button>`
          : ''
      }
    </div>
  `;

  modal.classList.remove('hidden');

  document.getElementById('btn-save-score')!.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const input = document.getElementById('lb-name-input') as HTMLInputElement;
    const name = input.value.trim() || defaultName;
    if (isDuo) settings.lastDuoName = name;
    else settings.lastSoloName = name;
    saveSettings(settings);

    const isNewRecord = recordSessionToLeaderboard(name, res);
    btn.disabled = true;
    btn.textContent = '✅ 已儲存';
    if (isNewRecord) {
      document.getElementById('new-record-slot')!.innerHTML =
        '<span class="new-record-badge">NEW RECORD! 前10名</span>';
    }
  });

  document.getElementById('btn-res-home')!.addEventListener('click', () => {
    modal.classList.add('hidden');
    document.body.classList.remove('is-playing');
    document.getElementById('game-screen')!.classList.add('hidden');
    document.getElementById('home-screen')!.classList.remove('hidden');
    renderHomeSelectors();
  });

  document.getElementById('btn-res-retry')!.addEventListener('click', () => {
    modal.classList.add('hidden');
    void startGameFlow(visionSegmenter.isDemoMode());
  });

  const nextBtn = document.getElementById('btn-res-next');
  if (nextBtn && lastResult?.unlockedNextStage) {
    nextBtn.addEventListener('click', () => {
      selectedStage = lastResult!.unlockedNextStage!;
      modal.classList.add('hidden');
      void startGameFlow(visionSegmenter.isDemoMode());
    });
  }
}

function renderLeaderboardModal(): void {
  const modal = document.getElementById('lb-modal')!;
  const lb = loadLeaderboard();

  const tabs: Array<{ id: FullGameMode; label: string }> = [
    { id: 'solo-challenge', label: '單人・挑戰賽' },
    { id: 'solo-score', label: '單人・積分賽' },
    { id: 'duo-challenge', label: '雙人・挑戰賽' },
    { id: 'duo-versus', label: '雙人・對戰賽' },
    { id: 'duo-score', label: '雙人・積分賽' },
  ];

  let bodyHtml = '';

  if (lbTab === 'solo-challenge' || lbTab === 'duo-challenge') {
    const rows = lbTab === 'solo-challenge' ? lb.soloChallenge : lb.duoChallenge;
    bodyHtml = `
      <table class="lb-table">
        <thead><tr><th>名次</th><th>玩家/隊伍</th><th>最高關卡</th><th>存活題數</th><th>總分</th><th>日期</th></tr></thead>
        <tbody>
          ${
            rows.slice(0, 10).map((r, i) => `
              <tr class="medal-${i + 1}">
                <td>#${i + 1}</td><td>${r.name}</td><td>Stage ${r.maxStage}</td><td>${r.questionsCleared} 題</td><td class="hud-mono">${r.score.toLocaleString()}</td><td>${r.date}</td>
              </tr>
            `).join('') || '<tr><td colspan="6" style="color:var(--text-muted);">尚無紀錄</td></tr>'
          }
        </tbody>
      </table>
    `;
  } else if (lbTab === 'duo-versus') {
    bodyHtml = `
      <table class="lb-table">
        <thead><tr><th>名次</th><th>對戰紀錄</th><th>勝場</th><th>剩餘HP</th><th>干擾命中數</th><th>觸碰干擾命中數</th><th>日期</th></tr></thead>
        <tbody>
          ${
            lb.duoVersus.slice(0, 10).map((r, i) => `
              <tr class="medal-${i + 1}">
                <td>#${i + 1}</td><td>${r.name}</td><td>${r.wins}</td><td>${r.remainingHp} HP</td><td>${r.sabotageHits}</td><td style="color:var(--purple);font-weight:900;">${r.orbSabotageHits}</td><td>${r.date}</td>
              </tr>
            `).join('') || '<tr><td colspan="7" style="color:var(--text-muted);">尚無對戰紀錄</td></tr>'
          }
        </tbody>
      </table>
    `;
  } else {
    const source = lbTab === 'solo-score' ? lb.soloScore : lb.duoScore;
    const subTabs =
      lbTab === 'solo-score'
        ? [
            { id: 'stage', label: '各關 Top 10' },
            { id: 'combo', label: '最高 Combo 榜' },
            { id: 'accuracy', label: '最高準度榜' },
            { id: 'dominance', label: '8關總分制霸榜' },
          ]
        : [
            { id: 'stage', label: '各關 Top 10' },
            { id: 'dominance', label: '8關總分制霸榜' },
          ];

    let rowsHtml = '';
    if (lbSubView === 'dominance') {
      const dom = getTotalDominanceBoard(source);
      rowsHtml = `
        <table class="lb-table">
          <thead><tr><th>名次</th><th>名稱</th><th>通關數</th><th>8關總分制霸</th></tr></thead>
          <tbody>
            ${
              dom.map((r, i) => `
                <tr class="medal-${i + 1}"><td>#${i + 1}</td><td>${r.name}</td><td>${r.stagesCleared} / 8</td><td class="hud-mono">${r.totalScore.toLocaleString()}</td></tr>
              `).join('') || '<tr><td colspan="4" style="color:var(--text-muted);">尚無紀錄</td></tr>'
            }
          </tbody>
        </table>
      `;
    } else if (lbSubView === 'combo') {
      const sorted = [...source].sort((a, b) => b.maxCombo - a.maxCombo).slice(0, 10);
      rowsHtml = `
        <table class="lb-table">
          <thead><tr><th>名次</th><th>名稱</th><th>關卡</th><th>最高 Combo</th><th>分數</th></tr></thead>
          <tbody>
            ${sorted.map((r, i) => `<tr class="medal-${i + 1}"><td>#${i + 1}</td><td>${r.name}</td><td>Stage ${r.stage}</td><td class="hud-mono">${r.maxCombo}</td><td class="hud-mono">${r.score.toLocaleString()}</td></tr>`).join('') || '<tr><td colspan="5">尚無紀錄</td></tr>'}
          </tbody>
        </table>
      `;
    } else if (lbSubView === 'accuracy') {
      const sorted = [...source].sort((a, b) => b.avgFitRate - a.avgFitRate).slice(0, 10);
      rowsHtml = `
        <table class="lb-table">
          <thead><tr><th>名次</th><th>名稱</th><th>關卡</th><th>平均準度</th><th>評級</th></tr></thead>
          <tbody>
            ${sorted.map((r, i) => `<tr class="medal-${i + 1}"><td>#${i + 1}</td><td>${r.name}</td><td>Stage ${r.stage}</td><td class="hud-mono">${r.avgFitRate}%</td><td>${r.rank}</td></tr>`).join('') || '<tr><td colspan="5">尚無紀錄</td></tr>'}
          </tbody>
        </table>
      `;
    } else {
      const filtered = source.filter((r) => r.stage === lbStageFilter).slice(0, 10);
      rowsHtml = `
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px;">
          ${[1, 2, 3, 4, 5, 6, 7, 8]
            .map(
              (s) =>
                `<button class="lb-tab ${lbStageFilter === s ? 'active' : ''}" data-lbst="${s}">S${s}</button>`,
            )
            .join('')}
        </div>
        <table class="lb-table">
          <thead><tr><th>名次</th><th>名稱</th><th>分數</th><th>Combo</th><th>準度</th><th>評級</th></tr></thead>
          <tbody>
            ${filtered.map((r, i) => `<tr class="medal-${i + 1}"><td>#${i + 1}</td><td>${r.name}</td><td class="hud-mono">${r.score.toLocaleString()}</td><td>${r.maxCombo}</td><td>${r.avgFitRate}%</td><td>${r.rank}</td></tr>`).join('') || '<tr><td colspan="6" style="color:var(--text-muted);">此關卡尚無紀錄</td></tr>'}
          </tbody>
        </table>
      `;
    }

    bodyHtml = `
      <div class="lb-tabs" style="margin-bottom:6px;">
        ${subTabs.map((st) => `<button class="lb-tab ${lbSubView === st.id ? 'active' : ''}" data-lbsub="${st.id}">${st.label}</button>`).join('')}
      </div>
      ${rowsHtml}
    `;
  }

  modal.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
      <h2 style="margin:0;">🏆 多維度本機排行榜</h2>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button id="btn-lb-export" class="icon-btn">📤 匯出 JSON</button>
        <button id="btn-lb-import" class="icon-btn">📥 匯入 JSON</button>
        <button id="btn-lb-clear" class="icon-btn" style="border-color:var(--red);color:#fca5a5;">${
          clearConfirmStep === 1 ? '⚠️ 再點一次確認清除！' : '🗑️ 清除紀錄'
        }</button>
        <button id="btn-lb-close" class="icon-btn">✖ 關閉</button>
      </div>
    </div>

    <div class="lb-tabs">
      ${tabs.map((t) => `<button class="lb-tab ${lbTab === t.id ? 'active' : ''}" data-lbtab="${t.id}">${t.label}</button>`).join('')}
    </div>

    <div>${bodyHtml}</div>
    <input id="lb-import-file" type="file" accept="application/json" class="hidden" />
  `;

  modal.querySelectorAll<HTMLButtonElement>('[data-lbtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      lbTab = btn.dataset.lbtab as FullGameMode;
      lbSubView = 'stage';
      clearConfirmStep = 0;
      renderLeaderboardModal();
    });
  });

  modal.querySelectorAll<HTMLButtonElement>('[data-lbsub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      lbSubView = btn.dataset.lbsub as typeof lbSubView;
      renderLeaderboardModal();
    });
  });

  modal.querySelectorAll<HTMLButtonElement>('[data-lbst]').forEach((btn) => {
    btn.addEventListener('click', () => {
      lbStageFilter = Number(btn.dataset.lbst);
      renderLeaderboardModal();
    });
  });

  document.getElementById('btn-lb-close')!.addEventListener('click', () => {
    clearConfirmStep = 0;
    modal.classList.add('hidden');
  });

  document.getElementById('btn-lb-export')!.addEventListener('click', () => {
    const blob = new Blob([exportLeaderboardJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hole-in-the-wall-leaderboard-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('btn-lb-import')!.addEventListener('click', () => {
    (document.getElementById('lb-import-file') as HTMLInputElement).click();
  });

  document.getElementById('lb-import-file')!.addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const text = await file.text();
    if (importLeaderboardJson(text)) {
      renderLeaderboardModal();
    } else {
      alert('JSON 格式不正確，匯入失敗。');
    }
  });

  document.getElementById('btn-lb-clear')!.addEventListener('click', () => {
    if (clearConfirmStep === 0) {
      clearConfirmStep = 1;
      renderLeaderboardModal();
    } else {
      clearConfirmStep = 0;
      clearLeaderboard();
      renderLeaderboardModal();
    }
  });
}

function renderSettingsModal(): void {
  const modal = document.getElementById('settings-modal')!;
  modal.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <h2 style="margin:0;">⚙️ 遊戲與音效設定</h2>
      <button id="btn-set-close" class="icon-btn">✖ 關閉</button>
    </div>

    <div class="settings-grid">
      <div class="setting-card">
        <strong>🎵 BGM 音樂音量 (${Math.round(settings.bgmVolume * 100)}%)</strong>
        <input id="set-bgm-vol" type="range" min="0" max="100" value="${Math.round(settings.bgmVolume * 100)}" />
        <label><input id="set-bgm-mute" type="checkbox" ${settings.bgmMuted ? 'checked' : ''} /> 靜音 BGM</label>
      </div>

      <div class="setting-card">
        <strong>🔊 SFX 音效音量 (${Math.round(settings.sfxVolume * 100)}%)</strong>
        <input id="set-sfx-vol" type="range" min="0" max="100" value="${Math.round(settings.sfxVolume * 100)}" />
        <label><input id="set-sfx-mute" type="checkbox" ${settings.sfxMuted ? 'checked' : ''} /> 靜音 SFX</label>
      </div>

      <div class="setting-card">
        <strong>🎯 判定寬鬆度微調</strong>
        <select id="set-leniency" style="padding:6px;border-radius:6px;background:#0f172a;color:#fff;">
          <option value="-3" ${settings.leniencyOffset === -3 ? 'selected' : ''}>嚴格 (-3%)</option>
          <option value="0" ${settings.leniencyOffset === 0 ? 'selected' : ''}>標準 (0%)</option>
          <option value="4" ${settings.leniencyOffset === 4 ? 'selected' : ''}>派對寬鬆 (+4%)</option>
          <option value="8" ${settings.leniencyOffset === 8 ? 'selected' : ''}>超寬鬆歡樂 (+8%)</option>
        </select>
        <label><input id="set-unlock-all" type="checkbox" ${settings.unlockAllStages ? 'checked' : ''} /> 🔓 一鍵解鎖全部關卡 (Stage 1～8)</label>
      </div>

      <div class="setting-card">
        <strong>⚡ 牆前隨機觸碰球 (Bonus / Sabotage Orbs)</strong>
        <label>啟用關卡：
          <select id="set-orb-stage" style="padding:4px;border-radius:6px;background:#0f172a;color:#fff;">
            <option value="5" ${settings.orbStartStage === 5 ? 'selected' : ''}>Stage 5 起 (預設)</option>
            <option value="4" ${settings.orbStartStage === 4 ? 'selected' : ''}>Stage 4 起</option>
          </select>
        </label>
        <label>對戰紅色誘餌球出現率：
          <select id="set-decoy-rate" style="padding:4px;border-radius:6px;background:#0f172a;color:#fff;">
            <option value="0" ${settings.decoyOrbRate === 0 ? 'selected' : ''}>關閉 (0%)</option>
            <option value="0.25" ${settings.decoyOrbRate === 0.25 ? 'selected' : ''}>標準 (25%)</option>
            <option value="0.45" ${settings.decoyOrbRate === 0.45 ? 'selected' : ''}>混亂 (45%)</option>
          </select>
        </label>
      </div>
    </div>
  `;

  document.getElementById('btn-set-close')!.addEventListener('click', () => {
    modal.classList.add('hidden');
    renderHomeSelectors();
  });

  document.getElementById('set-bgm-vol')!.addEventListener('input', (e) => {
    settings.bgmVolume = Number((e.target as HTMLInputElement).value) / 100;
    saveSettings(settings);
    syncAudioButtons();
  });

  document.getElementById('set-sfx-vol')!.addEventListener('input', (e) => {
    settings.sfxVolume = Number((e.target as HTMLInputElement).value) / 100;
    saveSettings(settings);
    syncAudioButtons();
  });

  document.getElementById('set-bgm-mute')!.addEventListener('change', (e) => {
    settings.bgmMuted = (e.target as HTMLInputElement).checked;
    saveSettings(settings);
    syncAudioButtons();
  });

  document.getElementById('set-sfx-mute')!.addEventListener('change', (e) => {
    settings.sfxMuted = (e.target as HTMLInputElement).checked;
    saveSettings(settings);
    syncAudioButtons();
  });

  document.getElementById('set-leniency')!.addEventListener('change', (e) => {
    settings.leniencyOffset = Number((e.target as HTMLSelectElement).value);
    saveSettings(settings);
    activeSession?.updateSettings(settings);
  });

  document.getElementById('set-unlock-all')!.addEventListener('change', (e) => {
    settings.unlockAllStages = (e.target as HTMLInputElement).checked;
    saveSettings(settings);
    renderHomeSelectors();
  });

  document.getElementById('set-orb-stage')!.addEventListener('change', (e) => {
    settings.orbStartStage = Number((e.target as HTMLSelectElement).value) as 4 | 5;
    saveSettings(settings);
    activeSession?.updateSettings(settings);
  });

  document.getElementById('set-decoy-rate')!.addEventListener('change', (e) => {
    settings.decoyOrbRate = Number((e.target as HTMLSelectElement).value);
    saveSettings(settings);
    activeSession?.updateSettings(settings);
  });
}

buildShell();
