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

  it("neither role can change the schema or the migration history", async () => {
    await denied(web.$executeRawUnsafe(`ALTER TABLE orders ADD COLUMN x int`));
    await denied(integration.$executeRawUnsafe(`DROP TABLE leads`));
    await denied(web.$executeRawUnsafe(`DELETE FROM _prisma_migrations WHERE false`));
  });
});
