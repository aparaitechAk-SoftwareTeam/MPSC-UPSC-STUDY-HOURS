import { useMemo } from "react";
import { PieChart as PieChartIcon } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

const DONUT_COLORS = ["#6D4AFF", "#3B82F6", "#10C479", "#F97316", "#A855F7"];

export function SubjectPerformanceCard({
  sessions = [],
  subjects = [],
  title = "Subject-wise Performance",
  loading = false,
}) {
  const { items, centerPercent, centerLabel } = useMemo(() => {
    const safeSessions = Array.isArray(sessions) ? sessions : [];
    const safeSubjects = Array.isArray(subjects) ? subjects : [];

    if (safeSessions.length > 0) {
      const map = new Map();
      let totalMins = 0;
      let focusSum = 0;

      safeSessions.forEach((s) => {
        const mins = Math.max(0, Number(s.minutes) || 0);
        if (mins <= 0) return;
        const sid = s.subjectId || "general";
        totalMins += mins;
        focusSum += Number(s.focusScore ?? 90);
        if (!map.has(sid)) {
          const matched = safeSubjects.find((sub) => String(sub.id) === String(sid));
          map.set(sid, {
            id: sid,
            name: matched ? matched.name : "General Studies",
            minutes: 0,
            topics: Number(matched?.topics) || 0,
            completed: Number(matched?.completed) || 0,
          });
        }
        map.get(sid).minutes += mins;
      });

      const sorted = Array.from(map.values())
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 4);

      if (sorted.length > 0 && totalMins > 0) {
        const mapped = sorted.map((item, idx) => ({
          ...item,
          color: DONUT_COLORS[idx % DONUT_COLORS.length],
          percent: Math.max(1, Math.round((item.minutes / totalMins) * 100)),
          value: item.minutes,
        }));

        const avgFocus = Math.round(focusSum / safeSessions.length);
        return {
          items: mapped,
          centerPercent: avgFocus,
          centerLabel: "Avg Focus",
        };
      }
    }

    // Fallback to subject progress when no sessions are recorded yet
    const topicSubjects = safeSubjects
      .map((s, idx) => {
        const totalTopics = Number(s.topics) || 0;
        const completedTopics = Number(s.completed) || 0;
        const pct =
          s.progress ??
          (totalTopics > 0 ? Math.round((completedTopics / totalTopics) * 100) : 0);
        return {
          id: s.id || s.name,
          name: s.name,
          percent: pct,
          value: Math.max(pct, 1),
          color: DONUT_COLORS[idx % DONUT_COLORS.length],
        };
      })
      .sort((a, b) => b.percent - a.percent)
      .slice(0, 4);

    const avgPct =
      topicSubjects.length > 0
        ? Math.round(topicSubjects.reduce((acc, s) => acc + s.percent, 0) / topicSubjects.length)
        : 0;

    return {
      items: topicSubjects,
      centerPercent: avgPct,
      centerLabel: "Overall Completion",
    };
  }, [sessions, subjects]);

  return (
    <section className="card-surface p-6 rounded-2xl border flex flex-col justify-between">
      <div className="flex items-center gap-2.5 mb-4">
        <div className="h-8 w-8 rounded-lg bg-[#6D4AFF]/10 text-[#6D4AFF] grid place-items-center">
          <PieChartIcon size={17} />
        </div>
        <h3 className="text-base font-bold text-foreground">{title}</h3>
      </div>

      {loading ? (
        <div className="h-44 animate-pulse rounded-xl bg-muted/60" />
      ) : items.length === 0 ? (
        <p className="py-12 text-center text-xs text-muted-foreground">
          No subject performance data recorded yet.
        </p>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-6">
          {/* Donut Chart */}
          <div className="relative h-44 w-44 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={items}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={76}
                  paddingAngle={2}
                  stroke="none"
                >
                  {items.map((entry) => (
                    <Cell key={entry.id} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "var(--popover)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                  formatter={(_, __, props) => [`${props?.payload?.percent ?? 0}%`, props?.payload?.name || ""]}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-2xl font-extrabold tracking-tight text-foreground">
                {centerPercent}%
              </span>
              <span className="text-[10px] font-medium text-muted-foreground leading-tight max-w-[72px]">
                {centerLabel}
              </span>
            </div>
          </div>

          {/* Right-hand Legend */}
          <ul className="w-full flex-1 space-y-3">
            {items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="truncate font-medium text-foreground">{item.name}</span>
                </span>
                <span className="shrink-0 font-bold text-foreground">{item.percent}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
