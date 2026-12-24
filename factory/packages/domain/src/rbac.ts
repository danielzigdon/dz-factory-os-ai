// Role/permission matrix (A-02, A-07, doc 26 §3). Pure data + checks; enforced server-side.
// Roles follow doc 26 §3. Values for roles beyond manager/sales/deputy are a proposal
// stored in roles_permissions so they can be changed without code.

export const ROLES = [
  "manager", "sales", "deputy", "production_lead", "operator",
  "warehouse", "quality", "finance", "user_admin", "tv",
] as const;
export type Role = (typeof ROLES)[number];

export type Scope = "own" | "team" | "all";
export type Action = "read" | "create" | "update" | "assign" | "merge" | "link" | "write" | "invite" | "approve" | "decide" | "deactivate" | "export";
export type Resource =
  | "leads" | "customers" | "tasks" | "interactions" | "users" | "settings" | "audit" | "delegations"
  | "quotes" | "approvals" | "supplier_prices" | "price_lists" | "margin" | "cost"
  | "assistant" | "orders" | "work_orders" | "shipments" | "production" | "stock" | "quality" | "tv_board" | "integration" | "reports"
  | "spare_parts" | "imports";

export interface Grant { resource: Resource; action: Action; scope: Scope }

const g = (resource: Resource, actions: Action[], scope: Scope): Grant[] => actions.map((action) => ({ resource, action, scope }));

const CRM_FULL: Grant[] = [
  ...g("leads", ["read", "create", "update", "assign", "merge", "link"], "all"),
  ...g("customers", ["read", "create", "update", "link"], "all"),
  ...g("tasks", ["read", "create", "update"], "all"),
  ...g("interactions", ["read", "create"], "all"),
];

export const MATRIX: Record<Role, Grant[]> = {
  manager: [ ...g("assistant", ["read"], "own"),
    ...CRM_FULL,
    ...g("users", ["read", "invite", "update", "deactivate"], "all"),
    ...g("settings", ["read", "write"], "all"),
    ...g("audit", ["read"], "all"),
    ...g("delegations", ["read", "create", "update"], "own"), // A-09 manual absence
    ...g("quotes", ["read", "create", "update", "approve"], "all"),
    ...g("approvals", ["read", "decide"], "all"),
    ...g("supplier_prices", ["read", "write"], "all"),
    ...g("price_lists", ["read", "write"], "all"),
    ...g("margin", ["read"], "all"),
    ...g("cost", ["read", "approve"], "all"),
    ...g("orders", ["read"], "all"),
    ...g("work_orders", ["read"], "all"),
    ...g("shipments", ["read"], "all"),
    ...g("production", ["read"], "all"),
    ...g("stock", ["read"], "all"),
    ...g("quality", ["read"], "all"),
    ...g("integration", ["read", "update"], "all"),
    ...g("reports", ["read"], "all"),
    ...g("spare_parts", ["read", "update"], "all"),
    ...g("imports", ["write"], "all"), // IMPORT-01: Excel import of customers, suppliers and spare parts
  ],
  sales: [ ...g("assistant", ["read"], "own"),
    ...g("leads", ["read", "create", "update"], "own"),
    ...g("customers", ["read", "create", "update"], "all"),
    ...g("tasks", ["read", "create", "update"], "own"),
    ...g("interactions", ["read", "create"], "own"),
    ...g("quotes", ["read", "create", "update"], "own"),
    ...g("orders", ["read"], "all"),
  ],
  // A-07: team scope for leads/tasks; no prices, margin, cost, approvals, users or settings.
  deputy: [ ...g("assistant", ["read"], "own"),
    ...g("leads", ["read", "assign", "update"], "team"),
    ...g("tasks", ["read", "create", "update"], "team"),
    ...g("customers", ["read"], "all"),
    ...g("interactions", ["read", "create"], "team"),
    ...g("quotes", ["read"], "team"),
  ],
  production_lead: [ ...g("assistant", ["read"], "own"),
    ...g("work_orders", ["read"], "all"),
    ...g("production", ["read", "update"], "all"),
    ...g("quality", ["read"], "all"),
    ...g("stock", ["read"], "all"),
    ...g("spare_parts", ["read"], "all"),
  ],
  operator: [ ...g("assistant", ["read"], "own"),...g("work_orders", ["read"], "all"), ...g("production", ["read", "update"], "own")],
  warehouse: [ ...g("assistant", ["read"], "own"),...g("stock", ["read", "update"], "all"), ...g("spare_parts", ["read", "update"], "all"), ...g("shipments", ["read", "update"], "all"), ...g("orders", ["read"], "all")],
  quality: [ ...g("assistant", ["read"], "own"),...g("stock", ["read"], "all"), ...g("quality", ["read", "update", "approve"], "all"), ...g("production", ["read"], "all"), ...g("work_orders", ["read"], "all")],
  finance: [ ...g("assistant", ["read"], "own"),
    ...g("orders", ["read"], "all"), ...g("shipments", ["read"], "all"), ...g("quotes", ["read"], "all"),
    ...g("margin", ["read"], "all"), ...g("cost", ["read", "write"], "all"), ...g("customers", ["read"], "all"),
    ...g("integration", ["read"], "all"), ...g("reports", ["read"], "all"), ...g("supplier_prices", ["read"], "all"),
  ],
  user_admin: [...g("users", ["read", "invite", "update", "deactivate"], "all"), ...g("audit", ["read"], "all")],
  tv: [...g("tv_board", ["read"], "all")],
};

/** Returns the granted scope, or null when the role has no such permission. */
export function grantFor(role: string, resource: Resource, action: Action): Scope | null {
  const grants = MATRIX[role as Role];
  if (!grants) return null; // unknown role: fail closed
  return grants.find((x) => x.resource === resource && x.action === action)?.scope ?? null;
}

/** A-02: MFA for any role with leads:assign scope=all, users:*, quotes:approve or settings:*. */
export function requiresMfa(role: string): boolean {
  const grants = MATRIX[role as Role] ?? [];
  return grants.some(
    (x) =>
      (x.resource === "leads" && x.action === "assign" && x.scope === "all") ||
      x.resource === "users" ||
      x.resource === "settings" ||
      (x.resource === "quotes" && x.action === "approve"),
  );
}

export interface RecordScope { ownerId?: string | null; actingOwnerId?: string | null; teamId?: string | null }
export interface Actor { id: string; role: string; teamId?: string | null; active: boolean }

/** Scope check for a specific record. */
export function allowed(actor: Actor, resource: Resource, action: Action, record?: RecordScope): boolean {
  if (!actor.active) return false;
  const scope = grantFor(actor.role, resource, action);
  if (!scope) return false;
  if (scope === "all" || !record) return true;
  if (scope === "own") return record.ownerId === actor.id || record.actingOwnerId === actor.id;
  // team
  return (
    record.ownerId === actor.id || record.actingOwnerId === actor.id ||
    (!!actor.teamId && record.teamId === actor.teamId)
  );
}

/** Field names never sent to roles without cost:read / margin:read (TC-AUTH-11). */
export const COST_FIELDS = ["cost", "estimatedCost", "estimated_cost", "supplierPrice", "supplier_price", "priceKg", "price_kg"] as const;
export const MARGIN_FIELDS = ["margin", "expectedMargin", "expected_margin", "marginPct", "margin_pct"] as const;

export function redactSensitive<T>(value: T, role: string): T {
  const hideCost = !grantFor(role, "cost", "read");
  const hideMargin = !grantFor(role, "margin", "read");
  if (!hideCost && !hideMargin) return value;
  const banned = new Set<string>([...(hideCost ? COST_FIELDS : []), ...(hideMargin ? MARGIN_FIELDS : [])]);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    // Only plain objects are walked; Dates, Decimals and other class instances pass through intact.
    const proto = v && typeof v === "object" ? Object.getPrototypeOf(v) : undefined;
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (!banned.has(k)) out[k] = walk(val);
      return out;
    }
    return v;
  };
  return walk(value) as T;
}
