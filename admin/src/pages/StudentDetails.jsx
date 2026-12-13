import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Timer,
  Clock,
  CheckCircle2,
  BookOpen,
  Copy,
  Check,
  RefreshCw,
  Trophy,
  Activity,
  AlertCircle,
  Mail,
  Shield,
  BarChart3,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell, useToday } from '@/components/app-shell';
import { SubjectPerformanceCard } from '@/components/subject-performance-card';
import { TopPerformingStudentsCard } from '@/components/top-students-card';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const API =
  import.meta.env.VITE_API_URL ||
  (typeof window !== 'undefined' && window.location?.hostname
    ? window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
      ? 'http://localhost:4000/api'
      : `http://${window.location.hostname}:4000/api`
    : 'http://localhost:4000/api');

const DAILY_TARGET_HOURS = 8;

function toLocalDateKey(dateInput) {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    return String(dateInput).slice(0, 10);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function StudentDetailsPage({ data = {}, loading = false, load, onSignOut }) {
  const { studentId } = useParams();
  const navigate = useNavigate();

  // Local state for independent fetching if refreshed directly
  const [localUsers, setLocalUsers] = useState(data.users || []);
  const [localSessions, setLocalSessions] = useState(data.sessions || []);
  const [localSubjects, setLocalSubjects] = useState(data.subjects || []);
  const [localPlans, setLocalPlans] = useState(data.plans || []);
  const [localLoading, setLocalLoading] = useState(!data.users?.length);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState(false);

  // Graph controls: auto/active/7d/30d, and auto/daily8h/planned target
  const [rangeView, setRangeView] = useState('auto'); // 'auto' | 'active' | '7d' | '30d'
  const [targetMode, setTargetMode] = useState('auto'); // 'auto' | 'daily8h' | 'planned'

  // Fetch data if accessed via direct URL or page refresh
  useEffect(() => {
    let cancelled = false;

    async function fetchStudentData() {
      const token = localStorage.getItem('abhyas_admin_token');
      if (!token) {
        setError('Authentication required');
        return;
      }

      if (data.users?.length) {
        setLocalUsers(data.users);
        setLocalSessions(data.sessions || []);
        setLocalSubjects(data.subjects || []);
        setLocalPlans(data.plans || []);
        setLocalLoading(false);
        return;
      }

      try {
        setLocalLoading(true);
        setError('');
        const [usersRes, sessionsRes, subjectsRes, plansRes] = await Promise.all([
          fetch(`${API}/admin/users`, { headers: { Authorization: `Bearer ${token}` } }),
          fetch(`${API}/admin/sessions`, { headers: { Authorization: `Bearer ${token}` } }),
          fetch(`${API}/admin/subjects`, { headers: { Authorization: `Bearer ${token}` } }),
          fetch(`${API}/admin/plans`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
        ]);

        if (!usersRes.ok || !sessionsRes.ok || !subjectsRes.ok) {
          throw new Error('Failed to retrieve student records from server');
        }

        const [users, sessions, subjects, plans] = await Promise.all([
          usersRes.json(),
          sessionsRes.json(),
          subjectsRes.json(),
          plansRes && plansRes.ok ? plansRes.json() : Promise.resolve([]),
        ]);

        if (!cancelled) {
          setLocalUsers(users);
          setLocalSessions(sessions);
          setLocalSubjects(subjects);
          setLocalPlans(Array.isArray(plans) ? plans : []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Unable to load student information.');
        }
      } finally {
        if (!cancelled) setLocalLoading(false);
      }
    }

    fetchStudentData();

    return () => {
      cancelled = true;
    };
  }, [studentId, data.users, data.sessions, data.subjects, data.plans]);

  // Locate the student
  const student = useMemo(() => {
    return localUsers.find((u) => String(u.id) === String(studentId));
  }, [localUsers, studentId]);

  // Filter this student's sessions and plans
  const studentSessions = useMemo(() => {
    return (localSessions || []).filter((s) => String(s.userId) === String(studentId));
  }, [localSessions, studentId]);

  const studentPlans = useMemo(() => {
    return (localPlans || []).filter((p) => String(p.userId) === String(studentId));
  }, [localPlans, studentId]);

  // Overall KPI calculations for this student
  const stats = useMemo(() => {
    if (!studentSessions.length) {
      return {
        totalMinutes: 0,
        totalHours: '0.0',
        sessionCount: 0,
        avgFocus: 0,
        topSubject: null,
        lastActive: null,
      };
    }

    const totalMinutes = studentSessions.reduce((acc, s) => acc + (Number(s.minutes) || 0), 0);
    const totalHours = (totalMinutes / 60).toFixed(1);
    const avgFocus = Math.round(
      studentSessions.reduce((acc, s) => acc + (Number(s.focusScore) || 90), 0) / studentSessions.length
    );

    const subjectMins = {};
    let latestTimestamp = 0;

    studentSessions.forEach((s) => {
      const sid = s.subjectId || 'general';
      subjectMins[sid] = (subjectMins[sid] || 0) + (Number(s.minutes) || 0);

      const t = new Date(s.startedAt || 0).getTime();
      if (t > latestTimestamp) latestTimestamp = t;
    });

    let topSubject = null;
    let maxMins = -1;
    Object.entries(subjectMins).forEach(([sid, mins]) => {
      if (mins > maxMins) {
        maxMins = mins;
        const subj = localSubjects.find((sub) => String(sub.id) === String(sid));
        topSubject = {
          name: subj ? subj.name : 'General Studies',
          paper: subj ? subj.paper : 'General',
          hours: (mins / 60).toFixed(1),
        };
      }
    });

    return {
      totalMinutes,
      totalHours,
      sessionCount: studentSessions.length,
      avgFocus,
      topSubject,
      lastActive: latestTimestamp ? new Date(latestTimestamp) : null,
    };
  }, [studentSessions, localSubjects]);

  const nowToday = useToday();
  const todayKey = toLocalDateKey(nowToday || new Date());

  // Build Target vs Actual Study Hours graph data
  const comparisonChart = useMemo(() => {
    const today = nowToday ? new Date(nowToday) : new Date();
    today.setHours(0, 0, 0, 0);

    const actualByDate = new Map();
    const plannedByDate = new Map();
    let latestSessionDate = null;

    studentSessions.forEach((s) => {
      const key = toLocalDateKey(s.startedAt);
      if (!key) return;
      const mins = Math.max(0, Number(s.minutes) || 0);
      actualByDate.set(key, (actualByDate.get(key) || 0) + mins);
      const d = new Date(`${key}T00:00:00`);
      if (!Number.isNaN(d.getTime()) && (!latestSessionDate || d > latestSessionDate)) {
        latestSessionDate = d;
      }
    });

    studentPlans.forEach((p) => {
      const key = toLocalDateKey(p.date);
      if (!key) return;
      const mins = Math.max(0, Number(p.minutes) || 0);
      plannedByDate.set(key, (plannedByDate.get(key) || 0) + mins);
    });

    // Check if student has sessions in the last 7 calendar days ending today
    let hasRecent7d = false;
    for (let i = 0; i < 7; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      if ((actualByDate.get(toLocalDateKey(d)) || 0) > 0) {
        hasRecent7d = true;
        break;
      }
    }

    const effectiveRange =
      rangeView === 'auto' ? (hasRecent7d ? '7d' : actualByDate.size > 0 ? 'active' : '7d') : rangeView;

    let dayBuckets = [];
    if (effectiveRange === 'active') {
      const activeKeys = Array.from(actualByDate.keys()).sort().slice(-7);
      dayBuckets = activeKeys.map((dateKey) => {
        const d = new Date(`${dateKey}T00:00:00`);
        return {
          dateKey,
          day: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
          fullDate: d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
          actualMinutes: actualByDate.get(dateKey) || 0,
          plannedMinutes: plannedByDate.get(dateKey) || 0,
        };
      });
    } else {
      const numDays = effectiveRange === '30d' ? 28 : 7;
      let anchorEnd = today;
      if (effectiveRange === '30d' && latestSessionDate) {
        const diffDays = Math.floor((today.getTime() - latestSessionDate.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays >= 28) {
          anchorEnd = latestSessionDate;
        }
      }
      for (let i = numDays - 1; i >= 0; i--) {
        const d = new Date(anchorEnd);
        d.setDate(anchorEnd.getDate() - i);
        const dateKey = toLocalDateKey(d);
        dayBuckets.push({
          dateKey,
          day: d.toLocaleDateString('en-IN', { weekday: 'short' }),
          fullDate: d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
          actualMinutes: actualByDate.get(dateKey) || 0,
          plannedMinutes: plannedByDate.get(dateKey) || 0,
        });
      }
    }

    const hasPlansInRange = dayBuckets.some((b) => b.plannedMinutes > 0);
    const effectiveMode =
      targetMode === 'auto' ? (hasPlansInRange ? 'planned' : 'daily8h') : targetMode;

    let chartData = [];
    if (effectiveRange === '30d') {
      for (let w = 0; w < 4; w++) {
        const slice = dayBuckets.slice(w * 7, (w + 1) * 7);
        const weekActualMins = slice.reduce((acc, r) => acc + r.actualMinutes, 0);
        const weekPlannedMins = slice.reduce((acc, r) => acc + r.plannedMinutes, 0);
        const actualHours =
          effectiveMode === 'daily8h'
            ? parseFloat((weekActualMins / 60 / 7).toFixed(1))
            : parseFloat((weekActualMins / 60).toFixed(1));
        const targetHours =
          effectiveMode === 'daily8h'
            ? DAILY_TARGET_HOURS
            : parseFloat((weekPlannedMins / 60).toFixed(1));
        const rangeLabel =
          slice.length > 0 ? `${slice[0].fullDate} – ${slice[slice.length - 1].fullDate}` : `Week ${w + 1}`;
        chartData.push({
          day: `Week ${w + 1}`,
          fullDate:
            effectiveMode === 'daily8h'
              ? `Week ${w + 1} Avg/Day (${rangeLabel})`
              : `Week ${w + 1} Total (${rangeLabel})`,
          actualHours,
          targetHours,
        });
      }
    } else {
      chartData = dayBuckets.map((b) => {
        const actualHours = parseFloat((b.actualMinutes / 60).toFixed(1));
        const targetHours =
          effectiveMode === 'daily8h'
            ? DAILY_TARGET_HOURS
            : parseFloat((b.plannedMinutes / 60).toFixed(1));

        return {
          day: b.day,
          fullDate: b.fullDate,
          actualHours,
          targetHours,
        };
      });
    }

    return {
      chartData,
      hasPlansInRange,
      effectiveMode,
      effectiveRange,
    };
  }, [studentSessions, studentPlans, rangeView, targetMode, todayKey]);

  const handleCopyId = () => {
    if (student?.id) {
      navigator.clipboard.writeText(student.id);
      setCopiedId(true);
      toast.success('Student ID copied to clipboard');
      setTimeout(() => setCopiedId(false), 2000);
    }
  };

  const handleRefresh = async () => {
    if (load) await load();
  };

  return (
    <AppShell title={student ? `${student.name} · Student Details` : 'Student Details'} onSignOut={onSignOut}>
      <div className="flex flex-col gap-6">
        {/* Navigation Breadcrumb & Back Action */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/students')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-colors shadow-xs"
            >
              <ArrowLeft size={14} /> Back to Students
            </button>
            <div className="flex items-center gap-2 text-xs text-muted-foreground font-medium">
              <span>Management</span>
              <span>/</span>
              <Link to="/students" className="hover:text-foreground transition-colors">
                Students
              </Link>
              <span>/</span>
              <span className="text-foreground font-semibold line-clamp-1">
                {student ? student.name : `Student ${studentId}`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading || localLoading}
              className="h-9 px-3 rounded-xl border bg-card hover:bg-muted text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors inline-flex items-center gap-1.5 shadow-xs"
            >
              <RefreshCw size={14} className={loading || localLoading ? 'animate-spin' : ''} />
              <span>Refresh Records</span>
            </button>
          </div>
        </div>

        {/* LOADING STATE */}
        {localLoading && (
          <div className="card-surface p-12 rounded-2xl border text-center space-y-3">
            <RefreshCw className="h-8 w-8 mx-auto animate-spin text-primary" />
            <h3 className="text-base font-bold text-foreground">Loading student details...</h3>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              Retrieving student profile and study metrics.
            </p>
          </div>
        )}

        {/* ERROR OR NOT FOUND STATE */}
        {!localLoading && (!student || error) && (
          <div className="card-surface p-10 rounded-2xl border text-center space-y-4 max-w-lg mx-auto">
            <div className="h-12 w-12 rounded-2xl bg-destructive/10 text-destructive grid place-items-center mx-auto">
              <AlertCircle size={24} />
            </div>
            <h3 className="text-lg font-bold text-foreground">Student Account Not Found</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {error ||
                `No student account matches the ID "${studentId}". The account may have been removed or the link is invalid.`}
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => navigate('/students')}
                className="px-4 py-2 rounded-xl bg-primary text-primary-foreground font-semibold text-xs hover:opacity-90 transition-opacity inline-flex items-center gap-1.5"
              >
                <ArrowLeft size={14} /> Return to Students Directory
              </button>
            </div>
          </div>
        )}

        {/* SUCCESS: STUDENT DETAILS DISPLAY */}
        {!localLoading && student && (
          <>
            {/* Profile Header Card */}
            <div className="card-surface p-6 rounded-2xl border shadow-xs relative overflow-hidden">
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
                <div className="flex items-start sm:items-center gap-4">
                  <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-primary/20 to-primary/10 text-primary font-black text-2xl grid place-items-center border border-primary/20 shadow-xs flex-shrink-0">
                    {student.name?.charAt(0).toUpperCase() || 'S'}
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-xl font-bold text-foreground">{student.name}</h1>
                      <span
                        className={cn(
                          'px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize',
                          student.role === 'admin'
                            ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20'
                            : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'
                        )}
                      >
                        {student.role || 'student'}
                      </span>
                      {stats.sessionCount > 0 ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 inline-flex items-center gap-1">
                          <Activity size={12} /> Active Aspirant
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground border">
                          Registered
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground pt-0.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Mail size={13} className="text-muted-foreground" />
                        <span className="text-foreground font-medium">{student.email}</span>
                      </span>

                      <span className="inline-flex items-center gap-1.5">
                        <Shield size={13} className="text-muted-foreground" />
                        <span className="font-mono text-muted-foreground">ID: {student.id}</span>
                        <button
                          type="button"
                          onClick={handleCopyId}
                          className="h-5 w-5 grid place-items-center rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                          title="Copy student ID"
                        >
                          {copiedId ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                        </button>
                      </span>

                      {stats.lastActive && (
                        <span className="inline-flex items-center gap-1.5">
                          <Clock size={13} className="text-muted-foreground" />
                          <span>
                            Last active:{' '}
                            {stats.lastActive.toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full md:w-auto">
                  <Link
                    to="/sessions"
                    className="w-full md:w-auto px-3.5 py-2 rounded-xl border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-colors inline-flex items-center justify-center gap-1.5 shadow-xs"
                  >
                    <Trophy size={14} className="text-amber-500" />
                    <span>View in Leaderboard</span>
                  </Link>
                </div>
              </div>
            </div>

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="card-surface p-5 rounded-2xl border">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Total Study Time
                  </span>
                  <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary grid place-items-center">
                    <Clock className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2 text-3xl font-extrabold text-foreground">{stats.totalHours}h</p>
                <p className="mt-1 text-xs text-muted-foreground">{stats.totalMinutes} total minutes recorded</p>
              </div>

              <div className="card-surface p-5 rounded-2xl border">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Completed Sessions
                  </span>
                  <div className="h-8 w-8 rounded-lg bg-emerald-500/10 text-emerald-500 grid place-items-center">
                    <Timer className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2 text-3xl font-extrabold text-foreground">{stats.sessionCount}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {stats.sessionCount === 1 ? '1 focus block' : `${stats.sessionCount} focus blocks logged`}
                </p>
              </div>

              <div className="card-surface p-5 rounded-2xl border">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Avg Focus Quality
                  </span>
                  <div className="h-8 w-8 rounded-lg bg-amber-500/10 text-amber-500 grid place-items-center">
                    <CheckCircle2 className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2 text-3xl font-extrabold text-foreground">
                  {stats.avgFocus ? `${stats.avgFocus}%` : '—'}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {stats.avgFocus >= 85
                    ? 'Excellent focus quality'
                    : stats.avgFocus >= 70
                    ? 'Consistent preparation'
                    : 'Needs attention'}
                </p>
              </div>

              <div className="card-surface p-5 rounded-2xl border">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Top Subject
                  </span>
                  <div className="h-8 w-8 rounded-lg bg-indigo-500/10 text-indigo-500 grid place-items-center">
                    <BookOpen className="h-4 w-4" />
                  </div>
                </div>
                <p className="mt-2 text-base font-bold text-foreground line-clamp-1">
                  {stats.topSubject ? stats.topSubject.name : 'None yet'}
                </p>
                <p className="mt-1 text-xs text-muted-foreground line-clamp-1">
                  {stats.topSubject ? `${stats.topSubject.hours}h · ${stats.topSubject.paper}` : 'No subject recorded'}
                </p>
              </div>
            </div>

            {/* Clean Target vs Actual Study Hours Graph */}
            <section className="card-surface p-6 rounded-2xl border">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-[#6D4AFF]/10 text-[#6D4AFF] grid place-items-center">
                    <BarChart3 size={17} />
                  </div>
                  <h3 className="text-base font-bold text-foreground">
                    Target vs Actual Study Hours
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  {/* Inline Dot Legend */}
                  <div className="flex items-center gap-4 text-xs font-medium text-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#6D4AFF]" />
                      Target Hours
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#10C479]" />
                      Actual Hours
                    </span>
                  </div>

                  {/* Clean Range & Target Selectors */}
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-[11px] font-medium">
                      {[
                        { key: 'daily8h', label: '8h Goal' },
                        { key: 'planned', label: 'Planned' },
                      ].map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setTargetMode(opt.key)}
                          className={cn(
                            'px-2.5 py-1 rounded-md transition-colors',
                            comparisonChart.effectiveMode === opt.key
                              ? 'bg-card text-foreground font-semibold shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-[11px] font-medium">
                      {[
                        { key: 'active', label: 'Active Days' },
                        { key: '7d', label: 'Last 7 Days' },
                        { key: '30d', label: 'Last 30 Days' },
                      ].map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setRangeView(opt.key)}
                          className={cn(
                            'px-2.5 py-1 rounded-md transition-colors',
                            comparisonChart.effectiveRange === opt.key
                              ? 'bg-card text-foreground font-semibold shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={comparisonChart.chartData}
                    margin={{ top: 22, right: 16, left: 4, bottom: 4 }}
                    barGap={8}
                  >
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                    <XAxis
                      dataKey="day"
                      tickLine={false}
                      axisLine={{ stroke: 'var(--border)' }}
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 12, fontWeight: 500 }}
                      dy={6}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={{ stroke: 'var(--border)' }}
                      tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
                      domain={[0, (dataMax) => Math.max(10, Math.ceil(dataMax + 1.5))]}
                      label={{
                        value: 'Study Hours',
                        angle: -90,
                        position: 'insideLeft',
                        offset: 6,
                        style: { fill: 'var(--muted-foreground)', fontSize: 12, textAnchor: 'middle' },
                      }}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--accent)', opacity: 0.4 }}
                      contentStyle={{
                        background: 'var(--popover)',
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        fontSize: 12,
                      }}
                      labelFormatter={(_, p) => (p?.[0]?.payload ? p[0].payload.fullDate : '')}
                      formatter={(value, name) => [`${value}h`, name]}
                    />
                    <Bar
                      dataKey="targetHours"
                      name="Target Hours"
                      fill="#6D4AFF"
                      radius={[8, 8, 0, 0]}
                      maxBarSize={52}
                    >
                      <LabelList
                        dataKey="targetHours"
                        position="top"
                        style={{ fill: 'var(--foreground)', fontSize: 12, fontWeight: 600 }}
                      />
                    </Bar>
                    <Bar
                      dataKey="actualHours"
                      name="Actual Hours"
                      fill="#10C479"
                      radius={[8, 8, 0, 0]}
                      maxBarSize={52}
                    >
                      <LabelList
                        dataKey="actualHours"
                        position="top"
                        style={{ fill: 'var(--foreground)', fontSize: 12, fontWeight: 600 }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <TopPerformingStudentsCard
                users={localUsers}
                sessions={localSessions}
                loading={localLoading}
                highlightStudentId={studentId}
              />

              <SubjectPerformanceCard
                sessions={studentSessions}
                subjects={localSubjects}
                loading={localLoading}
              />
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
