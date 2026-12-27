import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import {
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Lock,
  LogOut,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Shield,
  SkipForward,
  Square,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { CountdownRing } from '../components/CountdownRing';
import { LeaderboardView } from '../components/LeaderboardView';
import { ParticipantsRosterView } from '../components/ParticipantsRosterView';
import { useServerCountdown } from '../hooks/useServerCountdown';
import { apiRequest, getExportUrl, WS_BASE } from '../lib/api';
import {
  AdminQuestion,
  QuestionType,
  RoomState,
  ScoringConfig,
  ScoringFormula,
} from '../types';

const ADMIN_TOKEN_KEY = 'margazhi-admin-token';

interface QuizSummary {
  id: string;
  title: string;
  description: string;
  roomCode: string;
  status: string;
  questionCount: number;
  participantCount: number;
}

interface AdminSubmissionRow {
  id: string;
  team_name: string;
  team_type: string;
  estimate_value: number;
  abs_diff: number | null;
  score_awarded: number | null;
  response_time_ms: number;
  submitted_at: string;
}

export function AdminPage() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(ADMIN_TOKEN_KEY));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);

  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [selectedQuizId, setSelectedQuizId] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [questions, setQuestions] = useState<AdminQuestion[]>([]);
  const [submissions, setSubmissions] = useState<AdminSubmissionRow[]>([]);
  const [activeTab, setActiveTab] = useState<
    'control' | 'questions' | 'participants' | 'scoring' | 'leaderboard'
  >('control');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Create Quiz Form
  const [showCreateQuiz, setShowCreateQuiz] = useState(false);
  const [newQuizTitle, setNewQuizTitle] = useState('');
  const [newQuizDesc, setNewQuizDesc] = useState('');
  const [newQuizCode, setNewQuizCode] = useState('');

  // Add Question Form (no default correct answer)
  const [qPrompt, setQPrompt] = useState('');
  const [qType, setQType] = useState<QuestionType>('percentage');
  const [qCorrect, setQCorrect] = useState('');
  const [qMin, setQMin] = useState('0');
  const [qMax, setQMax] = useState('100');
  const [qUnit, setQUnit] = useState('%');
  const [qTimer, setQTimer] = useState('30');
  const [historyQuestionId, setHistoryQuestionId] = useState<string>('');

  // Bulk Question Form
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkCountInput, setBulkCountInput] = useState('5');
  const [bulkDrafts, setBulkDrafts] = useState<
    Array<{
      prompt: string;
      questionType: QuestionType;
      correctAnswer: string;
      minValue: string;
      maxValue: string;
      unit: string;
      timeLimitSeconds: string;
    }>
  >([]);

  // Scoring Config Form
  const [scoringDraft, setScoringDraft] = useState<ScoringConfig | null>(null);

  const loadQuizzes = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<{ quizzes: QuizSummary[] }>('/api/admin/quizzes', { token });
      setQuizzes(data.quizzes);
      if (data.quizzes.length > 0 && !selectedQuizId) {
        setSelectedQuizId(data.quizzes[0].id);
      }
    } catch {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
      setToken(null);
    }
  }, [token, selectedQuizId]);

  const loadQuizDetail = useCallback(
    async (quizId: string) => {
      if (!token) return;
      const data = await apiRequest<{ state: RoomState; questions: AdminQuestion[] }>(
        `/api/admin/quizzes/${quizId}`,
        { token }
      );
      setRoomState(data.state);
      setQuestions(data.questions);
      setScoringDraft(data.state.quiz.scoringConfig);

      const subData = await apiRequest<{ submissions: AdminSubmissionRow[] }>(
        `/api/admin/quizzes/${quizId}/submissions`,
        { token }
      );
      setSubmissions(subData.submissions);
    },
    [token]
  );

  useEffect(() => {
    loadQuizzes();
  }, [loadQuizzes]);

  useEffect(() => {
    if (selectedQuizId && token) {
      loadQuizDetail(selectedQuizId);
    }
  }, [selectedQuizId, token, loadQuizDetail]);

  // Socket.IO live admin updates
  useEffect(() => {
    if (!token || !roomState?.quiz.roomCode || !selectedQuizId) return;
    const socket: Socket = io(WS_BASE, { transports: ['websocket', 'polling'] });

    socket.on('connect', () => {
      socket.emit('room:join', {
        roomCode: roomState.quiz.roomCode,
        role: 'admin',
        token,
      });
    });

    socket.on('quiz:state', (nextState: RoomState) => {
      setRoomState(nextState);
      apiRequest<{ submissions: AdminSubmissionRow[] }>(
        `/api/admin/quizzes/${selectedQuizId}/submissions`,
        { token }
      )
        .then((d) => setSubmissions(d.submissions))
        .catch(() => {});
    });

    socket.on(
      'quiz:counts',
      (counts: {
        submittedCount: number;
        totalParticipants: number;
        connectedParticipants: number;
        serverTime: string;
      }) => {
        setRoomState((prev) => (prev ? { ...prev, ...counts } : prev));
        loadQuizDetail(selectedQuizId).catch(() => {});
      }
    );

    return () => {
      socket.disconnect();
    };
  }, [token, roomState?.quiz.roomCode, selectedQuizId]);

  const countdown = useServerCountdown({
    status: roomState?.quiz.status,
    deadlineIso: roomState?.quiz.questionDeadlineAt,
    serverTimeIso: roomState?.serverTime,
    remainingOnPause: roomState?.quiz.remainingSecondsOnPause,
    totalSeconds: roomState?.currentQuestion?.time_limit_seconds,
  });

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const data = await apiRequest<{ token: string }>('/api/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      localStorage.setItem(ADMIN_TOKEN_KEY, data.token);
      setToken(data.token);
    } catch (err: any) {
      setLoginError(err.message || 'Login failed.');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    setToken(null);
    setRoomState(null);
  };

  const runLifecycle = async (action: string) => {
    if (!token || !selectedQuizId) return;
    setActionError(null);
    try {
      const data = await apiRequest<{ state: RoomState }>(
        `/api/admin/quizzes/${selectedQuizId}/${action}`,
        { method: 'POST', token }
      );
      setRoomState(data.state);
      loadQuizzes();
    } catch (err: any) {
      setActionError(err.message || `Action ${action} failed.`);
    }
  };

  const handleCreateQuiz = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setActionError(null);
    try {
      const data = await apiRequest<{ quiz: { id: string } }>('/api/admin/quizzes', {
        method: 'POST',
        token,
        body: JSON.stringify({
          title: newQuizTitle,
          description: newQuizDesc,
          roomCode: newQuizCode.trim() || undefined,
        }),
      });
      setNewQuizTitle('');
      setNewQuizDesc('');
      setNewQuizCode('');
      setShowCreateQuiz(false);
      await loadQuizzes();
      setSelectedQuizId(data.quiz.id);
    } catch (err: any) {
      setActionError(err.message || 'Failed to create quiz.');
    }
  };

  const handleDuplicateQuiz = async () => {
    if (!token || !selectedQuizId) return;
    setActionError(null);
    try {
      const data = await apiRequest<{ quiz: { id: string } }>(
        `/api/admin/quizzes/${selectedQuizId}/duplicate`,
        { method: 'POST', token }
      );
      await loadQuizzes();
      setSelectedQuizId(data.quiz.id);
      setActiveTab('control');
    } catch (err: any) {
      setActionError(
        err?.message === 'Failed to fetch'
          ? 'Could not reach backend server. Ensure the backend is running or redeployed with the latest code.'
          : err.message || 'Failed to duplicate quiz.'
      );
    }
  };

  const handleLoadQuestionHistory = async (qId: string) => {
    setHistoryQuestionId(qId);
    if (!token || !selectedQuizId) return;
    const query = qId ? `?questionId=${encodeURIComponent(qId)}` : '';
    const subData = await apiRequest<{ submissions: AdminSubmissionRow[] }>(
      `/api/admin/quizzes/${selectedQuizId}/submissions${query}`,
      { token }
    );
    setSubmissions(subData.submissions);
  };

  const handleGenerateBulkForms = (e: FormEvent) => {
    e.preventDefault();
    const count = Math.min(50, Math.max(1, Number(bulkCountInput) || 1));
    setBulkDrafts(
      Array.from({ length: count }, () => ({
        prompt: '',
        questionType: 'percentage' as QuestionType,
        correctAnswer: '',
        minValue: '0',
        maxValue: '100',
        unit: '%',
        timeLimitSeconds: '30',
      }))
    );
  };

  const handleSaveBulkQuestions = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !selectedQuizId || bulkDrafts.length === 0) return;
    setActionError(null);
    try {
      await apiRequest(`/api/admin/quizzes/${selectedQuizId}/questions/bulk`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          questions: bulkDrafts.map((d) => ({
            prompt: d.prompt,
            questionType: d.questionType,
            correctAnswer: Number(d.correctAnswer),
            minValue: Number(d.minValue),
            maxValue: Number(d.maxValue),
            unit: d.unit,
            timeLimitSeconds: Number(d.timeLimitSeconds),
          })),
        }),
      });
      setBulkDrafts([]);
      setBulkMode(false);
      setActionSuccess(`Added ${bulkDrafts.length} questions!`);
      setTimeout(() => setActionSuccess(null), 2500);
      await loadQuizDetail(selectedQuizId);
    } catch (err: any) {
      setActionError(err.message || 'Failed to save bulk questions.');
    }
  };

  const handleAddQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !selectedQuizId) return;
    setActionError(null);
    try {
      await apiRequest(`/api/admin/quizzes/${selectedQuizId}/questions`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          prompt: qPrompt,
          questionType: qType,
          correctAnswer: Number(qCorrect),
          minValue: Number(qMin),
          maxValue: Number(qMax),
          unit: qUnit,
          timeLimitSeconds: Number(qTimer),
        }),
      });
      setQPrompt('');
      setQCorrect('');
      setActionSuccess('Question added!');
      setTimeout(() => setActionSuccess(null), 2500);
      await loadQuizDetail(selectedQuizId);
    } catch (err: any) {
      setActionError(err.message || 'Failed to add question.');
    }
  };

  const handleDeleteQuestion = async (questionId: string) => {
    if (!token || !selectedQuizId) return;
    setActionError(null);
    try {
      await apiRequest(`/api/admin/quizzes/${selectedQuizId}/questions/${questionId}`, {
        method: 'DELETE',
        token,
      });
      await loadQuizDetail(selectedQuizId);
    } catch (err: any) {
      setActionError(err.message || 'Failed to delete question.');
    }
  };

  const handleSaveScoring = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !selectedQuizId || !scoringDraft) return;
    setActionError(null);
    try {
      const data = await apiRequest<{ state: RoomState }>(`/api/admin/quizzes/${selectedQuizId}`, {
        method: 'PATCH',
        token,
        body: JSON.stringify({ scoringConfig: scoringDraft }),
      });
      setRoomState(data.state);
      setActionSuccess('Scoring formula saved!');
      setTimeout(() => setActionSuccess(null), 2500);
    } catch (err: any) {
      setActionError(err.message || 'Failed to save scoring formula.');
    }
  };

  const handleToggleLeaderboardApproval = async () => {
    if (!token || !selectedQuizId || !roomState) return;
    setActionError(null);
    try {
      const data = await apiRequest<{ state: RoomState }>(`/api/admin/quizzes/${selectedQuizId}`, {
        method: 'PATCH',
        token,
        body: JSON.stringify({ leaderboardApproved: !roomState.quiz.leaderboardApproved }),
      });
      setRoomState(data.state);
    } catch (err: any) {
      setActionError(err.message || 'Failed to update leaderboard visibility.');
    }
  };

  const handleExportCsv = async () => {
    if (!token || !selectedQuizId || !roomState) return;
    const res = await fetch(getExportUrl(selectedQuizId, 'csv'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${roomState.quiz.roomCode.toLowerCase()}-results.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!token) {
    return (
      <div className="mx-auto max-w-md px-4 py-14">
        <div className="rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-8 shadow-xl">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FF69AF]/15 text-[#FF69AF]">
            <Shield className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold">Admin Console</h1>
          <p className="mt-1 text-sm text-[#1c2030]/70 dark:text-[#F8E9D9]/70">
            Sign in to manage quizzes, survey answers, and live gameplay.
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#8DABCF] mb-1">
                Username
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#8DABCF] mb-1">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-4 py-2.5 text-sm"
              />
            </div>
            {loginError && (
              <div className="rounded-xl bg-[#FF69AF]/15 px-3 py-2 text-sm text-[#FF69AF]">
                {loginError}
              </div>
            )}
            <button
              type="submit"
              className="w-full rounded-xl bg-[#FF69AF] py-3 font-display font-bold text-[#1c2030] cursor-pointer"
            >
              Sign In
            </button>
          </form>
        </div>
      </div>
    );
  }

  const quiz = roomState?.quiz;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-6">
      {/* Admin Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedQuizId || ''}
            onChange={(e) => setSelectedQuizId(e.target.value)}
            className="rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3.5 py-2 font-display text-sm font-bold"
          >
            {quizzes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.title} ({q.roomCode})
              </option>
            ))}
          </select>

          <button
            onClick={() => setShowCreateQuiz(!showCreateQuiz)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#8DABCF]/20 px-3.5 py-2 text-xs font-bold text-[#1c2030] dark:text-[#F8E9D9] hover:bg-[#8DABCF]/30 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            New Quiz
          </button>

          {quiz && (
            <button
              onClick={handleDuplicateQuiz}
              title="Copy this quiz and all its questions into a fresh room"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#8DABCF]/30 px-3.5 py-2 text-xs font-bold text-[#1c2030] dark:text-[#F8E9D9] hover:border-[#FF69AF] cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Quiz
            </button>
          )}

          {quiz && (
            <Link
              to={`/display/${quiz.roomCode}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#8DABCF]/30 px-3.5 py-2 text-xs font-semibold text-[#8DABCF] hover:border-[#FF69AF] hover:text-[#FF69AF]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open Live Display
            </Link>
          )}
        </div>

        <div className="flex items-center gap-2">
          {quiz && (
            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#8DABCF]/30 px-3.5 py-2 text-xs font-semibold hover:border-[#FF69AF] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          )}
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#FF69AF] hover:bg-[#FF69AF]/10 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            Logout
          </button>
        </div>
      </div>

      {/* Create Quiz Panel */}
      {showCreateQuiz && (
        <form
          onSubmit={handleCreateQuiz}
          className="rounded-2xl border border-[#FF69AF]/40 bg-[#FFFFFF] dark:bg-[#252a3f] p-5 space-y-4"
        >
          <h2 className="font-display font-bold text-lg">Create New Survey Quiz</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="Quiz Title"
              value={newQuizTitle}
              onChange={(e) => setNewQuizTitle(e.target.value)}
              className="rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3.5 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Room Code (optional, e.g. ROMEO27)"
              value={newQuizCode}
              onChange={(e) => setNewQuizCode(e.target.value.toUpperCase())}
              className="rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3.5 py-2 font-mono text-sm uppercase"
            />
            <input
              type="text"
              placeholder="Description"
              value={newQuizDesc}
              onChange={(e) => setNewQuizDesc(e.target.value)}
              className="rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3.5 py-2 text-sm"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="rounded-xl bg-[#FF69AF] px-4 py-2 text-sm font-bold text-[#1c2030] cursor-pointer"
            >
              Create Quiz
            </button>
            <button
              type="button"
              onClick={() => setShowCreateQuiz(false)}
              className="rounded-xl px-4 py-2 text-sm text-[#8DABCF] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <div className="rounded-xl border border-[#FF69AF]/50 bg-[#FF69AF]/15 px-4 py-2.5 text-sm font-medium text-[#FF69AF]">
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-sm font-medium text-emerald-500">
          {actionSuccess}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'control', label: 'Live Control Room', icon: Play },
            { id: 'questions', label: `Questions (${questions.length})`, icon: CheckSquare },
            {
              id: 'participants',
              label: `Participants (${roomState?.totalParticipants ?? 0})`,
              icon: Users,
            },
            { id: 'scoring', label: 'Scoring Engine', icon: Settings },
            { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === id
                ? 'bg-[#FF69AF] text-[#1c2030]'
                : 'bg-[#FFFFFF] dark:bg-[#252a3f] border border-[#8DABCF]/25 hover:border-[#FF69AF]/60'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: LIVE CONTROL ROOM */}
      {activeTab === 'control' && roomState && quiz && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 shadow-md space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="rounded-full bg-[#8DABCF]/20 px-3 py-1 font-mono text-xs font-bold uppercase text-[#8DABCF]">
                    Status: {quiz.status.replace('_', ' ')}
                  </span>
                  <span className="ml-2 font-mono text-xs text-[#FF69AF] font-bold">
                    Room: {quiz.roomCode}
                  </span>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quiz.leaderboardApproved}
                    onChange={handleToggleLeaderboardApproval}
                    className="accent-[#FF69AF]"
                  />
                  Approve Leaderboard for Participants
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2.5">
                <button
                  onClick={() => runLifecycle('open-lobby')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#8DABCF]/40 px-3.5 py-2 text-xs font-bold hover:border-[#FF69AF] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset to Lobby
                </button>
                <button
                  onClick={() => runLifecycle('start')}
                  disabled={questions.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#1c2030] disabled:opacity-50 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  Start Quiz (Q1)
                </button>
                {quiz.status === 'question_active' && (
                  <button
                    onClick={() => runLifecycle('pause')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-[#1c2030] cursor-pointer"
                  >
                    <Pause className="h-3.5 w-3.5" />
                    Pause Timer
                  </button>
                )}
                {quiz.status === 'paused' && (
                  <button
                    onClick={() => runLifecycle('resume')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#1c2030] cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Resume Timer
                  </button>
                )}
                {(quiz.status === 'question_active' || quiz.status === 'paused') && (
                  <button
                    onClick={() => runLifecycle('close-question')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#8DABCF] px-4 py-2 text-xs font-bold text-[#1c2030] cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Close Submissions
                  </button>
                )}
                {(quiz.status === 'question_closed' || quiz.status === 'question_active') && (
                  <button
                    onClick={() => runLifecycle('reveal')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#FF69AF] px-4 py-2 text-xs font-bold text-[#1c2030] cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Reveal Answer &amp; Score
                  </button>
                )}
                <button
                  onClick={() => runLifecycle('show-leaderboard')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#FF69AF] px-4 py-2 text-xs font-bold text-[#1c2030] shadow-sm hover:brightness-105 cursor-pointer"
                >
                  <Trophy className="h-3.5 w-3.5" />
                  Show Leaderboard
                </button>
                {(quiz.leaderboardApproved || quiz.status === 'leaderboard') && (
                  <button
                    onClick={() => runLifecycle('hide-leaderboard')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#8DABCF]/40 px-3.5 py-2 text-xs font-bold hover:border-[#FF69AF] cursor-pointer"
                  >
                    Hide Leaderboard
                  </button>
                )}
                <button
                  onClick={() => runLifecycle('show-participants')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#8DABCF]/20 px-3.5 py-2 text-xs font-bold text-[#1c2030] dark:text-[#F8E9D9] hover:bg-[#8DABCF]/30 cursor-pointer"
                >
                  <Users className="h-3.5 w-3.5" />
                  Show Participants
                </button>
                {(quiz.participantsVisible || quiz.status === 'participants') && (
                  <button
                    onClick={() => runLifecycle('hide-participants')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#8DABCF]/40 px-3.5 py-2 text-xs font-bold hover:border-[#FF69AF] cursor-pointer"
                  >
                    Hide Participants
                  </button>
                )}
                <button
                  onClick={() => runLifecycle('next')}
                  disabled={quiz.currentQuestionIndex + 1 >= quiz.totalQuestions}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1c2030] dark:bg-[#F8E9D9] px-4 py-2 text-xs font-bold text-[#F8E9D9] dark:text-[#1c2030] disabled:opacity-40 cursor-pointer"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  Next Question
                </button>
                <button
                  onClick={() => runLifecycle('end')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#FF69AF]/50 px-3.5 py-2 text-xs font-bold text-[#FF69AF] cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5" />
                  End Quiz
                </button>
              </div>

              {/* Active Question Preview */}
              {roomState.currentQuestion ? (
                <div className="rounded-2xl border border-[#8DABCF]/25 bg-[#F8E9D9]/40 dark:bg-[#1c2030] p-5 flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-mono font-bold text-[#8DABCF]">
                      Q{quiz.currentQuestionIndex + 1} of {quiz.totalQuestions} · Actual Answer:{' '}
                      <span className="text-[#FF69AF]">
                        {roomState.currentQuestion.correct_answer}
                        {roomState.currentQuestion.unit}
                      </span>
                    </div>
                    <div className="font-display text-lg font-bold">
                      {roomState.currentQuestion.prompt}
                    </div>
                    <div className="text-xs text-[#8DABCF]">
                      Submissions: {roomState.submittedCount} / {roomState.totalParticipants} (
                      {roomState.connectedParticipants} online)
                    </div>
                  </div>
                  <CountdownRing
                    remainingSeconds={countdown.remainingSeconds}
                    progress={countdown.progress}
                    isPaused={quiz.status === 'paused'}
                  />
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-[#8DABCF]/35 p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="space-y-1 text-center sm:text-left">
                    <div className="font-display text-lg font-bold">
                      {roomState.totalParticipants} participants joined
                    </div>
                    <p className="text-sm text-[#8DABCF]">
                      Share Room Code <strong className="font-mono text-[#FF69AF]">{quiz.roomCode}</strong> or click Start Quiz (Q1) when ready.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        `${window.location.origin}/?room=${encodeURIComponent(quiz.roomCode)}`
                      );
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#8DABCF]/35 px-4 py-2 text-xs font-bold hover:border-[#FF69AF] cursor-pointer shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#FF69AF]" />
                    Copy Join Link
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Real-time Submissions & Question History */}
          <div className="lg:col-span-5 rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 shadow-md space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold">
                Submissions ({submissions.length})
              </h3>
              {questions.length > 0 && (
                <select
                  value={historyQuestionId}
                  onChange={(e) => handleLoadQuestionHistory(e.target.value)}
                  className="rounded-lg border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-2.5 py-1 text-xs font-mono"
                >
                  <option value="">Active Question</option>
                  {questions.map((q, idx) => (
                    <option key={q.id} value={q.id}>
                      Q{idx + 1} History
                    </option>
                  ))}
                </select>
              )}
            </div>
            {submissions.length === 0 ? (
              <p className="text-sm text-[#8DABCF] py-8 text-center">
                No submissions for the active question yet.
              </p>
            ) : (
              <div className="max-h-96 overflow-y-auto divide-y divide-[#8DABCF]/15">
                {submissions.map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <div className="font-semibold">{s.team_name}</div>
                      <div className="text-[11px] font-mono text-[#8DABCF]">
                        {(s.response_time_ms / 1000).toFixed(1)}s · {s.team_type}
                      </div>
                    </div>
                    <div className="text-right font-mono">
                      <div className="font-bold text-[#FF69AF]">{s.estimate_value}</div>
                      {s.score_awarded !== null && (
                        <div className="text-[11px] text-emerald-500">+{s.score_awarded} pts</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: QUESTIONS MANAGER */}
      {activeTab === 'questions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 space-y-4 h-fit">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold">Add Survey Questions</h3>
              <div className="inline-flex rounded-xl border border-[#8DABCF]/30 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setBulkMode(false)}
                  className={`rounded-lg px-3 py-1 cursor-pointer ${
                    !bulkMode ? 'bg-[#FF69AF] text-[#1c2030]' : 'text-[#8DABCF]'
                  }`}
                >
                  Single
                </button>
                <button
                  type="button"
                  onClick={() => setBulkMode(true)}
                  className={`rounded-lg px-3 py-1 cursor-pointer ${
                    bulkMode ? 'bg-[#FF69AF] text-[#1c2030]' : 'text-[#8DABCF]'
                  }`}
                >
                  Bulk Add
                </button>
              </div>
            </div>

            {bulkMode ? (
              <div className="space-y-4">
                <form onSubmit={handleGenerateBulkForms} className="flex items-end gap-3">
                  <div className="flex-1">
                    <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                      How many questions do you want to add?
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      required
                      value={bulkCountInput}
                      onChange={(e) => setBulkCountInput(e.target.value)}
                      placeholder="e.g. 20"
                      className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-xl bg-[#8DABCF] px-4 py-2 text-sm font-bold text-[#1c2030] cursor-pointer"
                  >
                    Generate
                  </button>
                </form>

                {bulkDrafts.length > 0 && (
                  <form onSubmit={handleSaveBulkQuestions} className="space-y-4">
                    <div className="max-h-[540px] overflow-y-auto space-y-3 pr-1">
                      {bulkDrafts.map((item, idx) => (
                        <div
                          key={idx}
                          className="rounded-2xl border border-[#8DABCF]/25 bg-[#F8E9D9]/30 dark:bg-[#1c2030] p-4 space-y-2.5"
                        >
                          <div className="text-xs font-mono font-bold text-[#FF69AF]">
                            Question #{questions.length + idx + 1}
                          </div>
                          <input
                            type="text"
                            required
                            value={item.prompt}
                            onChange={(e) => {
                              const next = [...bulkDrafts];
                              next[idx] = { ...next[idx], prompt: e.target.value };
                              setBulkDrafts(next);
                            }}
                            placeholder="Enter question prompt..."
                            className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#FFFFFF] dark:bg-[#252a3f] px-3 py-2 text-sm"
                          />
                          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                            <select
                              value={item.questionType}
                              onChange={(e) => {
                                const t = e.target.value as QuestionType;
                                const next = [...bulkDrafts];
                                next[idx] = {
                                  ...next[idx],
                                  questionType: t,
                                  minValue: t === 'percentage' ? '0' : next[idx].minValue,
                                  maxValue: t === 'percentage' ? '100' : next[idx].maxValue,
                                  unit: t === 'percentage' ? '%' : '',
                                };
                                setBulkDrafts(next);
                              }}
                              className="col-span-2 rounded-lg border border-[#8DABCF]/35 bg-[#FFFFFF] dark:bg-[#252a3f] px-2 py-1.5 text-xs"
                            >
                              <option value="percentage">Percentage (%)</option>
                              <option value="number">Number</option>
                            </select>
                            <input
                              type="number"
                              step="any"
                              required
                              value={item.correctAnswer}
                              onChange={(e) => {
                                const next = [...bulkDrafts];
                                next[idx] = { ...next[idx], correctAnswer: e.target.value };
                                setBulkDrafts(next);
                              }}
                              placeholder="Answer"
                              className="rounded-lg border border-[#8DABCF]/35 bg-[#FFFFFF] dark:bg-[#252a3f] px-2 py-1.5 font-mono text-xs"
                            />
                            <input
                              type="number"
                              step="any"
                              value={item.minValue}
                              onChange={(e) => {
                                const next = [...bulkDrafts];
                                next[idx] = { ...next[idx], minValue: e.target.value };
                                setBulkDrafts(next);
                              }}
                              placeholder="Min"
                              className="rounded-lg border border-[#8DABCF]/35 bg-[#FFFFFF] dark:bg-[#252a3f] px-2 py-1.5 font-mono text-xs"
                            />
                            <input
                              type="number"
                              step="any"
                              value={item.maxValue}
                              onChange={(e) => {
                                const next = [...bulkDrafts];
                                next[idx] = { ...next[idx], maxValue: e.target.value };
                                setBulkDrafts(next);
                              }}
                              placeholder="Max"
                              className="rounded-lg border border-[#8DABCF]/35 bg-[#FFFFFF] dark:bg-[#252a3f] px-2 py-1.5 font-mono text-xs"
                            />
                            <input
                              type="number"
                              min={5}
                              max={600}
                              value={item.timeLimitSeconds}
                              onChange={(e) => {
                                const next = [...bulkDrafts];
                                next[idx] = { ...next[idx], timeLimitSeconds: e.target.value };
                                setBulkDrafts(next);
                              }}
                              placeholder="Sec"
                              className="rounded-lg border border-[#8DABCF]/35 bg-[#FFFFFF] dark:bg-[#252a3f] px-2 py-1.5 font-mono text-xs"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-[#FF69AF] py-3 font-display font-bold text-[#1c2030] cursor-pointer"
                    >
                      Save All {bulkDrafts.length} Questions
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <form onSubmit={handleAddQuestion} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                    Question Prompt
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={qPrompt}
                    onChange={(e) => setQPrompt(e.target.value)}
                    placeholder="e.g. What percentage of students prefer Dark Mode over Light Mode?"
                    className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] p-3 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                      Type
                    </label>
                    <select
                      value={qType}
                      onChange={(e) => {
                        const t = e.target.value as QuestionType;
                        setQType(t);
                        if (t === 'percentage') {
                          setQMin('0');
                          setQMax('100');
                          setQUnit('%');
                        } else {
                          setQUnit('');
                        }
                      }}
                      className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 text-sm"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="number">Numerical Value</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                      Actual Survey Answer
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={qCorrect}
                      onChange={(e) => setQCorrect(e.target.value)}
                      className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-[#8DABCF] mb-1">
                      Min
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={qMin}
                      onChange={(e) => setQMin(e.target.value)}
                      className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-[#8DABCF] mb-1">
                      Max
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={qMax}
                      onChange={(e) => setQMax(e.target.value)}
                      className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-[#8DABCF] mb-1">
                      Unit
                    </label>
                    <input
                      type="text"
                      value={qUnit}
                      onChange={(e) => setQUnit(e.target.value)}
                      className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-[#8DABCF] mb-1">
                      Timer (s)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={600}
                      value={qTimer}
                      onChange={(e) => setQTimer(e.target.value)}
                      className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full rounded-xl bg-[#FF69AF] py-2.5 font-display font-bold text-[#1c2030] cursor-pointer"
                >
                  Add Question
                </button>
              </form>
            )}
          </div>

          <div className="lg:col-span-6 space-y-3">
            {questions.map((q, idx) => (
              <div
                key={q.id}
                className="flex items-start justify-between gap-4 rounded-2xl border border-[#8DABCF]/25 bg-[#FFFFFF] dark:bg-[#252a3f] p-4"
              >
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono text-[#8DABCF]">
                    <span className="font-bold text-[#FF69AF]">Q{idx + 1}</span>
                    <span>· {q.question_type}</span>
                    <span>· {q.time_limit_seconds}s</span>
                    <span>
                      · Answer: <strong className="text-[#1c2030] dark:text-[#F8E9D9]">{q.correct_answer}{q.unit}</strong>
                    </span>
                  </div>
                  <p className="mt-1 font-display font-semibold">{q.prompt}</p>
                </div>
                <button
                  onClick={() => handleDeleteQuestion(q.id)}
                  className="rounded-lg p-2 text-[#8DABCF] hover:bg-[#FF69AF]/15 hover:text-[#FF69AF] cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: PARTICIPANTS ROSTER */}
      {activeTab === 'participants' && roomState && (
        <ParticipantsRosterView entries={roomState.participantsRoster || []} showTeamCodes />
      )}

      {/* TAB 4: SCORING ENGINE CONFIG */}
      {activeTab === 'scoring' && scoringDraft && (
        <form
          onSubmit={handleSaveScoring}
          className="max-w-2xl rounded-3xl border border-[#8DABCF]/30 bg-[#FFFFFF] dark:bg-[#252a3f] p-6 space-y-4"
        >
          <h3 className="font-display text-lg font-bold">Configurable Scoring Engine</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                Formula
              </label>
              <select
                value={scoringDraft.formula}
                onChange={(e) =>
                  setScoringDraft({ ...scoringDraft, formula: e.target.value as ScoringFormula })
                }
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 text-sm"
              >
                <option value="linear">Linear Proximity</option>
                <option value="exponential">Exponential / Gaussian Decay</option>
                <option value="tiered">Tiered Accuracy Bands</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                Max Base Points
              </label>
              <input
                type="number"
                value={scoringDraft.maxPoints}
                onChange={(e) =>
                  setScoringDraft({ ...scoringDraft, maxPoints: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                Max Error (Linear 0-point cutoff)
              </label>
              <input
                type="number"
                value={scoringDraft.maxError}
                onChange={(e) =>
                  setScoringDraft({ ...scoringDraft, maxError: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                Exact Hit Bonus
              </label>
              <input
                type="number"
                value={scoringDraft.exactBonus}
                onChange={(e) =>
                  setScoringDraft({ ...scoringDraft, exactBonus: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                Decay Scale (Exponential)
              </label>
              <input
                type="number"
                value={scoringDraft.decayScale}
                onChange={(e) =>
                  setScoringDraft({ ...scoringDraft, decayScale: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-[#8DABCF] mb-1">
                Speed Bonus Max
              </label>
              <input
                type="number"
                value={scoringDraft.speedBonusMax}
                onChange={(e) =>
                  setScoringDraft({ ...scoringDraft, speedBonusMax: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#8DABCF]/35 bg-[#F8E9D9]/40 dark:bg-[#1c2030] px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={scoringDraft.speedTieBreaker}
              onChange={(e) =>
                setScoringDraft({ ...scoringDraft, speedTieBreaker: e.target.checked })
              }
              className="accent-[#FF69AF]"
            />
            Enable Speed Tie-Breaker Bonus
          </label>

          <button
            type="submit"
            className="rounded-xl bg-[#FF69AF] px-5 py-2.5 font-display font-bold text-[#1c2030] cursor-pointer"
          >
            Save Scoring Formula
          </button>
        </form>
      )}

      {/* TAB 4: LEADERBOARD */}
      {activeTab === 'leaderboard' && roomState && (
        <LeaderboardView entries={roomState.leaderboard} />
      )}
    </div>
  );
}
