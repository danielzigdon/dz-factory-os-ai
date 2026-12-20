// Synthetic seed only. Every name is marked (דמו); no real customer, ID, phone or price.
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { MATRIX, normalizeBusinessId, normalizeEmail, normalizePhone, requiresMfa } from "@yc/domain";
import { createDb } from "./index";

const db = createDb();

const SETTINGS: Record<string, unknown> = {
  "auth.invitation_ttl_hours": 72, "auth.reset_ttl_minutes": 30, "auth.lock_max_failures": 5,
  "auth.lock_window_minutes": 15, "auth.lock_minutes": 15, "auth.session_idle_hours": 8,
  "auth.session_max_hours": 12, "sla.l1_minutes": 30, "sla.l2_minutes": 60, "sla.auto_transfer": false,
  "intake.rate_limit_per_minute": 30,
};

const USERS = [
  { email: "manager@demo.test", name: "מנהלת (דמו)", role: "manager", teamId: "sales" },
  { email: "noa@demo.test", name: "נועה (דמו)", role: "sales", teamId: "sales" },
  { email: "yoav@demo.test", name: "יואב (דמו)", role: "sales", teamId: "sales" },
  { email: "deputy@demo.test", name: "ממלא מקום (דמו)", role: "deputy", teamId: "sales" },
  { email: "floor@demo.test", name: "מוביל ייצור (דמו)", role: "production_lead", teamId: "floor" },
  { email: "operator@demo.test", name: "מפעיל (דמו)", role: "operator", teamId: "floor" },
  { email: "quality@demo.test", name: "איכות (דמו)", role: "quality", teamId: "floor" },
  { email: "warehouse@demo.test", name: "מחסן (דמו)", role: "warehouse", teamId: "floor" },
  { email: "finance@demo.test", name: "כספים (דמו)", role: "finance", teamId: "office" },
  { email: "tv@demo.test", name: "לוח (דמו)", role: "tv", teamId: "floor" },
  { email: "admin@demo.test", name: "מנהל הרשאות (דמו)", role: "user_admin", teamId: "office" },
];

const CUSTOMERS = [
  { legalName: "מבני פלדה אופק (דמו)", businessId: "516123452", phone: "050-100-0001", email: "office@ofek.demo.test" },
  { legalName: "מעקות השרון (דמו)", businessId: null, phone: "050-100-0002", email: "info@sharon.demo.test" },
  { legalName: "מסגריית הדרום (דמו)", businessId: null, phone: "08-6000003", email: null },
];

async function main() {
  const password = process.env.SEED_DEMO_PASSWORD ?? randomBytes(12).toString("base64url");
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
  const hash = await hashPassword(password);
  for (const u of USERS) {
    const user = await db.user.upsert({ where: { email: u.email }, update: {}, create: { ...u, emailVerified: true } });
    const has = await db.account.findFirst({ where: { userId: user.id, providerId: "credential" } });
    if (!has) await db.account.create({ data: { userId: user.id, accountId: user.id, providerId: "credential", password: hash } });
  }
  for (const c of CUSTOMERS) {
    const bid = normalizeBusinessId(c.businessId);
    const exists = await db.customer.findFirst({ where: { legalName: c.legalName } });
    if (!exists) {
      await db.customer.create({
        data: { legalName: c.legalName, businessId: bid.valid, businessIdRaw: bid.raw, phoneNormalized: normalizePhone(c.phone), emailNormalized: normalizeEmail(c.email) },
      });
    }
  }
  if (!process.env.SEED_DEMO_PASSWORD) console.log(`Demo password for all seeded users (local only): ${password}`);
  console.log("seed done");
}

main().finally(() => db.$disconnect());
