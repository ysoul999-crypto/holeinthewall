import './style.css';
import {
  FullGameMode,
  GameSessionResult,
  GameSettings,
  PlayerMode,
  SubMode,
} from './types/game';
import { STAGE_CONFIGS, TOTAL_STAGES, getStageConfig } from './levels';
import { beatEngine } from './audio/beatEngine';
import { visionSegmenter } from './vision/segmenter';
import { GameSession, HudSnapshot, getComboMultiplier } from './game/gameSession';
import type { PoseSnapshot } from './game/poseSnapshots';
import { getUnlockedStage, loadSettings, saveSettings } from './storage/settings';
import {
  clearLeaderboard,
  exportLeaderboardJson,
  getTotalDominanceBoard,
  getVersusPlayers,
  getVersusWinRate,
  importLeaderboardJson,
  loadLeaderboard,
  recordSessionToLeaderboard,
  recordVersusMatch,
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
let activeStageShowcaseCleanup: (() => void) | null = null;
let activeResultShowcaseCleanup: (() => void) | null = null;

// Leaderboard UI state
let lbTab: FullGameMode = 'solo-challenge';
let homeTop3Tab: FullGameMode = 'solo-challenge';
let lbSubView: 'stage' | 'combo' | 'accuracy' | 'dominance' = 'stage';
let lbStageFilter = 1;
let lastJudgeRenderKey = '';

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

      <!-- Top-Right Global Controls (Leaderboard & Settings circular Switch buttons) -->
      <div class="top-right-controls">
        <button id="btn-open-lb" class="icon-btn switch-circle-btn" title="排行榜">🏆</button>
        <button id="btn-open-settings" class="icon-btn switch-circle-btn" title="設定">⚙️</button>
      </div>

      <!-- SPLASH / LOGO SCREEN -->
      <div
        id="splash-screen"
        class="splash-screen"
        style="background-image: linear-gradient(180deg, rgba(9, 14, 26, 0.08) 0%, rgba(9, 14, 26, 0.12) 70%, rgba(9, 14, 26, 0.78) 100%), url('./logo-splash.jpg'); background-size: cover; background-position: center;"
      >
        <button id="btn-press-start" class="btn-primary press-start-btn">▶ PRESS START・點擊進入</button>
      </div>

      <!-- PAGE 1: HOME SCREEN (Switch style: 2 huge tiles + 1-line record ticker) -->
      <div
        id="home-screen"
        class="screen home-screen hidden"
        style="background-image: linear-gradient(180deg, rgba(9, 14, 26, 0.72) 0%, rgba(9, 14, 26, 0.36) 48%, rgba(9, 14, 26, 0.88) 100%), url('./hero-bg.jpg'); background-size: cover; background-position: center;"
      >
        <div class="switch-topbar">
          <div style="display:flex;align-items:center;gap:12px;">
            <h1 class="brand-title" style="font-size:clamp(20px,2.8vw,32px);">HOLE IN THE WALL</h1>
            <span id="vision-badge" class="pill-badge">📷 待命中</span>
          </div>
        </div>

        <div class="switch-tiles-row switch-tiles-2">
          <button id="tab-solo" class="switch-tile tile-solo">
            <span class="switch-tile-icon">🧍</span>
            <h2 class="switch-tile-title">單人模式</h2>
            <span class="switch-tile-tag">挑戰賽・積分賽</span>
          </button>
          <button id="tab-duo" class="switch-tile tile-duo">
            <span class="switch-tile-icon">👯</span>
            <h2 class="switch-tile-title">雙人派對</h2>
            <span class="switch-tile-tag">合作・對戰・積分</span>
          </button>
        </div>

        <div id="home-latest-record" class="switch-ticker"></div>
      </div>

      <!-- PAGE 2: SUB-MODE SCREEN (Switch style: 2 or 3 huge tiles only) -->
      <div
        id="submode-screen"
        class="screen setup-screen hidden"
      >
        <div class="switch-topbar">
          <div style="display:flex;align-items:center;gap:14px;">
            <button id="btn-submode-back" class="switch-back-btn">← 返回</button>
            <h2 id="submode-title" class="brand-title" style="font-size:clamp(20px,2.6vw,30px);">選擇模式</h2>
          </div>
        </div>

        <div id="submode-grid" class="switch-tiles-row"></div>

        <div style="text-align:center;font-size:13px;color:var(--text-muted);font-weight:700;">
          點擊選擇要遊玩的模式
        </div>
      </div>

      <!-- PAGE 3: SETUP / READY SCREEN (Stage 1-16 or Versus P1/P2 or Challenge Ready) -->
      <div id="setup-screen" class="screen setup-screen hidden">
        <div class="switch-topbar">
          <div style="display:flex;align-items:center;gap:14px;">
            <button id="btn-back-home" class="switch-back-btn">← 返回</button>
            <h2 id="setup-title" class="brand-title" style="font-size:clamp(20px,2.6vw,30px);">準備開始</h2>
          </div>
        </div>

        <div id="challenge-ready-wrap" class="switch-ready-box hidden"></div>

        <div id="versus-players-wrap" class="hidden" style="margin-top:6px;"></div>

        <div id="stage-selector-wrap" class="hidden" style="margin:auto 0;">
          <div id="stage-grid" class="stage-grid"></div>
          <div id="stage-info-bar" class="switch-stage-info"></div>
        </div>

        <div class="home-footer">
          <button id="btn-setup-lb" class="switch-back-btn" style="font-size:13px;">🏆 查看排行榜</button>
          <div style="display:flex;gap:12px;align-items:center;">
            <button id="btn-demo-start" class="btn-secondary">🤖 無鏡頭試玩</button>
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
          <div id="stage-funny-dock" class="stage-funny-dock hidden"></div>

          <div class="hud-bottom">
            <div></div>
            <div id="pose-banner" class="pose-banner hidden">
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
  const enterLobby = () => {
    void beatEngine.ensureContext().then(() => {
      beatEngine.playStartCountdownBeep(true);
      void beatEngine.startThemeMusic();
    });
    document.getElementById('splash-screen')!.classList.add('hidden');
    document.getElementById('home-screen')!.classList.remove('hidden');
  };
  document.getElementById('splash-screen')!.addEventListener('click', enterLobby);

  document.getElementById('btn-open-lb')!.addEventListener('click', () => {
    lbTab = getFullMode();
    lbStageFilter = selectedStage;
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
    document.getElementById('home-screen')!.classList.add('hidden');
    document.getElementById('setup-screen')!.classList.add('hidden');
    document.getElementById('submode-screen')!.classList.remove('hidden');
    renderHomeSelectors();
  });

  document.getElementById('tab-duo')!.addEventListener('click', () => {
    playerMode = 'duo';
    document.getElementById('home-screen')!.classList.add('hidden');
    document.getElementById('setup-screen')!.classList.add('hidden');
    document.getElementById('submode-screen')!.classList.remove('hidden');
    renderHomeSelectors();
  });

  document.getElementById('btn-submode-back')!.addEventListener('click', () => {
    document.getElementById('submode-screen')!.classList.add('hidden');
    document.getElementById('home-screen')!.classList.remove('hidden');
    renderHomeLatestRecord();
  });

  document.getElementById('btn-back-home')!.addEventListener('click', () => {
    document.getElementById('setup-screen')!.classList.add('hidden');
    document.getElementById('submode-screen')!.classList.remove('hidden');
    renderHomeSelectors();
  });

  document.getElementById('btn-setup-lb')!.addEventListener('click', () => {
    lbTab = getFullMode();
    lbStageFilter = selectedStage;
    renderLeaderboardModal();
    document.getElementById('lb-modal')!.classList.remove('hidden');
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
    document.getElementById('submode-screen')!.classList.add('hidden');
    document.getElementById('setup-screen')!.classList.add('hidden');
    document.getElementById('home-screen')!.classList.remove('hidden');
    renderHomeLatestRecord();
    void beatEngine.startThemeMusic();
  });
}

function renderHomeLatestRecord(): void {
  const el = document.getElementById('home-latest-record');
  if (!el) return;
  const lb = loadLeaderboard();

  const soloBest = lb.soloChallenge[0];
  const duoBest = lb.duoChallenge[0];
  const vsBest = lb.duoVersus[0];

  let summaryText = '尚無破關紀錄 — 快來挑戰第一名！';
  if (soloBest) {
    summaryText = `🥇 單人最高：${soloBest.name}（Stage ${soloBest.maxStage}・${soloBest.score.toLocaleString()} 分）`;
  } else if (duoBest) {
    summaryText = `🥇 雙人最高：${duoBest.name}（Stage ${duoBest.maxStage}・${duoBest.score.toLocaleString()} 分）`;
  } else if (vsBest) {
    summaryText = `🥇 對戰王：${vsBest.name}（${vsBest.wins} 勝）`;
  }

  el.innerHTML = `
    <span style="font-weight:800;color:#fde047;">🏆 排行快報</span>
    <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${summaryText}</span>
    <span style="color:#22d3ee;font-weight:800;">查看榜單 →</span>
  `;

  el.onclick = () => {
    lbTab = homeTop3Tab;
    renderLeaderboardModal();
    document.getElementById('lb-modal')!.classList.remove('hidden');
  };
}

function renderHomeSelectors(): void {
  renderHomeLatestRecord();
  const submodeTitle = document.getElementById('submode-title');
  if (submodeTitle) {
    submodeTitle.textContent = playerMode === 'solo' ? '🧍 單人模式' : '👯 雙人派對';
  }

  const subGrid = document.getElementById('submode-grid')!;
  const subOptions: Array<{ id: SubMode; icon: string; title: string; tag: string; tone: string }> =
    playerMode === 'solo'
      ? [
          {
            id: 'challenge',
            icon: '🔥',
            title: '無盡挑戰',
            tag: '100 HP・闖關推進',
            tone: 'tile-gold',
          },
          {
            id: 'score',
            icon: '🎯',
            title: '關卡積分',
            tag: 'Stage 1～16・10 題衝分',
            tone: 'tile-solo',
          },
        ]
      : [
          {
            id: 'challenge',
            icon: '🤝',
            title: '合作挑戰',
            tag: '共同 100 HP・雙人闖關',
            tone: 'tile-solo',
          },
          {
            id: 'versus',
            icon: '⚔️',
            title: '雙人對戰',
            tag: '干擾互害・P1 vs P2',
            tone: 'tile-duo',
          },
          {
            id: 'score',
            icon: '🏆',
            title: '團隊積分',
            tag: 'Stage 1～16・合體衝分',
            tone: 'tile-gold',
          },
        ];

  subGrid.className = `switch-tiles-row ${subOptions.length === 3 ? 'switch-tiles-3' : 'switch-tiles-2'}`;
  subGrid.innerHTML = subOptions
    .map(
      (opt) => `
      <button class="switch-tile ${opt.tone}" data-sub="${opt.id}">
        <span class="switch-tile-icon">${opt.icon}</span>
        <h3 class="switch-tile-title">${opt.title}</h3>
        <span class="switch-tile-tag">${opt.tag}</span>
      </button>
    `,
    )
    .join('');

  subGrid.querySelectorAll<HTMLButtonElement>('[data-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      subMode = btn.dataset.sub as SubMode;
      document.getElementById('submode-screen')!.classList.add('hidden');
      document.getElementById('setup-screen')!.classList.remove('hidden');
      renderHomeSelectors();
    });
  });

  const setupTitle = document.getElementById('setup-title');
  const titleMap: Record<FullGameMode, string> = {
    'solo-challenge': '🔥 單人・無盡挑戰',
    'solo-score': '🎯 單人・關卡積分',
    'duo-challenge': '🤝 雙人・合作挑戰',
    'duo-versus': '⚔️ 雙人・對戰賽',
    'duo-score': '🏆 雙人・團隊積分',
  };
  if (setupTitle) {
    setupTitle.textContent = titleMap[getFullMode()];
  }

  // Challenge Ready Box (for Challenge modes)
  const challengeWrap = document.getElementById('challenge-ready-wrap')!;
  const isChallengeMode = subMode === 'challenge';
  challengeWrap.classList.toggle('hidden', !isChallengeMode);
  if (isChallengeMode) {
    const isSolo = playerMode === 'solo';
    challengeWrap.innerHTML = `
      <div style="font-size:48px;line-height:1;">${isSolo ? '🔥' : '🤝'}</div>
      <h3>${isSolo ? '準備好挑戰極限了嗎？' : '雙人默契大考驗！'}</h3>
      <p>${isSolo ? '100 HP 血量制，從 Stage 1 一路推進，每關 10 題' : '共同擁有 100 HP，雙人合作擺出姿勢，看看能撐到第幾關！'}</p>
      <div id="home-top3-card" class="home-top3-card" style="text-align:left;"></div>
    `;
  } else {
    challengeWrap.innerHTML = '';
  }

  // Duo Versus player name inputs & saved player win-rate picker
  const versusPlayersWrap = document.getElementById('versus-players-wrap')!;
  const isVersusSetup = playerMode === 'duo' && subMode === 'versus';
  versusPlayersWrap.classList.toggle('hidden', !isVersusSetup);
  if (isVersusSetup) {
    const savedPlayers = getVersusPlayers();
    const renderChips = (targetSide: 'p1' | 'p2') =>
      savedPlayers.length > 0
        ? `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">
            ${savedPlayers
              .slice(0, 6)
              .map(
                (p) =>
                  `<button type="button" class="lb-tab" data-pick-side="${targetSide}" data-pick-name="${p.name.replace(/"/g, '&quot;')}" style="font-size:11px;padding:3px 8px;">${p.name} (${getVersusWinRate(p)}%・${p.wins}勝${p.losses}敗)</button>`,
              )
              .join('')}
          </div>`
        : '';

    versusPlayersWrap.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="setting-card" style="padding:8px 12px;border-color:#38bdf8;">
          <label for="versus-p1-name" style="font-size:12px;font-weight:900;color:#38bdf8;">P1 左側玩家姓名</label>
          <input id="versus-p1-name" type="text" maxlength="16" value="${settings.lastVersusP1Name}" placeholder="輸入或點選下方玩家" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border-subtle);background:#0f172a;color:#fff;font-size:14px;" />
          ${renderChips('p1')}
        </div>
        <div class="setting-card" style="padding:8px 12px;border-color:#f472b6;">
          <label for="versus-p2-name" style="font-size:12px;font-weight:900;color:#f472b6;">P2 右側玩家姓名</label>
          <input id="versus-p2-name" type="text" maxlength="16" value="${settings.lastVersusP2Name}" placeholder="輸入或點選下方玩家" style="padding:6px 10px;border-radius:8px;border:1px solid var(--border-subtle);background:#0f172a;color:#fff;font-size:14px;" />
          ${renderChips('p2')}
        </div>
      </div>
    `;

    const p1Input = document.getElementById('versus-p1-name') as HTMLInputElement;
    const p2Input = document.getElementById('versus-p2-name') as HTMLInputElement;
    p1Input.addEventListener('input', () => {
      settings.lastVersusP1Name = p1Input.value.trim() || '玩家1';
      saveSettings(settings);
    });
    p2Input.addEventListener('input', () => {
      settings.lastVersusP2Name = p2Input.value.trim() || '玩家2';
      saveSettings(settings);
    });
    versusPlayersWrap.querySelectorAll<HTMLButtonElement>('[data-pick-side]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const side = btn.dataset.pickSide;
        const name = btn.dataset.pickName ?? '';
        if (side === 'p1') {
          p1Input.value = name;
          settings.lastVersusP1Name = name;
        } else {
          p2Input.value = name;
          settings.lastVersusP2Name = name;
        }
        saveSettings(settings);
      });
    });
  } else {
    versusPlayersWrap.innerHTML = '';
  }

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
          <div class="st-num">${isLocked ? '🔒' : cfg.stage}</div>
          <div class="st-bpm">${cfg.bpm} BPM</div>
        </button>
      `;
    }).join('');

    const infoBar = document.getElementById('stage-info-bar');
    if (infoBar) {
      const curCfg = STAGE_CONFIGS.find((c) => c.stage === selectedStage) ?? STAGE_CONFIGS[0];
      infoBar.innerHTML = `
        <span>🎮 Stage ${curCfg.stage}：${curCfg.title}</span>
        <span style="color:#38bdf8;">${curCfg.bpm} BPM・${curCfg.beatsPerWall} 拍・10 題</span>
      `;
    }

    stageGrid.querySelectorAll<HTMLButtonElement>('.stage-chip:not(.locked)').forEach((chip) => {
      chip.addEventListener('click', () => {
        selectedStage = Number(chip.dataset.stage);
        renderHomeSelectors();
      });
    });
  }

  renderHomeTop3();
}

function renderHomeTop3(): void {
  const card = document.getElementById('home-top3-card');
  if (!card) return;
  const lb = loadLeaderboard();
  const mode = getFullMode();
  const medals = ['🥇', '🥈', '🥉'];

  let itemsHtml = '';
  if (mode === 'solo-challenge' || mode === 'duo-challenge') {
    const rows = (mode === 'solo-challenge' ? lb.soloChallenge : lb.duoChallenge).slice(0, 3);
    itemsHtml = [0, 1, 2]
      .map((i) => {
        const r = rows[i];
        return r
          ? `<div class="top3-item rank-${i + 1}"><strong>${medals[i]} ${r.name}</strong><span>Stage ${r.maxStage}・${r.questionsCleared} 題 (${r.score.toLocaleString()})</span></div>`
          : `<div class="top3-item"><strong>${medals[i]} 虛位以待</strong><span style="color:var(--text-muted);">尚無紀錄</span></div>`;
      })
      .join('');
  } else if (mode === 'duo-versus') {
    const rows = lb.duoVersus.slice(0, 3);
    itemsHtml = [0, 1, 2]
      .map((i) => {
        const r = rows[i];
        return r
          ? `<div class="top3-item rank-${i + 1}"><strong>${medals[i]} ${r.name}</strong><span>${r.wins} 勝・剩 ${r.remainingHp} HP・干擾 ${r.sabotageHits}</span></div>`
          : `<div class="top3-item"><strong>${medals[i]} 虛位以待</strong><span style="color:var(--text-muted);">尚無紀錄</span></div>`;
      })
      .join('');
  } else {
    const source = mode === 'solo-score' ? lb.soloScore : lb.duoScore;
    const rows = source.filter((r) => r.stage === selectedStage).slice(0, 3);
    itemsHtml = [0, 1, 2]
      .map((i) => {
        const r = rows[i];
        return r
          ? `<div class="top3-item rank-${i + 1}"><strong>${medals[i]} ${r.name}</strong><span>${r.score.toLocaleString()} 分 (${r.rank}・${r.avgFitRate}%)</span></div>`
          : `<div class="top3-item"><strong>${medals[i]} 虛位以待</strong><span style="color:var(--text-muted);">Stage ${selectedStage} 尚無紀錄</span></div>`;
      })
      .join('');
  }

  const modeLabelMap: Record<FullGameMode, string> = {
    'solo-challenge': '單人・挑戰賽',
    'solo-score': `單人・積分賽 (S${selectedStage})`,
    'duo-challenge': '雙人・挑戰賽',
    'duo-versus': '雙人・對戰賽',
    'duo-score': `雙人・積分賽 (S${selectedStage})`,
  };

  card.innerHTML = `
    <div class="home-top3-header">
      <span>🏆 目前前三名 — ${modeLabelMap[mode]}</span>
      <button id="btn-home-open-lb" class="icon-btn" style="padding:4px 10px;font-size:12px;">📋 完整排行榜</button>
    </div>
    <div class="home-top3-list">${itemsHtml}</div>
  `;

  document.getElementById('btn-home-open-lb')!.addEventListener('click', () => {
    lbTab = mode;
    lbStageFilter = selectedStage;
    renderLeaderboardModal();
    document.getElementById('lb-modal')!.classList.remove('hidden');
  });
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
    const initRes = await visionSegmenter.init(
      videoEl,
      (msg) => {
        badge.textContent = msg;
      },
      settings.usePoseTracking,
    );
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
  document.getElementById('submode-screen')!.classList.add('hidden');
  document.getElementById('setup-screen')!.classList.add('hidden');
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
    {
      p1Name: settings.lastVersusP1Name,
      p2Name: settings.lastVersusP2Name,
    },
  );

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;

  const loop = (nowMs: number) => {
    if (!activeSession) return;
    if (!document.hidden) {
      activeSession.tick(ctx, canvas.width, canvas.height, null, nowMs);
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}

function stopActiveGame(): void {
  lastLeftHudKey = '';
  lastRightHudKey = '';
  lastCenterHudKey = '';
  if (activeStageShowcaseCleanup) {
    activeStageShowcaseCleanup();
    activeStageShowcaseCleanup = null;
  }
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (activeSession) {
    activeSession.dispose();
    activeSession = null;
  }
}

async function savePoseSnapshot(snap: PoseSnapshot, btn: HTMLButtonElement): Promise<void> {
  const safePose = snap.poseName.replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]/g, '_');
  const filename = `hole-in-the-wall_${safePose}_${Date.now()}.jpg`;
  try {
    const res = await fetch(snap.dataUrl);
    const blob = await res.blob();
    const file = new File([blob], filename, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: `Hole in the Wall - ${snap.poseName}`,
      });
      btn.textContent = '✅ 已開啟分享 / 儲存';
      return;
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = snap.dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  btn.textContent = '✅ 已下載照片';
}

function openFunnyLightbox(snap: PoseSnapshot): void {
  const existing = document.querySelector('.funny-lightbox');
  if (existing) existing.remove();
  const lb = document.createElement('div');
  lb.className = 'funny-lightbox';
  lb.innerHTML = `
    <div class="funny-lightbox-card">
      <img src="${snap.dataUrl}" alt="${snap.poseName}" />
      <div class="polaroid-stack-footer">
        <span class="polaroid-stack-badge">${snap.funnyBadge}</span>
        <span class="polaroid-stack-meta">${snap.poseName} ・ ${snap.grade} (${snap.fitRate.toFixed(0)}%)</span>
      </div>
      <div style="display:flex;gap:10px;justify-content:center;margin-top:2px;">
        <button type="button" class="btn-primary" data-save-snap style="padding:7px 16px;font-size:13px;">💾 儲存照片</button>
        <button type="button" class="btn-secondary" data-close-lb style="padding:7px 16px;font-size:13px;">✖ 關閉</button>
      </div>
    </div>
  `;
  const card = lb.querySelector('.funny-lightbox-card')!;
  card.addEventListener('click', (e) => e.stopPropagation());
  lb.querySelector('[data-save-snap]')!.addEventListener('click', (e) => {
    void savePoseSnapshot(snap, e.currentTarget as HTMLButtonElement);
  });
  lb.querySelector('[data-close-lb]')!.addEventListener('click', () => lb.remove());
  lb.addEventListener('click', () => lb.remove());
  document.body.appendChild(lb);
}

function mountFunnyShowcase(
  stackHost: HTMLElement,
  dockHost: HTMLElement,
  snaps: PoseSnapshot[],
  options: { compact?: boolean; title: string },
): () => void {
  if (snaps.length === 0) {
    stackHost.innerHTML = '';
    dockHost.innerHTML = '';
    dockHost.classList.add('hidden');
    return () => {};
  }

  const tilts = ['-3deg', '2.5deg', '-2deg', '3deg', '-1.5deg'];
  let timerId: number | null = null;
  let currentIdx = 0;
  let disposed = false;

  const showDock = () => {
    if (disposed) return;
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    stackHost.innerHTML = '';
    dockHost.classList.remove('hidden');
    dockHost.innerHTML = `
      <div class="funny-bottom-dock">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:12px;font-weight:900;color:#f472b6;">${options.title}</span>
          <span style="font-size:11px;color:#cbd5e1;font-weight:700;">👆 點擊任一張照片可放大重看</span>
        </div>
        <div class="funny-gallery-grid">
          ${snaps
            .map(
              (s, idx) => `
            <div class="polaroid-card" data-snap-idx="${idx}" style="--tilt:${tilts[idx % tilts.length]};">
              <img src="${s.dataUrl}" alt="${s.poseName}" />
              <div class="polaroid-badge">#${idx + 1} ${s.funnyBadge}</div>
              <div class="polaroid-meta"><span>${s.poseName}</span><span>${s.grade}</span></div>
            </div>
          `,
            )
            .join('')}
        </div>
      </div>
    `;
    dockHost.querySelectorAll<HTMLElement>('.polaroid-card').forEach((card) => {
      card.addEventListener('click', () => {
        const idx = Number(card.dataset.snapIdx ?? '0');
        if (snaps[idx]) openFunnyLightbox(snaps[idx]);
      });
    });
  };

  const renderStackAt = (idx: number) => {
    if (disposed) return;
    const cardsHtml = snaps
      .slice(0, idx + 1)
      .map(
        (s, i) => `
        <div class="polaroid-stack-card" style="--tilt:${tilts[i % tilts.length]};z-index:${i + 1};${i < idx ? 'animation:none;' : ''}">
          <img src="${s.dataUrl}" alt="${s.poseName}" />
          <div class="polaroid-stack-footer">
            <span class="polaroid-stack-badge">#${i + 1} ${s.funnyBadge}</span>
            <span class="polaroid-stack-meta">${s.poseName} ・ ${s.grade} (${s.fitRate.toFixed(0)}%)</span>
          </div>
        </div>
      `,
      )
      .join('');

    stackHost.innerHTML = `
      <div class="funny-showcase-wrap">
        <div class="funny-showcase-header">
          <span>${options.title}（第 ${idx + 1} / ${snaps.length} 張）</span>
          <button type="button" class="funny-skip-btn" data-skip-stack>全部展開 ⏭</button>
        </div>
        <div class="polaroid-stack-stage ${options.compact ? 'compact' : ''}">
          ${cardsHtml}
        </div>
        <div class="polaroid-timer-track">
          <div class="polaroid-timer-fill"></div>
        </div>
      </div>
    `;

    stackHost.querySelector('[data-skip-stack]')?.addEventListener('click', () => {
      showDock();
    });

    timerId = window.setTimeout(() => {
      if (disposed) return;
      if (currentIdx + 1 < snaps.length) {
        currentIdx += 1;
        renderStackAt(currentIdx);
      } else {
        showDock();
      }
    }, 3000);
  };

  dockHost.classList.add('hidden');
  dockHost.innerHTML = '';
  renderStackAt(0);

  return () => {
    disposed = true;
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    stackHost.innerHTML = '';
    dockHost.innerHTML = '';
    dockHost.classList.add('hidden');
  };
}

let lastLeftHudKey = '';
let lastRightHudKey = '';
let lastCenterHudKey = '';

function renderHud(snap: HudSnapshot): void {
  const leftEl = document.getElementById('hud-left')!;
  const centerEl = document.getElementById('hud-center')!;
  const rightEl = document.getElementById('hud-right')!;
  const judgeEl = document.getElementById('judgment-center')!;
  const skipBtn = document.getElementById('btn-skip-calib')!;

  const isCalib = snap.phase === 'calibrating';
  skipBtn.classList.toggle('hidden', !isCalib);
  if (isCalib && skipBtn.textContent !== '⏭ 略過站位') {
    skipBtn.textContent = '⏭ 略過站位';
  }

  if (snap.phase === 'calibrating' || snap.phase === 'stage_break') {
    if (lastLeftHudKey !== 'hidden') {
      lastLeftHudKey = 'hidden';
      leftEl.classList.remove('ki-lvl-1', 'ki-lvl-2', 'ki-lvl-3');
      leftEl.classList.add('hidden');
    }
    if (lastRightHudKey !== 'hidden') {
      lastRightHudKey = 'hidden';
      rightEl.classList.remove('ki-lvl-1', 'ki-lvl-2', 'ki-lvl-3');
      rightEl.classList.add('hidden');
    }
  } else if (snap.mode === 'duo-versus' && snap.p2) {
    const kiClass = (e: number) => (e >= 70 ? 'ki-lvl-3' : e >= 35 ? 'ki-lvl-2' : 'ki-lvl-1');
    const leftKey = `dv_${snap.p1.hp}_${snap.p1.maxHp}_${snap.p1.sabotageEnergy}_${snap.p1.score}`;
    if (leftKey !== lastLeftHudKey) {
      lastLeftHudKey = leftKey;
      leftEl.classList.remove('hidden', 'ki-lvl-1', 'ki-lvl-2', 'ki-lvl-3');
      leftEl.classList.add(kiClass(snap.p1.sabotageEnergy));
      const p1HpPct = Math.max(0, Math.min(100, (snap.p1.hp / Math.max(1, snap.p1.maxHp)) * 100));
      const readyTag = snap.p1.sabotageEnergy >= 70 ? '<span class="arcade-ready-pill">⚡ MAX 即將發射!</span>' : '';
      leftEl.innerHTML = `
        <div style="font-size:12px;font-weight:800;color:#38bdf8;">${snap.p1Name || 'P1'} (左側)・${snap.p1.hp} / ${snap.p1.maxHp} HP${readyTag}</div>
        <div class="hp-bar-wrap"><div class="hp-bar-fill ${p1HpPct <= 30 ? 'low' : ''}" style="width:${p1HpPct}%"></div></div>
        <div class="sabotage-bar-wrap"><div class="sabotage-bar-fill" style="width:${snap.p1.sabotageEnergy}%"></div></div>
        <div class="hud-mono" style="font-size:12px;margin-top:2px;">干擾充能 ${snap.p1.sabotageEnergy}%・${snap.p1.score.toLocaleString()}</div>
      `;
    }
    const rightKey = `dv2_${snap.p2.hp}_${snap.p2.maxHp}_${snap.p2.sabotageEnergy}_${snap.p2.score}`;
    if (rightKey !== lastRightHudKey) {
      lastRightHudKey = rightKey;
      rightEl.classList.remove('hidden', 'ki-lvl-1', 'ki-lvl-2', 'ki-lvl-3');
      rightEl.classList.add(kiClass(snap.p2.sabotageEnergy));
      const p2HpPct = Math.max(0, Math.min(100, (snap.p2.hp / Math.max(1, snap.p2.maxHp)) * 100));
      const readyTag = snap.p2.sabotageEnergy >= 70 ? '<span class="arcade-ready-pill">⚡ MAX 即將發射!</span>' : '';
      rightEl.innerHTML = `
        <div style="font-size:12px;font-weight:800;color:#f472b6;">${snap.p2Name || 'P2'} (右側)・${snap.p2.hp} / ${snap.p2.maxHp} HP${readyTag}</div>
        <div class="hp-bar-wrap"><div class="hp-bar-fill ${p2HpPct <= 30 ? 'low' : ''}" style="width:${p2HpPct}%"></div></div>
        <div class="sabotage-bar-wrap"><div class="sabotage-bar-fill" style="width:${snap.p2.sabotageEnergy}%"></div></div>
        <div class="hud-mono" style="font-size:12px;margin-top:2px;">干擾充能 ${snap.p2.sabotageEnergy}%・${snap.p2.score.toLocaleString()}</div>
      `;
    }
  } else {
    const showHp = snap.mode.endsWith('-challenge');
    const leftKey = `s_${snap.p1.score}_${snap.p1.combo}_${showHp ? snap.p1.hp : -1}`;
    if (leftKey !== lastLeftHudKey) {
      lastLeftHudKey = leftKey;
      leftEl.classList.remove('hidden', 'ki-lvl-1', 'ki-lvl-2', 'ki-lvl-3');
      leftEl.innerHTML = `
        <div class="hud-mono hud-score">${snap.p1.score.toLocaleString()}</div>
        ${
          snap.p1.combo >= 2
            ? `<div class="hud-mono hud-combo">${snap.p1.combo} COMBO (${getComboMultiplier(snap.p1.combo).toFixed(1)}x)</div>`
            : ''
        }
        ${
          showHp
            ? `<div class="hp-bar-wrap"><div class="hp-bar-fill ${snap.p1.hp <= 30 ? 'low' : ''}" style="width:${snap.p1.hp}%"></div></div>
               <div class="hud-mono" style="font-size:11px;margin-top:2px;">HP ${snap.p1.hp} / ${snap.p1.maxHp}</div>`
            : ''
        }
      `;
    }
    if (lastRightHudKey !== 'hidden') {
      lastRightHudKey = 'hidden';
      rightEl.classList.add('hidden');
      rightEl.innerHTML = '';
    }
  }

  // Center warnings, flashy sabotage attack banner & host subtitles
  const centerItems: string[] = [];
  if (snap.sabotageBanner) {
    const p1Atk = snap.sabotageBanner.attacker === 'P1';
    centerItems.push(`
      <div class="sabotage-attack-banner">
        <div class="sab-title">⚡ <span style="color:${p1Atk ? '#38bdf8' : '#f472b6'}">${snap.sabotageBanner.attacker}</span> 干擾 ➔ <span style="color:${p1Atk ? '#f472b6' : '#38bdf8'}">${snap.sabotageBanner.target}</span>！</div>
        <div class="sab-sub">${snap.sabotageBanner.effectLabel}</div>
      </div>
    `);
  }
  if (snap.hostSubtitle) {
    centerItems.push(
      `<div class="hud-box" style="border-color:var(--gold);background:rgba(15,23,42,0.92);font-size:15px;font-weight:900;color:#fde047;">🎙️ ${snap.hostSubtitle}</div>`,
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
  const centerHtml = centerItems.join('');
  if (centerHtml !== lastCenterHudKey) {
    lastCenterHudKey = centerHtml;
    centerEl.innerHTML = centerHtml;
  }

  // Hide bottom-center pose text banner during gameplay & calibration
  const poseBannerEl = document.getElementById('pose-banner')!;
  poseBannerEl.classList.add('hidden');

  // Countdown, Stage Break, or Judgment popup (shorten in faster later stages so it doesn't block the next hole)
  const now = performance.now();
  const judgeDisplayMs = snap.stageCfg.stage >= 10 ? 520 : snap.stageCfg.stage >= 6 ? 640 : 780;
  let nextJudgeKey: string = snap.phase;
  if (snap.phase === 'stage_break') {
    nextJudgeKey = `break_${snap.stageCfg.stage}`;
  } else if (snap.phase === 'wall_countdown') {
    nextJudgeKey = 'wall_countdown';
  } else if (snap.lastJudgmentP1 && now - snap.lastJudgmentP1.atMs < judgeDisplayMs) {
    nextJudgeKey = `judge_${snap.lastJudgmentP1.atMs}`;
  } else {
    nextJudgeKey = 'empty';
  }

  if (nextJudgeKey !== lastJudgeRenderKey) {
    lastJudgeRenderKey = nextJudgeKey;
    if (activeStageShowcaseCleanup) {
      activeStageShowcaseCleanup();
      activeStageShowcaseCleanup = null;
    }
    const stageDockEl = document.getElementById('stage-funny-dock');
    if (stageDockEl && snap.phase !== 'stage_break') {
      stageDockEl.classList.add('hidden');
      stageDockEl.innerHTML = '';
    }

    judgeEl.style.width = '';
    if (snap.phase === 'stage_break') {
      const snaps = snap.stageTopSnapshots;
      judgeEl.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;">
          <div class="hud-box" style="padding:10px 20px;border-color:var(--gold);background:rgba(15,23,42,0.92);">
            <div style="font-size:17px;font-weight:900;color:var(--green);">🎉 上一關通過！休息一下</div>
            <div style="font-size:22px;font-weight:900;color:var(--gold);margin-top:2px;">即將進入 ${snap.stageCfg.title}</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">將手伸向右側圓框保持碰觸 3 秒即可進入下一關</div>
          </div>
          <div id="stage-funny-stack"></div>
        </div>
      `;
      const stackHost = document.getElementById('stage-funny-stack');
      if (stackHost && stageDockEl && snaps.length > 0) {
        activeStageShowcaseCleanup = mountFunnyShowcase(stackHost, stageDockEl, snaps, {
          compact: true,
          title: `📸 本關最爆笑 Top ${snaps.length} 瞬間`,
        });
      }
    } else if (snap.phase === 'wall_countdown') {
      judgeEl.innerHTML = '';
    } else if (snap.lastJudgmentP1 && now - snap.lastJudgmentP1.atMs < judgeDisplayMs) {
      if (snap.mode === 'duo-versus' && snap.lastJudgmentP2) {
        const p1 = snap.lastJudgmentP1;
        const p2 = snap.lastJudgmentP2;
        judgeEl.style.width = '100%';
        judgeEl.innerHTML = `
          <div style="display:grid;grid-template-columns:1fr 1fr;width:100%;align-items:start;" class="grade-pop">
            <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;">
              <div style="font-size:14px;font-weight:900;color:#38bdf8;">P1 (${p1.fitRate.toFixed(0)}%)</div>
              <div class="grade-text grade-${p1.grade}" style="font-size:36px;">${p1.grade}</div>
              ${p1.combo >= 2 ? `<div class="ddr-combo ${p1.combo >= 5 ? 'fever' : ''}" style="font-size:26px;"><span class="ddr-num">${p1.combo}</span><span class="ddr-label">combo</span></div>` : ''}
            </div>
            <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;">
              <div style="font-size:14px;font-weight:900;color:#f472b6;">P2 (${p2.fitRate.toFixed(0)}%)</div>
              <div class="grade-text grade-${p2.grade}" style="font-size:36px;">${p2.grade}</div>
              ${p2.combo >= 2 ? `<div class="ddr-combo ${p2.combo >= 5 ? 'fever' : ''}" style="font-size:26px;"><span class="ddr-num">${p2.combo}</span><span class="ddr-label">combo</span></div>` : ''}
            </div>
          </div>
        `;
      } else {
        const j = snap.lastJudgmentP1;
        const mult = getComboMultiplier(j.combo).toFixed(1);
        const comboBanner =
          j.grade !== 'MISS' && j.combo >= 2
            ? `<div class="ddr-combo ${j.combo >= 5 ? 'fever' : ''}"><span class="ddr-num">${j.combo}</span><span class="ddr-label">combo</span>${
                j.combo >= 5 ? `<span class="ddr-mult">×${mult}</span>` : ''
              }</div>`
            : '';
        judgeEl.innerHTML = `
          <div class="grade-pop">
            <div class="grade-text grade-${j.grade}">${j.grade}${j.grade === 'PERFECT' ? '!!' : ''}</div>
            ${comboBanner}
            <div class="hud-mono" style="font-size:17px;color:#fff;text-shadow:0 2px 10px #000;margin-top:2px;">
              FIT ${j.fitRate.toFixed(1)}% ${j.pts > 0 ? `+${j.pts.toLocaleString()}` : ''}
            </div>
          </div>
        `;
      }
    } else {
      judgeEl.innerHTML = '';
    }
  }
}

function renderResultsModal(res: GameSessionResult): void {
  if (activeResultShowcaseCleanup) {
    activeResultShowcaseCleanup();
    activeResultShowcaseCleanup = null;
  }
  const modal = document.getElementById('results-modal')!;
  const isDuo = res.mode.startsWith('duo-');
  const isVersus = res.mode === 'duo-versus' && !!res.p1Stats && !!res.p2Stats;
  const defaultName = isDuo ? settings.lastDuoName : settings.lastSoloName;
  const stageCfg = getStageConfig(res.stage);

  let versusSummaryHtml = '';
  if (isVersus && res.p1Stats && res.p2Stats) {
    const p1Name = res.p1Name || settings.lastVersusP1Name || '玩家1';
    const p2Name = res.p2Name || settings.lastVersusP2Name || '玩家2';
    const { p1: p1Prof, p2: p2Prof } = recordVersusMatch(
      p1Name,
      p2Name,
      res.winner ?? 'DRAW',
      res.p1Stats,
      res.p2Stats,
    );
    const p1WinRate = getVersusWinRate(p1Prof);
    const p2WinRate = getVersusWinRate(p2Prof);
    const badgeFor = (side: 'P1' | 'P2') =>
      res.winner === 'DRAW'
        ? '<span class="pill-badge" style="background:rgba(251,191,36,0.2);color:#fde047;">🤝 平手</span>'
        : res.winner === side
          ? '<span class="pill-badge" style="background:rgba(34,197,94,0.22);color:#4ade80;">🏆 勝出 WIN</span>'
          : '<span class="pill-badge" style="background:rgba(239,68,68,0.18);color:#fca5a5;">💥 敗北 LOSE</span>';

    versusSummaryHtml = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="setting-card" style="border-color:${res.winner === 'P1' ? '#fde047' : '#38bdf8'};gap:4px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="color:#38bdf8;font-size:16px;">${p1Name} (P1)</strong>
            ${badgeFor('P1')}
          </div>
          <div class="hud-mono" style="font-size:20px;color:#fde047;">勝率 ${p1WinRate}% <span style="font-size:12px;color:#cbd5e1;">(${p1Prof.wins}勝 ${p1Prof.losses}敗 ${p1Prof.draws}和 / 共${p1Prof.matches}場)</span></div>
          <div style="font-size:12px;color:#e2e8f0;">本場剩餘 <strong>${res.p1Stats.hp} HP</strong>・得分 <strong>${res.p1Stats.score.toLocaleString()}</strong>・干擾 <strong>${res.p1Stats.sabotageHits}</strong> 次</div>
        </div>
        <div class="setting-card" style="border-color:${res.winner === 'P2' ? '#fde047' : '#f472b6'};gap:4px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="color:#f472b6;font-size:16px;">${p2Name} (P2)</strong>
            ${badgeFor('P2')}
          </div>
          <div class="hud-mono" style="font-size:20px;color:#fde047;">勝率 ${p2WinRate}% <span style="font-size:12px;color:#cbd5e1;">(${p2Prof.wins}勝 ${p2Prof.losses}敗 ${p2Prof.draws}和 / 共${p2Prof.matches}場)</span></div>
          <div style="font-size:12px;color:#e2e8f0;">本場剩餘 <strong>${res.p2Stats.hp} HP</strong>・得分 <strong>${res.p2Stats.score.toLocaleString()}</strong>・干擾 <strong>${res.p2Stats.sabotageHits}</strong> 次</div>
        </div>
      </div>
    `;
  }

  modal.innerHTML = `
    ${
      res.topSnapshots && res.topSnapshots.length > 0
        ? `<div id="result-funny-stack"></div>`
        : ''
    }

    <div style="display:flex;justify-content:space-between;align-items:center;">
      <h2 style="margin:0;font-size:22px;">🎉 結算成績單 — ${stageCfg.title}</h2>
      <span id="new-record-slot"></span>
    </div>

    ${
      isVersus
        ? versusSummaryHtml
        : `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;">
            <div class="setting-card" style="padding:8px 10px;gap:2px;">
              <span style="color:var(--text-muted);font-size:11px;">總評級 RANK</span>
              <strong class="hud-mono" style="font-size:26px;color:var(--gold);">${res.rank}</strong>
            </div>
            <div class="setting-card" style="padding:8px 10px;gap:2px;">
              <span style="color:var(--text-muted);font-size:11px;">總分 SCORE</span>
              <strong class="hud-mono" style="font-size:22px;">${res.score.toLocaleString()}</strong>
            </div>
            <div class="setting-card" style="padding:8px 10px;gap:2px;">
              <span style="color:var(--text-muted);font-size:11px;">平均吻合度 FIT</span>
              <strong class="hud-mono" style="font-size:22px;color:var(--green);">${res.avgFitRate.toFixed(1)}%</strong>
            </div>
            <div class="setting-card" style="padding:8px 10px;gap:2px;">
              <span style="color:var(--text-muted);font-size:11px;">最高連擊 / 進度</span>
              <strong class="hud-mono" style="font-size:16px;">${res.maxCombo} Combo・S${res.highestStageReached} (${res.questionsCleared}題)</strong>
            </div>
          </div>`
    }

    ${
      res.unlockedNextStage
        ? `<div class="pill-badge" style="align-self:flex-start;">🔓 已達成 B 級以上！解鎖 Stage ${res.unlockedNextStage}</div>`
        : ''
    }

    ${
      isVersus
        ? `<div class="pill-badge" style="align-self:flex-start;background:rgba(34,197,94,0.18);color:#4ade80;">✅ 雙方個人勝率與對戰紀錄已自動更新</div>`
        : `<div class="setting-card" style="flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:10px;">
              <label for="lb-name-input"><strong>${isDuo ? '隊伍名稱' : '玩家暱稱'}：</strong></label>
              <input id="lb-name-input" type="text" maxlength="20" value="${defaultName}" style="padding:8px 12px;border-radius:8px;border:1px solid var(--border-subtle);background:#0f172a;color:#fff;font-size:14px;" />
            </div>
            <button id="btn-save-score" class="btn-primary" style="padding:9px 18px;font-size:14px;">💾 儲存至排行榜</button>
          </div>`
    }

    <div style="display:flex;gap:10px;justify-content:flex-end;">
      <button id="btn-res-home" class="btn-secondary">🏠 回首頁</button>
      <button id="btn-res-retry" class="btn-secondary">🔄 再玩一次</button>
      ${
        res.unlockedNextStage
          ? `<button id="btn-res-next" class="btn-primary">▶ 挑戰 Stage ${res.unlockedNextStage}</button>`
          : ''
      }
    </div>

    ${
      res.topSnapshots && res.topSnapshots.length > 0
        ? `<div id="result-funny-dock" class="hidden" style="margin-top:auto;"></div>`
        : ''
    }
  `;

  modal.classList.remove('hidden');
  modal.scrollTop = 0;

  if (res.topSnapshots && res.topSnapshots.length > 0) {
    const stackHost = document.getElementById('result-funny-stack');
    const dockHost = document.getElementById('result-funny-dock');
    if (stackHost && dockHost) {
      activeResultShowcaseCleanup = mountFunnyShowcase(stackHost, dockHost, res.topSnapshots, {
        compact: window.innerHeight <= 520,
        title: `🎬 本場最爆笑 Top ${res.topSnapshots.length} 姿勢精選`,
      });
    }
  }

  const saveScoreBtn = document.getElementById('btn-save-score');
  if (saveScoreBtn) {
    saveScoreBtn.addEventListener('click', (e) => {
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
  }

  const closeResultsModal = () => {
    if (activeResultShowcaseCleanup) {
      activeResultShowcaseCleanup();
      activeResultShowcaseCleanup = null;
    }
    modal.classList.add('hidden');
  };

  document.getElementById('btn-res-home')!.addEventListener('click', () => {
    closeResultsModal();
    document.body.classList.remove('is-playing');
    document.getElementById('game-screen')!.classList.add('hidden');
    document.getElementById('submode-screen')!.classList.add('hidden');
    document.getElementById('setup-screen')!.classList.add('hidden');
    document.getElementById('home-screen')!.classList.remove('hidden');
    renderHomeLatestRecord();
    void beatEngine.startThemeMusic();
  });

  document.getElementById('btn-res-retry')!.addEventListener('click', () => {
    closeResultsModal();
    void startGameFlow(visionSegmenter.isDemoMode());
  });

  const nextBtn = document.getElementById('btn-res-next');
  if (nextBtn && lastResult?.unlockedNextStage) {
    nextBtn.addEventListener('click', () => {
      selectedStage = lastResult!.unlockedNextStage!;
      closeResultsModal();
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
    const players = getVersusPlayers();
    bodyHtml = `
      <div style="font-size:13px;font-weight:900;color:#fde047;margin-bottom:4px;">⚔️ 玩家個人勝率排行榜</div>
      <table class="lb-table" style="margin-bottom:14px;">
        <thead><tr><th>名次</th><th>玩家姓名</th><th>勝率</th><th>勝 / 敗 / 和</th><th>總場數</th><th>累積干擾</th></tr></thead>
        <tbody>
          ${
            players.slice(0, 10).map((p, i) => `
              <tr class="medal-${i + 1}">
                <td>#${i + 1}</td><td><strong>${p.name}</strong></td><td class="hud-mono" style="color:var(--gold);">${getVersusWinRate(p)}%</td><td>${p.wins}勝 ${p.losses}敗 ${p.draws}和</td><td>${p.matches} 場</td><td>${p.totalSabotageHits}</td>
              </tr>
            `).join('') || '<tr><td colspan="6" style="color:var(--text-muted);">尚無玩家對戰勝率紀錄</td></tr>'
          }
        </tbody>
      </table>
      <div style="font-size:13px;font-weight:900;color:#38bdf8;margin-bottom:4px;">📜 最近對戰場次紀錄</div>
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
            { id: 'dominance', label: '16關總分制霸榜' },
          ]
        : [
            { id: 'stage', label: '各關 Top 10' },
            { id: 'dominance', label: '16關總分制霸榜' },
          ];

    let rowsHtml = '';
    if (lbSubView === 'dominance') {
      const dom = getTotalDominanceBoard(source);
      rowsHtml = `
        <table class="lb-table">
          <thead><tr><th>名次</th><th>名稱</th><th>通關數</th><th>16關總分制霸</th></tr></thead>
          <tbody>
            ${
              dom.map((r, i) => `
                <tr class="medal-${i + 1}"><td>#${i + 1}</td><td>${r.name}</td><td>${r.stagesCleared} / ${TOTAL_STAGES}</td><td class="hud-mono">${r.totalScore.toLocaleString()}</td></tr>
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
          ${Array.from({ length: TOTAL_STAGES }, (_, idx) => idx + 1)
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
      <div style="display:flex;gap:8px;">
        <button id="btn-set-fullscreen" class="icon-btn">⛶ 切換全螢幕</button>
        <button id="btn-set-lb" class="icon-btn">🏆 排行榜</button>
        <button id="btn-set-close" class="icon-btn">✖ 關閉</button>
      </div>
    </div>

    <div class="settings-grid">
      <div class="setting-card">
        <strong>🎵 BGM 音樂音量 (<span id="set-bgm-vol-label">${Math.round(settings.bgmVolume * 100)}</span>%)</strong>
        <input id="set-bgm-vol" type="range" min="0" max="100" value="${Math.round(settings.bgmVolume * 100)}" />
        <label><input id="set-bgm-mute" type="checkbox" ${settings.bgmMuted ? 'checked' : ''} /> 靜音 BGM</label>
      </div>

      <div class="setting-card">
        <strong>🔊 SFX 音效音量 (<span id="set-sfx-vol-label">${Math.round(settings.sfxVolume * 100)}</span>%)</strong>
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
        <label><input id="set-unlock-all" type="checkbox" ${settings.unlockAllStages ? 'checked' : ''} /> 🔓 一鍵解鎖全部關卡 (Stage 1～16)</label>
      </div>

      <div class="setting-card">
        <strong>🦴 骨架追蹤與空間模式</strong>
        <label><input id="set-pose-tracking" type="checkbox" ${settings.usePoseTracking ? 'checked' : ''} /> 啟用骨架追蹤 (忽略沙發與後方路人)</label>
        <label><input id="set-small-room" type="checkbox" ${settings.smallRoomMode ? 'checked' : ''} /> 🛋️ 小客廳模式 (免拍到腳掌，預設關閉)</label>
        <span style="font-size:11px;color:var(--text-muted);">小客廳模式開啟後只須上半身入鏡，牆洞下半身會自動放寬敞開。</span>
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

  document.getElementById('btn-set-fullscreen')!.addEventListener('click', () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      requestBrowserFullscreen();
    }
  });

  document.getElementById('btn-set-lb')!.addEventListener('click', () => {
    modal.classList.add('hidden');
    renderLeaderboardModal();
    document.getElementById('lb-modal')!.classList.remove('hidden');
  });

  document.getElementById('btn-set-close')!.addEventListener('click', () => {
    modal.classList.add('hidden');
    renderHomeSelectors();
  });

  document.getElementById('set-bgm-vol')!.addEventListener('input', (e) => {
    const val = Number((e.target as HTMLInputElement).value);
    settings.bgmVolume = val / 100;
    const lbl = document.getElementById('set-bgm-vol-label');
    if (lbl) lbl.textContent = String(val);
    saveSettings(settings);
    syncAudioButtons();
  });

  document.getElementById('set-sfx-vol')!.addEventListener('input', (e) => {
    const val = Number((e.target as HTMLInputElement).value);
    settings.sfxVolume = val / 100;
    const lbl = document.getElementById('set-sfx-vol-label');
    if (lbl) lbl.textContent = String(val);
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

  document.getElementById('set-pose-tracking')!.addEventListener('change', (e) => {
    settings.usePoseTracking = (e.target as HTMLInputElement).checked;
    saveSettings(settings);
    if (visionSegmenter.isReady() && !visionSegmenter.isDemoMode()) {
      visionSegmenter.dispose();
      cameraInitStarted = false;
    }
  });

  document.getElementById('set-small-room')!.addEventListener('change', (e) => {
    settings.smallRoomMode = (e.target as HTMLInputElement).checked;
    saveSettings(settings);
    activeSession?.updateSettings(settings);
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
