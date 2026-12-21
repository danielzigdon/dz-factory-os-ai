import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "@yc/db";

// LOCAL-06: database-level least privilege, on top of the code rule that the web app never writes the mirror.
const base = process.env.TEST_DATABASE_URL ?? "postgresql://yc:yc@localhost:5433/yc_test";
const as = (user: string) => createDb(base.replace(/\/\/[^@]+@/, `//${user}:${user}@`));
const web = as("yc_web_local");
const integration = as("yc_integration_local");
afterAll(async () => { await web.$disconnect(); await integration.$disconnect(); });

const denied = (p: Promise<unknown>) => expect(p).rejects.toThrow(/42501|permission denied|must be owner/i); // insufficient_privilege

describe("LOCAL-06 database roles", () => {
  it("the web role reads the mirror but cannot insert, update or delete it", async () => {
    await expect(web.order.count()).resolves.toBeGreaterThanOrEqual(0);
    await denied(web.$executeRawUnsafe(`INSERT INTO orders (id) VALUES (gen_random_uuid())`));
    for (const t of ["orders", "order_lines", "work_orders", "shipments", "invoices", "items"]) {
      await denied(web.$executeRawUnsafe(`UPDATE ${t} SET id = id WHERE false`));
      await denied(web.$executeRawUnsafe(`DELETE FROM ${t} WHERE false`));
    }
  });

  it("the web role still works its own tables, and the integration role may write the mirror", async () => {
    await expect(web.$executeRawUnsafe(`UPDATE leads SET id = id WHERE false`)).resolves.toBe(0);
    await expect(integration.$executeRawUnsafe(`UPDATE orders SET id = id WHERE false`)).resolves.toBe(0);
    await expect(integration.$executeRawUnsafe(`DELETE FROM order_lines WHERE false`)).resolves.toBe(0);
  });

  it("the web role creates local customers but cannot set the Priority link or synced fields", async () => {
    await expect(web.$executeRawUnsafe(`UPDATE customers SET legal_name = legal_name WHERE false`)).resolves.toBe(0);
    for (const col of ["priority_customer_id", "city", "payload_hash", "last_synced_at"]) {
      await denied(web.$executeRawUnsafe(`UPDATE customers SET ${col} = NULL WHERE false`));
    }
    await denied(web.$executeRawUnsafe(`INSERT INTO customers (id, legal_name, priority_customer_id, updated_at) VALUES (gen_random_uuid(), 'x', 'P-1', now())`));
    await denied(web.$executeRawUnsafe(`DELETE FROM customers WHERE false`));
    await expect(integration.$executeRawUnsafe(`UPDATE customers SET priority_customer_id = priority_customer_id WHERE false`)).resolves.toBe(0);
  });

  it("the integration role cannot touch users or sessions, and audit is append-only for both roles", async () => {
    await denied(integration.$executeRawUnsafe(`UPDATE users SET id = id WHERE false`));
    await denied(integration.$executeRawUnsafe(`SELECT 1 FROM auth_sessions LIMIT 1`));
    for (const db of [web, integration]) {
      await denied(db.$executeRawUnsafe(`UPDATE audit_events SET id = id WHERE false`));
      await denied(db.$executeRawUnsafe(`DELETE FROM audit_events WHERE false`));
    }
    // LOCAL-14: an inspection record is never edited away; a new inspection adds a record.
    await denied(web.$executeRawUnsafe(`UPDATE quality_records SET passed = passed WHERE false`));
    await denied(web.$executeRawUnsafe(`DELETE FROM quality_records WHERE false`));
    await expect(web.$queryRawUnsafe(`SELECT 1 FROM quality_records WHERE false`)).resolves.toEqual([]);
    // LOCAL-18: a file is deleted only by a recorded soft delete, never removed from the table.
    await denied(web.$executeRawUnsafe(`DELETE FROM attachments WHERE false`));
    await expect(web.$executeRawUnsafe(`UPDATE attachments SET filename = filename WHERE false`)).resolves.toBe(0);
  });

  it("neither role can change the schema or the migration history", async () => {
    await denied(web.$executeRawUnsafe(`ALTER TABLE orders ADD COLUMN x int`));
    await denied(integration.$executeRawUnsafe(`DROP TABLE leads`));
    await denied(web.$executeRawUnsafe(`DELETE FROM _prisma_migrations WHERE false`));
  });
});
