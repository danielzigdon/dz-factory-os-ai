"use client";
import { useEffect, useState } from "react";
type BoardData = { units: { label: string; station: string; state: string }[]; fetchedAt: string };
export function Board() {
  const [data, setData] = useState<BoardData | null>(null);
  const [state, setState] = useState<"loading" | "fresh" | "stale" | "denied">("loading");
  const [lastOk, setLastOk] = useState<string | null>(null);
  useEffect(() => {
    let alive = true, busy = false;
    async function refresh() {
      if (busy) return;
      busy = true;
      try {
        const r = await fetch("/api/board", { cache: "no-store", credentials: "same-origin" });
        if (!alive) return;
        if (r.status === 401 || r.status === 403) { setData(null); setLastOk(null); setState("denied"); return; }
        if (!r.ok) throw new Error("unavailable");
        const body = await r.json() as BoardData;
        if (alive) { setData(body); setState("fresh"); setLastOk(body.fetchedAt); }
      } catch {
        if (alive) { setData(null); setState("stale"); }
      } finally { busy = false; }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 15_000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  return <section className="space-y-3">
    <p role="status" className="text-text-secondary">{state === "loading" ? "טוענת נתונים…" : state === "denied" ? "ההרשאה פגה." : state === "stale" ? `הנתונים אינם עדכניים${lastOk ? ` · עדכון אחרון ${new Date(lastOk).toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem" })}` : ""}. אין להשתמש בסטטוס ישן כהוראת ביצוע. מנסה להתחבר מחדש.` : `עדכון אחרון · ${new Date(data!.fetchedAt).toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem" })}`}</p>
    {state === "fresh" && (data?.units.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.units.map((u) => <article key={u.label} className="rounded-card border border-border bg-surface p-4">
        <h2 className="text-xl font-semibold" dir="ltr">{u.label}</h2><p>{u.station} · {u.state}</p>
      </article>)}
    </div> : <p>אין יחידות פעילות.</p>)}
  </section>;
}
