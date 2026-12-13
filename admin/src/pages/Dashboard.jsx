import { Link } from "@/components/router-link";
import { useState, useEffect } from "react";
import { Users, BookOpen, Timer, Ticket } from "lucide-react";
import { AppShell, DemoBadge, Panel } from "@/components/app-shell";
import { SubjectPerformanceCard } from "@/components/subject-performance-card";
import { TopPerformingStudentsCard } from "@/components/top-students-card";
import { subjects } from "@/data/mock";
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
        {subtext && !loading && !error && (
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

export default function Dashboard({
  overview,
  users: externalUsers,
  subjects: externalSubjects,
  sessions: externalSessions,
  loading = false,
  error = "",
  onSignOut,
} = {}) {
  const isDemo = !overview && (!externalSessions || externalSessions.length === 0);
  const activeSubjects = externalSubjects ?? subjects;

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
  const [ticketsLoading, setTicketsLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem("abhyas_admin_token");
    if (!token) return;
    setTicketsLoading(true);
    const API =
      import.meta.env.VITE_API_URL ||
      (typeof window !== "undefined" && window.location?.hostname
        ? window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
          ? "http://localhost:4000/api"
          : `http://${window.location.hostname}:4000/api`
        : "http://localhost:4000/api");
    fetch(`${API}/admin/tickets`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data)) {
          setTicketsList(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setTicketsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const ticketsCount =
    ticketsList !== null
      ? ticketsList.length
      : isDemo
        ? 12
        : 0;

  const awaitingCount =
    ticketsList !== null
      ? ticketsList.filter((t) => t.status !== "Resolved").length
      : isDemo
        ? 3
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
            value={String(ticketsCount)}
            subtext={awaitingCount > 0 ? `${awaitingCount} awaiting response` : "All tickets resolved"}
            to="/tickets"
            ariaLabel="View support tickets"
            tone="bg-danger-soft text-destructive"
            loading={loading || (ticketsLoading && ticketsList === null)}
            error={error}
          />
        </div>

        {/* ── TOP PERFORMING STUDENTS & SUBJECT-WISE PERFORMANCE ── */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <TopPerformingStudentsCard
            users={externalUsers}
            sessions={externalSessions}
            loading={loading}
            isDemo={isDemo}
          />

          <SubjectPerformanceCard
            sessions={externalSessions}
            subjects={activeSubjects}
            loading={loading}
          />
        </div>

        <Panel title="System & Sync Status" action={isDemo ? <DemoBadge /> : null}>
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex items-center justify-between rounded-lg border bg-muted/40 p-3">
              <span className="font-medium">Backend API</span>
              {error ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-destructive">
                  <span className="h-2 w-2 rounded-full bg-destructive" /> Error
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
    </AppShell>
  );
}
