import {
  DEFAULT_SCORING_CONFIG,
  LeaderboardEntry,
  ParticipantRecord,
  ScoringConfig,
} from '../types.js';

export interface ScoreCalculationInput {
  estimate: number;
  actual: number;
  responseTimeMs: number;
  timeLimitSeconds: number;
  scoringConfig?: Partial<ScoringConfig>;
}

export interface ScoreCalculationResult {
  absDiff: number;
  baseScore: number;
  speedBonus: number;
  exactBonus: number;
  totalScore: number;
}

export function normalizeScoringConfig(raw?: Partial<ScoringConfig> | string | null): ScoringConfig {
  let parsed: Partial<ScoringConfig> = {};
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw) as Partial<ScoringConfig>;
    } catch {
      parsed = {};
    }
  } else if (raw && typeof raw === 'object') {
    parsed = raw;
  }

  return {
    ...DEFAULT_SCORING_CONFIG,
    ...parsed,
    tiers: parsed.tiers && parsed.tiers.length > 0 ? parsed.tiers : DEFAULT_SCORING_CONFIG.tiers,
  };
}

/**
 * Computes points awarded for a single estimation submission.
 * Supports:
 *  - linear: maxPoints * max(0, 1 - diff / maxError)
 *  - exponential: maxPoints * exp(-(diff / decayScale)^2)
 *  - tiered: highest matching error band
 * Plus optional exactBonus (when diff === 0) and speedBonus (when baseScore > 0).
 */
export function calculateEstimateScore(input: ScoreCalculationInput): ScoreCalculationResult {
  const cfg = normalizeScoringConfig(input.scoringConfig);
  const absDiff = Math.round(Math.abs(input.estimate - input.actual) * 1000) / 1000;

  let baseScore = 0;

  if (cfg.formula === 'linear') {
    const maxError = Math.max(1, cfg.maxError || 50);
    const ratio = Math.max(0, 1 - absDiff / maxError);
    baseScore = Math.round(cfg.maxPoints * ratio);
  } else if (cfg.formula === 'exponential') {
    const scale = Math.max(1, cfg.decayScale || 15);
    const factor = Math.exp(-Math.pow(absDiff / scale, 2));
    baseScore = Math.round(cfg.maxPoints * factor);
  } else if (cfg.formula === 'tiered') {
    const sortedTiers = [...(cfg.tiers || DEFAULT_SCORING_CONFIG.tiers!)].sort(
      (a, b) => a.maxDiff - b.maxDiff
    );
    const matched = sortedTiers.find((t) => absDiff <= t.maxDiff);
    baseScore = matched ? Math.round(matched.points) : 0;
  }

  const exactBonus = absDiff === 0 ? Math.round(cfg.exactBonus || 0) : 0;

  let speedBonus = 0;
  if (cfg.speedTieBreaker && cfg.speedBonusMax > 0 && baseScore > 0) {
    const totalMs = Math.max(1000, input.timeLimitSeconds * 1000);
    const clampedMs = Math.min(Math.max(0, input.responseTimeMs), totalMs);
    const timeRemainingRatio = 1 - clampedMs / totalMs;
    speedBonus = Math.round(cfg.speedBonusMax * timeRemainingRatio);
  }

  return {
    absDiff,
    baseScore,
    speedBonus,
    exactBonus,
    totalScore: baseScore + exactBonus + speedBonus,
  };
}

/**
 * Ranks participants with fair tie handling (standard competition ranking: 1, 1, 3).
 * Primary sort: total_score DESC
 * Secondary sort: avgAbsDiff ASC (for participants who have answered)
 * Tertiary sort: total_response_ms ASC
 */
export function rankParticipants(participants: ParticipantRecord[]): LeaderboardEntry[] {
  // Group Duo teammates (same team_name) into a single team entry
  const teamMap = new Map<string, ParticipantRecord[]>();
  for (const p of participants) {
    const key = p.team_name.trim().toLowerCase();
    const group = teamMap.get(key);
    if (group) {
      group.push(p);
    } else {
      teamMap.set(key, [p]);
    }
  }

  const teamReps = Array.from(teamMap.values()).map((group) => {
    const sortedGroup = [...group].sort((a, b) => (a.team_slot ?? 1) - (b.team_slot ?? 1));
    const primary = sortedGroup[0];
    const second = sortedGroup[1];
    return {
      primary,
      memberIds: sortedGroup.map((m) => m.id),
      member1Name: primary.member_1_name,
      member2Name: second ? second.member_1_name : primary.member_2_name,
      isConnected: sortedGroup.some((m) => Boolean(m.is_connected)),
    };
  });

  const sorted = teamReps.sort((aWrap, bWrap) => {
    const a = aWrap.primary;
    const b = bWrap.primary;
    if (b.total_score !== a.total_score) {
      return b.total_score - a.total_score;
    }
    const aAvg = a.answered_count > 0 ? a.total_abs_diff / a.answered_count : Number.MAX_SAFE_INTEGER;
    const bAvg = b.answered_count > 0 ? b.total_abs_diff / b.answered_count : Number.MAX_SAFE_INTEGER;
    if (Math.abs(aAvg - bAvg) > 1e-6) {
      return aAvg - bAvg;
    }
    if (a.total_response_ms !== b.total_response_ms) {
      return a.total_response_ms - b.total_response_ms;
    }
    return a.team_name.localeCompare(b.team_name);
  });

  const entries: LeaderboardEntry[] = [];
  let lastRank = 0;

  for (let i = 0; i < sorted.length; i++) {
    const { primary: p, memberIds, member1Name, member2Name, isConnected } = sorted[i];
    const avgAbsDiff =
      p.answered_count > 0 ? Math.round((p.total_abs_diff / p.answered_count) * 100) / 100 : 0;

    let rank = i + 1;
    if (i > 0) {
      const prev = entries[i - 1];
      const prevParticipant = sorted[i - 1].primary;
      const sameScore = p.total_score === prev.totalScore;
      const sameAvgDiff = Math.abs(avgAbsDiff - prev.avgAbsDiff) <= 1e-6;
      const sameTime = p.total_response_ms === prevParticipant.total_response_ms;
      if (sameScore && sameAvgDiff && sameTime) {
        rank = lastRank;
      }
    }
    lastRank = rank;

    const previousRank = p.current_rank > 0 ? p.current_rank : rank;
    const rankDelta = previousRank > 0 ? previousRank - rank : 0;

    entries.push({
      participantId: p.id,
      memberIds,
      teamName: p.team_name,
      teamType: p.team_type,
      member1Name,
      member2Name,
      totalScore: Number(p.total_score),
      avgAbsDiff,
      answeredCount: Number(p.answered_count),
      rank,
      previousRank,
      rankDelta,
      isConnected,
    });
  }

  return entries;
}
