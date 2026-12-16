import { Link } from "@/components/router-link";
import { useMemo, useState, useEffect } from "react";
import { Users, BookOpen, Timer, Clock, CheckCircle2, AlertTriangle, Info, Target, Ticket } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell, DemoBadge, Panel, ProgressBar, useToday } from "@/components/app-shell";
import { getLast7Days, getRecentSessions, getTasks, getWeeklyGoal, notifications, stats, subjects } from "@/data/mock";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

function KpiCard({ icon: Icon, label, value, subtext, to, ariaLabel, tone, loading, error }) {
  const iconNode = <Icon className="h-6 w-6" aria-hidden="true" />;
  const accessibleName = ariaLabel || (label ? `View ${label.toLowerCase()}` : "Navigate");

  const content = (
    <>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-muted-foreground group-hover:text-foreground transition-colors">
          {label}
        </p>
        {loading ? (
          <div className="mt-2 h-9 w-24 animate-pulse rounded-lg bg-muted/70" />
        ) : error ? (
          <p className="mt-2 text-sm font-semibold text-destructive">Failed to load</p>
        ) : (
          <p className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">{value}</p>
        )}
        {subtext && (
          <p className="mt-1 text-xs text-muted-foreground">{subtext}</p>
        )}
      </div>

      <div
        className={cn(
          "grid h-12 w-12 shrink-0 place-items-center rounded-xl transition-transform duration-200 group-hover:scale-105 shadow-xs",
          tone
        )}
        aria-hidden="true"
      >
        {iconNode}
      </div>
    </>
  );

  const cardClasses = cn(
    "card-surface group flex items-start justify-between gap-4 p-5 rounded-2xl border text-left",
    to && "transition-all duration-200 hover:border-primary/40 hover:shadow-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
  );

  if (to) {
    return (
      <Link
        to={to}
        aria-label={accessibleName}
        title={accessibleName}
        className={cardClasses}
      >
        {content}
      </Link>
    );
  }

  return <div className={cardClasses}>{content}</div>;
}

const statusCls = {
  Completed: "bg-success-soft text-success",
  "In progress": "bg-info-soft text-primary",
  Missed: "bg-danger-soft text-destructive",
};

function computeLast7DaysFromSessions(sessions = [], today = new Date()) {
  const result = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    d.setHours(0, 0, 0, 0);

    const nextD = new Date(d);
    nextD.setDate(d.getDate() + 1);

    const daySessions = sessions.filter((s) => {
      if (!s.startedAt) return false;
      const sDate = new Date(s.startedAt);
      return sDate >= d && sDate < nextD;
    });

    const totalMinutes = daySessions.reduce((acc, s) => acc + (Number(s.minutes) || 0), 0);
    const hours = parseFloat((totalMinutes / 60).toFixed(1));

    result.push({
      day: d.toLocaleDateString("en-IN", { weekday: "short" }),
      date: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      hours,
    });
  }
  return result;
}

function computeWeeklyGoal(days, targetHours = 50) {
  const completed = parseFloat(days.reduce((acc, d) => acc + (Number(d.hours) || 0), 0).toFixed(1));
  const remaining = Math.max(0, parseFloat((targetHours - completed).toFixed(1)));
  const percent = Math.min(100, Math.round((completed / targetHours) * 100));
  return { goal: targetHours, completed, remaining, percent };
}

export default function Dashboard({
  overview,
  users: externalUsers,
  subjects: externalSubjects,
  sessions: externalSessions,
  tasks: externalTasks,
  loading = false,
  error = "",
  onSignOut,
} = {}) {
  const isDemo = !overview && (!externalSessions || externalSessions.length === 0);
  const today = useToday();
  const days = useMemo(() => {
    if (!today) return [];
    if (externalSessions && externalSessions.length > 0) {
      return computeLast7DaysFromSessions(externalSessions, today);
    }
    return isDemo ? getLast7Days(today) : computeLast7DaysFromSessions([], today);
  }, [today, externalSessions, isDemo]);

  const defaultSessions = useMemo(() => (today ? getRecentSessions(today) : []), [today]);
  const goal = useMemo(() => {
    if (externalSessions && externalSessions.length > 0) {
      return computeWeeklyGoal(days, 50);
    }
    return isDemo ? getWeeklyGoal() : computeWeeklyGoal(days, 50);
  }, [days, externalSessions, isDemo]);

  const [tasks, setTasks] = useState(null);
  const taskList = tasks ?? externalTasks ?? (today ? getTasks(today) : []);
  const activeSubjects = externalSubjects ?? subjects;
  const subjectColor = Object.fromEntries(
    activeSubjects.map((s, idx) => [s.name, s.color || `var(--subject-${(idx % 4) + 1})`])
  );

  // Map real sessions with subject names if available from backend
  const displaySessions = useMemo(() => {
    if (externalSessions && externalSessions.length > 0) {
      return externalSessions.slice(0, 5).map((s) => {
        const matchedSubject = activeSubjects.find((sub) => sub.id === s.subjectId);
        const subjName = matchedSubject ? matchedSubject.name : "Study Session";
        const dateStr = s.startedAt ? new Date(s.startedAt).toLocaleDateString() : "Recent";
        const durationStr = s.minutes ? `${s.minutes}m` : "1m";
        const statusStr = s.focusScore !== undefined && s.focusScore !== null ? `${s.focusScore}% focus` : "Completed";
        return {
          id: s.id,
          title: `${subjName} · ${s.mode || "Pomodoro"}`,
          subject: subjName,
          date: dateStr,
          duration: durationStr,
          status: statusStr,
        };
      });
    }
    return isDemo ? defaultSessions : [];
  }, [externalSessions, activeSubjects, defaultSessions, isDemo]);

  // Accurate Backend Metrics:
  // 1. Total Students: count of student role accounts
  const studentCount =
    overview?.users ??
    (externalUsers ? externalUsers.filter((u) => u.role === "student").length : loading ? "..." : 0);

  // 2. Subjects count
  const subjectsCount =
    overview?.subjects ?? (activeSubjects ? activeSubjects.length : loading ? "..." : 0);

  // 3. Focus Sessions count
  const focusSessionsCount =
    overview?.sessions ?? (externalSessions ? externalSessions.length : loading ? "..." : 0);

  // 4. Support Tickets count & awaiting response
  const [ticketsList, setTicketsList] = useState(null);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [ticketsError, setTicketsError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem("abhyas_admin_token");
    if (!token) {
      setTicketsLoading(false);
      return;
    }
    const base = import.meta.env.VITE_API_URL
      ? String(import.meta.env.VITE_API_URL).trim().replace(/\/+$/, "")
      : (typeof window !== "undefined" && window.location?.hostname
          ? `http://${window.location.hostname}:4000/api`
          : "http://localhost:4000/api");
    setTicketsLoading(true);
    fetch(`${base}/admin/tickets`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        return j;
      })
      .then((data) => {
        if (!cancelled) {
          setTicketsList(Array.isArray(data) ? data : []);
          setTicketsError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setTicketsList([]);
          setTicketsError(err?.message || "Failed to load tickets");
        }
      })
      .finally(() => {
        if (!cancelled) setTicketsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const ticketsCount = Array.isArray(ticketsList) ? ticketsList.length : 0;
  const awaitingCount = Array.isArray(ticketsList)
    ? ticketsList.filter((t) => t.status !== "Resolved").length
    : 0;

  return (
    <AppShell title="Dashboard" onSignOut={onSignOut}>
      <div className="flex flex-col gap-6">
        {/* ── 4 SUMMARY METRIC CARDS ── */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            icon={Users}
            label="Total Students"
            value={String(studentCount)}
            to="/students"
            ariaLabel="View students"
            tone="bg-info-soft text-primary"
            loading={loading}
            error={error}
          />
          <KpiCard
            icon={BookOpen}
            label="Subjects"
            value={String(subjectsCount)}
            to="/syllabus"
            ariaLabel="View subjects"
            tone="bg-warning-soft text-warning"
            loading={loading}
            error={error}
          />
          <KpiCard
            icon={Timer}
            label="Focus Sessions"
            value={String(focusSessionsCount)}
            to="/sessions"
            ariaLabel="View focus sessions"
            tone="bg-success-soft text-success"
            loading={loading}
            error={error}
          />
          <KpiCard
            icon={Ticket}
            label="Support Tickets"
            value={ticketsLoading ? "..." : String(ticketsCount)}
            subtext={ticketsError ? "Could not load" : `${awaitingCount} awaiting response`}
            to="/tickets"
            ariaLabel="View support tickets"
            tone="bg-danger-soft text-destructive"
            loading={ticketsLoading}
            error={ticketsError}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
          <div className="flex flex-col gap-6 xl:col-span-3">
            <Panel title="Study Activity · Last 7 days" action={isDemo ? <DemoBadge /> : null}>
              <div className="h-64">
                {days.length === 0 ? (
                  <div className="h-full animate-pulse rounded-lg bg-muted" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={days} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
                      <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} />
                      <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} unit="h" />
                      <Tooltip
                        cursor={{ fill: "var(--accent)" }}
                        contentStyle={{ background: "var(--popover)", color: "var(--popover-foreground)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                        labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600 }}
                        itemStyle={{ color: "var(--popover-foreground)" }}
                        labelFormatter={(_, p) => (p?.[0]?.payload ? `${p[0].payload.day}, ${p[0].payload.date}` : "")}
                        formatter={(v) => [`${v} hours`, "Studied"]}
                      />
                      <Bar dataKey="hours" fill="var(--chart-1)" radius={[6, 6, 0, 0]} maxBarSize={44} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Panel>

            <Panel title="Weekly Study Goal" action={isDemo ? <DemoBadge /> : null}>
              <div className="flex flex-col items-center gap-6 sm:flex-row">
                <div
                  className="relative grid h-32 w-32 shrink-0 place-items-center rounded-full"
                  style={{ background: `conic-gradient(var(--primary) ${goal.percent * 3.6}deg, var(--muted) 0)` }}
                >
                  <div className="grid h-24 w-24 place-items-center rounded-full bg-card">
                    <div className="text-center">
                      <p className="text-2xl font-extrabold">{goal.percent}%</p>
                      <p className="text-[11px] text-muted-foreground">of goal</p>
                    </div>
                  </div>
                </div>
                <div className="grid w-full grid-cols-3 gap-3">
                  {[
                    { l: "Weekly goal", v: `${goal.goal}h`, i: Target },
                    { l: "Completed", v: `${goal.completed}h`, i: CheckCircle2 },
                    { l: "Remaining", v: `${goal.remaining}h`, i: Clock },
                  ].map((x) => (
                    <div key={x.l} className="rounded-lg border bg-muted/50 p-3">
                      <x.i className="h-4 w-4 text-primary" />
                      <p className="mt-2 text-xl font-bold">{x.v}</p>
                      <p className="text-xs text-muted-foreground">{x.l}</p>
                    </div>
                  ))}
                  <div className="col-span-3">
                    <ProgressBar value={goal.percent} />
                  </div>
                </div>
              </div>
            </Panel>
          </div>

          <div className="flex flex-col gap-6 xl:col-span-2">
            <Panel title="Subject-wise Progress" action={isDemo ? <DemoBadge /> : null}>
              <ul className="flex flex-col gap-4">
                {activeSubjects.map((s, idx) => {
                  const color = s.color || `var(--subject-${(idx % 4) + 1})`;
                  const progress = s.progress ?? (s.topics > 0 ? Math.round(((s.completed || 0) / s.topics) * 100) : 0);
                  const topicsLabel = typeof s.topics === "number" ? `${s.completed || 0} / ${s.topics} topics` : s.topics || "";
                  return (
                    <li key={s.id || s.name}>
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
                        <span className="flex min-w-0 items-center gap-2 font-semibold">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
                          <span className="truncate">{s.name}</span>
                        </span>
                        <span className="shrink-0 font-bold">{progress}%</span>
                      </div>
                      <ProgressBar value={progress} color={color} />
                      {topicsLabel && <p className="mt-1 text-xs text-muted-foreground">{topicsLabel}</p>}
                    </li>
                  );
                })}
              </ul>
            </Panel>

            <Panel title="Recent Study Sessions" action={isDemo ? <DemoBadge /> : null} className="flex-1">
              {displaySessions.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No sessions recorded yet.</p>
              ) : (
                <ul className="divide-y">
                  {displaySessions.map((s) => {
                    const color = subjectColor[s.subject] || "var(--primary)";
                    const dateStr = s.date || (s.startedAt ? s.startedAt.slice(0, 10) : "");
                    const durationStr = s.duration || (s.minutes ? `${s.minutes}m` : "");
                    const titleStr = s.title || `Session (${durationStr || "Focus"})`;
                    const statusStr = s.status || "Completed";
                    return (
                      <li key={s.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                        <span className="h-9 w-1 shrink-0 rounded-full" style={{ background: color }} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{titleStr}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {[s.subject, dateStr, durationStr].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        <span className={cn("shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold", statusCls[statusStr] || statusCls.Completed)}>
                          {statusStr}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel title="Upcoming Tasks" action={isDemo ? <DemoBadge /> : null}>
            <ul className="flex flex-col gap-2">
              {taskList.map((t) => (
                <li key={t.id} className="flex items-center gap-3 rounded-lg border bg-card/60 p-3">
                  <Checkbox checked={t.done} onCheckedChange={(v) => setTasks(taskList.map((x) => (x.id === t.id ? { ...x, done: !!v } : x)))} />
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm font-medium", t.done && "line-through text-muted-foreground")}>{t.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.subject} · Due {t.due}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="System & Sync Status" action={isDemo ? <DemoBadge /> : null}>
            <div className="flex flex-col gap-3 text-sm">
              <div className="flex items-center justify-between rounded-lg border bg-muted/40 p-3">
                <span className="font-medium">Backend API</span>
                {error ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-destructive">
                    <span className="h-2 w-2 rounded-full bg-destructive" /> Disconnected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-success">
                    <span className="h-2 w-2 rounded-full bg-success" /> Connected
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between rounded-lg border bg-muted/40 p-3">
                <span className="font-medium">Total Registered Students</span>
                <span className="font-bold">{studentCount} active</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border bg-muted/40 p-3">
                <span className="font-medium">Active Curriculum Subjects</span>
                <span className="font-bold">{subjectsCount} subjects</span>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </AppShell>
  );
}
