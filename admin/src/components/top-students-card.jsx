import { useMemo } from "react";
import { Link } from "@/components/router-link";
import { Trophy, ArrowRight } from "lucide-react";
import { students as demoStudents } from "@/data/mock";
import { cn } from "@/lib/utils";

export function TopPerformingStudentsCard({
  users = [],
  sessions = [],
  loading = false,
  isDemo = false,
  highlightStudentId = null,
}) {
  const topStudents = useMemo(() => {
    const safeSessions = Array.isArray(sessions) ? sessions : [];
    const safeUsers = Array.isArray(users) ? users : [];

    if (safeSessions.length > 0) {
      const map = new Map();
      safeSessions.forEach((s) => {
        if (!s?.userId) return;
        const mins = Math.max(0, Number(s.minutes) || 0);
        if (!map.has(s.userId)) {
          const user = safeUsers.find((u) => String(u.id) === String(s.userId));
          map.set(s.userId, {
            id: s.userId,
            name: user?.name || `Aspirant ${String(s.userId).slice(-4)}`,
            minutes: 0,
          });
        }
        map.get(s.userId).minutes += mins;
      });

      const list = Array.from(map.values())
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 3);
      const maxMins = Math.max(1, list[0]?.minutes || 1);

      return list.map((item) => ({
        id: item.id,
        name: item.name,
        score: Math.min(100, Math.max(1, Math.round((item.minutes / maxMins) * 100))),
      }));
    }

    if (isDemo) {
      const maxHours = Math.max(1, ...demoStudents.map((s) => s.hours));
      return demoStudents.slice(0, 3).map((s, idx) => ({
        id: `demo-${idx}`,
        name: s.name,
        score: Math.round((s.hours / maxHours) * 100),
      }));
    }

    return [];
  }, [sessions, users, isDemo]);

  return (
    <section className="card-surface p-6 rounded-2xl border flex flex-col justify-between">
      <div className="flex items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-amber-500/10 text-amber-500 grid place-items-center">
            <Trophy size={17} />
          </div>
          <h3 className="text-base font-bold text-foreground">Top Performing Students</h3>
        </div>
        <Link
          to="/sessions"
          className="inline-flex items-center gap-1 rounded-full border bg-card px-3 py-1 text-xs font-semibold text-primary hover:bg-muted transition-colors"
        >
          View All <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-10 animate-pulse rounded-lg bg-muted/60" />
          ))}
        </div>
      ) : topStudents.length === 0 ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          No student study sessions recorded yet.
        </p>
      ) : (
        <ul className="space-y-4">
          {topStudents.map((stu, idx) => {
            const isCurrent = highlightStudentId && String(stu.id) === String(highlightStudentId);
            return (
              <li key={stu.id} className="flex items-center gap-3.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#6D4AFF]/15 text-xs font-bold text-[#6D4AFF]">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  {String(stu.id).startsWith("demo-") ? (
                    <p className="truncate text-sm font-semibold text-foreground">{stu.name}</p>
                  ) : (
                    <Link
                      to={`/students/${stu.id}`}
                      className={cn(
                        "block truncate text-sm font-semibold hover:text-primary hover:underline",
                        isCurrent ? "text-primary" : "text-foreground"
                      )}
                    >
                      {stu.name}
                    </Link>
                  )}
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#6D4AFF]/15">
                    <div
                      className="h-full rounded-full bg-[#6D4AFF] transition-all"
                      style={{ width: `${stu.score}%` }}
                    />
                  </div>
                </div>
                <span className="shrink-0 text-sm font-extrabold text-foreground">
                  {stu.score}%
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
