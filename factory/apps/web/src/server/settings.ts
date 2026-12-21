import "server-only";
import { db } from "./db";

/** A-02 / A-09 defaults marked [ברירת מחדל]. Stored in `settings`; Daniel can change them. */
export const DEFAULT_SETTINGS = {
  "auth.invitation_ttl_hours": 72,
  "auth.reset_ttl_minutes": 30,
  "auth.lock_max_failures": 5,
  "auth.lock_window_minutes": 15,
  "auth.lock_minutes": 15,
  "auth.session_idle_hours": 8,
  "auth.session_max_hours": 12,
  "sla.l1_minutes": 30,
  "sla.l2_minutes": 60,
  "sla.auto_transfer": false,
  "intake.rate_limit_per_minute": 30,
  "integration.sync_interval_minutes": 15,
  "integration.retry_limit": 3,
  "ai.enabled": true,
  "ai.requests_per_minute": 20,
  "ai.daily_requests_per_user": 200,
  "ai.timeout_ms": 5000,
  "ai.stale_source_hours": 24,
} as const;
export type SettingKey = keyof typeof DEFAULT_SETTINGS;

export async function getSetting<K extends SettingKey>(key: K): Promise<(typeof DEFAULT_SETTINGS)[K]> {
  const row = await db.setting.findUnique({ where: { key } });
  return (row?.value ?? DEFAULT_SETTINGS[key]) as (typeof DEFAULT_SETTINGS)[K];
}
