import { execSync } from "node:child_process";
import path from "node:path";
import { assertDisposableDb } from "../../e2e/db-guard";
import { applyGrants } from "../../e2e/grants";

const URL = process.env.TEST_DATABASE_URL ?? "postgresql://yc:yc@localhost:5433/yc_test";

export default function setup() {
  assertDisposableDb(URL);
  const admin = URL.replace(/\/[^/]+$/, "/postgres").replace("yc:yc@", "postgres@");
  try {
    execSync(`psql "${admin}" -qtc "SELECT 1 FROM pg_database WHERE datname='yc_test'" | grep -q 1 || psql "${admin}" -qc "CREATE DATABASE yc_test OWNER yc"`, { stdio: "inherit", shell: "/bin/bash" });
  } catch { /* database may already exist */ }
  execSync("npx prisma migrate deploy", {
    cwd: path.resolve(__dirname, "../../../../packages/db"),
    env: { ...process.env, DATABASE_URL: URL },
    stdio: "pipe",
  });
  applyGrants(URL);
}
