import { FullGameMode, GameSessionResult, RankGrade } from '../types/game';

const LB_KEY = 'hitw_party_leaderboard_v1';

export interface ChallengeRecord {
  id: string;
  name: string;
  maxStage: number;
  questionsCleared: number;
  score: number;
  date: string;
}

export interface ScoreRecord {
  id: string;
  name: string;
  stage: number;
  score: number;
  maxCombo: number;
  avgFitRate: number;
  rank: RankGrade;
  date: string;
}

export interface VersusRecord {
  id: string;
  name: string;
  wins: number;
  sabotageHits: number;
  orbSabotageHits: number;
  remainingHp: number;
  date: string;
}

export interface LeaderboardData {
  soloChallenge: ChallengeRecord[];
  soloScore: ScoreRecord[];
  duoChallenge: ChallengeRecord[];
  duoVersus: VersusRecord[];
  duoScore: ScoreRecord[];
}

function emptyLeaderboard(): LeaderboardData {
  return {
    soloChallenge: [],
    soloScore: [],
    duoChallenge: [],
    duoVersus: [],
    duoScore: [],
  };
}

export function loadLeaderboard(): LeaderboardData {
  try {
    const raw = localStorage.getItem(LB_KEY);
    if (!raw) return emptyLeaderboard();
    const parsed = JSON.parse(raw);
    return { ...emptyLeaderboard(), ...parsed };
  } catch {
    return emptyLeaderboard();
  }
}

export function saveLeaderboard(data: LeaderboardData): void {
  try {
    localStorage.setItem(LB_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export function clearLeaderboard(): void {
  saveLeaderboard(emptyLeaderboard());
}

export function exportLeaderboardJson(): string {
  return JSON.stringify(loadLeaderboard(), null, 2);
}

export function importLeaderboardJson(jsonStr: string): boolean {
  try {
    const parsed = JSON.parse(jsonStr);
    if (
      typeof parsed !== 'object' ||
      !parsed ||
      !Array.isArray(parsed.soloChallenge) ||
      !Array.isArray(parsed.soloScore)
    ) {
      return false;
    }
    saveLeaderboard({ ...emptyLeaderboard(), ...parsed });
    return true;
  } catch {
    return false;
  }
}

function makeId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Inserts a game result into the appropriate leaderboard bucket and returns
 * true if it made Top 10 (NEW RECORD!).
 */
export function recordSessionToLeaderboard(
  name: string,
  result: GameSessionResult,
): boolean {
  const lb = loadLeaderboard();
  const cleanName = name.trim() || (result.mode.startsWith('duo') ? 'P1 & P2' : '玩家1');
  const date = new Date().toISOString().slice(0, 10);
  const mode: FullGameMode = result.mode;

  if (mode === 'solo-challenge' || mode === 'duo-challenge') {
    const bucket = mode === 'solo-challenge' ? lb.soloChallenge : lb.duoChallenge;
    const entry: ChallengeRecord = {
      id: makeId(),
      name: cleanName,
      maxStage: result.highestStageReached,
      questionsCleared: result.questionsCleared,
      score: result.score,
      date,
    };
    bucket.push(entry);
    bucket.sort(
      (a, b) =>
        b.maxStage - a.maxStage ||
        b.questionsCleared - a.questionsCleared ||
        b.score - a.score,
    );
    const trimmed = bucket.slice(0, 30);
    if (mode === 'solo-challenge') lb.soloChallenge = trimmed;
    else lb.duoChallenge = trimmed;
    saveLeaderboard(lb);
    const rankIdx = trimmed.findIndex((r) => r.id === entry.id);
    return rankIdx >= 0 && rankIdx < 10;
  }

  if (mode === 'solo-score' || mode === 'duo-score') {
    const bucket = mode === 'solo-score' ? lb.soloScore : lb.duoScore;
    const entry: ScoreRecord = {
      id: makeId(),
      name: cleanName,
      stage: result.stage,
      score: result.score,
      maxCombo: result.maxCombo,
      avgFitRate: Number(result.avgFitRate.toFixed(1)),
      rank: result.rank,
      date,
    };
    bucket.push(entry);
    bucket.sort((a, b) => b.score - a.score || b.avgFitRate - a.avgFitRate);
    // Keep top 20 per stage
    const stageEntries = bucket.filter((r) => r.stage === result.stage);
    const otherEntries = bucket.filter((r) => r.stage !== result.stage);
    const keptStage = stageEntries.slice(0, 20);
    const combined = [...otherEntries, ...keptStage];
    if (mode === 'solo-score') lb.soloScore = combined;
    else lb.duoScore = combined;
    saveLeaderboard(lb);
    const rankIdx = keptStage.findIndex((r) => r.id === entry.id);
    return rankIdx >= 0 && rankIdx < 10;
  }

  // duo-versus
  const p1 = result.p1Stats;
  const p2 = result.p2Stats;
  const winnerLabel =
    result.winner === 'P1'
      ? `${cleanName} (P1勝)`
      : result.winner === 'P2'
        ? `${cleanName} (P2勝)`
        : `${cleanName} (平手)`;
  const totalSabotage = (p1?.sabotageHits ?? 0) + (p2?.sabotageHits ?? 0);
  const totalOrbSabotage = (p1?.orbSabotageHits ?? 0) + (p2?.orbSabotageHits ?? 0);
  const bestHp = Math.max(p1?.hp ?? 0, p2?.hp ?? 0);

  const entry: VersusRecord = {
    id: makeId(),
    name: winnerLabel,
    wins: result.winner === 'DRAW' ? 0 : 1,
    sabotageHits: totalSabotage,
    orbSabotageHits: totalOrbSabotage,
    remainingHp: bestHp,
    date,
  };
  lb.duoVersus.push(entry);
  lb.duoVersus.sort(
    (a, b) =>
      b.wins - a.wins ||
      b.remainingHp - a.remainingHp ||
      b.sabotageHits - a.sabotageHits,
  );
  lb.duoVersus = lb.duoVersus.slice(0, 30);
  saveLeaderboard(lb);
  const rankIdx = lb.duoVersus.findIndex((r) => r.id === entry.id);
  return rankIdx >= 0 && rankIdx < 10;
}

/**
 * Computes 8-stage total dominance leaderboard (sum of each player's best score per stage 1..8).
 */
export function getTotalDominanceBoard(
  records: ScoreRecord[],
): Array<{ name: string; totalScore: number; stagesCleared: number }> {
  const byPlayer = new Map<string, Map<number, number>>();
  for (const r of records) {
    if (!byPlayer.has(r.name)) byPlayer.set(r.name, new Map());
    const stMap = byPlayer.get(r.name)!;
    const prev = stMap.get(r.stage) ?? 0;
    if (r.score > prev) stMap.set(r.stage, r.score);
  }
  const rows: Array<{ name: string; totalScore: number; stagesCleared: number }> = [];
  for (const [name, stMap] of byPlayer.entries()) {
    let totalScore = 0;
    for (const sc of stMap.values()) totalScore += sc;
    rows.push({ name, totalScore, stagesCleared: stMap.size });
  }
  rows.sort((a, b) => b.totalScore - a.totalScore || b.stagesCleared - a.stagesCleared);
  return rows.slice(0, 10);
}
