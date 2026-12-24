// Role permissions and default settings: the same for the synthetic seed and a real local install.
import { MATRIX, requiresMfa } from "@yc/domain";
import type { PrismaClient } from "./generated/prisma/client";

export const SETTINGS: Record<string, unknown> = {
  "auth.invitation_ttl_hours": 72, "auth.reset_ttl_minutes": 30, "auth.lock_max_failures": 5,
  "auth.lock_window_minutes": 15, "auth.lock_minutes": 15, "auth.session_idle_hours": 8,
  "auth.session_max_hours": 12, "sla.l1_minutes": 30, "sla.l2_minutes": 60, "sla.auto_transfer": false,
  "intake.rate_limit_per_minute": 30,
};

export async function applyBaseData(db: PrismaClient) {
  for (const [role, grants] of Object.entries(MATRIX)) {
    for (const gr of grants) {
      await db.rolePermission.upsert({
        where: { role_resource_action: { role, resource: gr.resource, action: gr.action } },
        update: { scope: gr.scope, requiresMfa: requiresMfa(role) },
        create: { role, resource: gr.resource, action: gr.action, scope: gr.scope, requiresMfa: requiresMfa(role) },
      });
    }
  }
  for (const [key, value] of Object.entries(SETTINGS)) {
    await db.setting.upsert({ where: { key }, update: {}, create: { key, value: value as never } });
  }
}
