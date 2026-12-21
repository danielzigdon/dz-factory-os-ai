"use client";
import { useState, useTransition } from "react";
import type { AssistantResponse, Intent } from "@/server/assistant";
import { btnPrimary, Card, input } from "@/components/ui";
import { askAction } from "./actions";

const LABEL: Record<Intent, string> = { risk: "אילו הזמנות בסיכון?", stock: "מה יתרת האבקה?", unhandled: "אילו פניות טרם טופלו?", price: "ממה מורכב המחיר?", bottlenecks: "היכן יש עומס?", prospects: "איתור לקוחות סינתטי" };
const WARN: Record<string, string> = { NO_SOURCE: "אין מקור", STALE_SOURCE: "מקור ישן", CONFLICTING_SOURCE: "נתונים סותרים", INSTRUCTION_REMOVED: "הוסר טקסט חשוד", TIMEOUT: "תם הזמן" };
const ERR: Record<string, string> = { FORBIDDEN: "אין הרשאה או שהעוזרת כבויה.", RATE_LIMITED: "יותר מדי בקשות בדקה. נסו שוב בעוד רגע.", DAILY_LIMIT: "הגעתם למגבלת הבקשות היומית.", INVALID_INPUT: "יש לבחור הזדמנות." };
export function AssistantForm({ options }: { options: { intents: Intent[]; opportunities: { id: string; label: string }[] } }) {
  const [intent, setIntent] = useState<Intent>(options.intents[0] ?? "risk");
  const [data, setData] = useState<AssistantResponse | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  return <div className="space-y-3">
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setError(""); setData(null);
      start(async () => {
        const r = await askAction(intent, String(f.get("opportunityId") ?? ""));
        if (r.error) setError(r.error); else setData(r.data ?? null);
      });
    }}>
      <label className="block text-sm">שאלה<select className={input} value={intent} onChange={(e) => { setIntent(e.target.value as Intent); setData(null); }}>
        {options.intents.map((i) => <option key={i} value={i}>{LABEL[i]}</option>)}
      </select></label>
      {intent === "price" && <label className="block text-sm">הזדמנות<select name="opportunityId" required defaultValue="" className={input}>
        <option value="" disabled>בחירה</option>{options.opportunities.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select></label>}
      <button className={btnPrimary} disabled={pending || !options.intents.length}>בדיקת מקורות</button>
    </form>
    {error && <p role="alert" className="text-danger">לא ניתן להציג תשובה · {ERR[error] ?? error}</p>}
    {data && <Card className="space-y-2"><h2 className="font-semibold">{data.title}</h2>
      {data.warnings.length > 0 && <ul aria-label="אזהרות" className="flex flex-wrap gap-2">{data.warnings.map((w) => <li key={w} className="rounded-full border border-warning px-2 text-xs text-warning">{WARN[w] ?? w}</li>)}</ul>}
      <p className="text-sm text-text-secondary">{data.note}</p>
      <p className="text-xs">נבדק {new Date(data.asOf).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}</p>
      <ul className="divide-y divide-border">{data.rows.map((r, i) => <li key={i} className="py-2">
        <p>{r.detail}</p><p className="break-all text-xs text-text-secondary">מקור {r.source} · {r.version}</p>
      </li>)}</ul>
    </Card>}
  </div>;
}
