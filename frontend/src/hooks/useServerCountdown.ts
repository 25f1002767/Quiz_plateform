import { useEffect, useMemo, useState } from 'react';
import { QuizStatus } from '../types';

interface CountdownOptions {
  status: QuizStatus | undefined;
  deadlineIso: string | null | undefined;
  serverTimeIso: string | undefined;
  remainingOnPause: number | null | undefined;
  totalSeconds: number | undefined;
}

export function useServerCountdown({
  status,
  deadlineIso,
  serverTimeIso,
  remainingOnPause,
  totalSeconds,
}: CountdownOptions) {
  const clockOffsetMs = useMemo(() => {
    if (!serverTimeIso) return 0;
    return new Date(serverTimeIso).getTime() - Date.now();
  }, [serverTimeIso]);

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (status !== 'question_active' || !deadlineIso) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => clearInterval(interval);
  }, [status, deadlineIso]);

  if (status === 'paused') {
    const rem = Math.max(0, remainingOnPause ?? 0);
    const total = Math.max(1, totalSeconds ?? 30);
    return {
      remainingSeconds: Math.ceil(rem),
      progress: Math.min(1, Math.max(0, rem / total)),
      isExpired: false,
    };
  }

  if (status !== 'question_active' || !deadlineIso) {
    return {
      remainingSeconds: 0,
      progress: 0,
      isExpired: status === 'question_closed' || status === 'answer_revealed',
    };
  }

  const serverNow = nowMs + clockOffsetMs;
  const deadlineMs = new Date(deadlineIso).getTime();
  const diffSec = Math.max(0, (deadlineMs - serverNow) / 1000);
  const total = Math.max(1, totalSeconds ?? 30);

  return {
    remainingSeconds: Math.ceil(diffSec),
    progress: Math.min(1, Math.max(0, diffSec / total)),
    isExpired: diffSec <= 0,
  };
}
