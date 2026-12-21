import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertDisposableDb } from "./db-guard";
import { applyGrants } from "./grants";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Fresh synthetic database for the browser tests: create, migrate, then seed fixed demo rows. */
export default function setup() {
  const url = process.env.E2E_DATABASE_URL ?? "postgresql://yc:yc@localhost:5433/yc_e2e";
  assertDisposableDb(url);
  const admin = url.replace(/\/[^/]+$/, "/postgres").replace("yc:yc@", "postgres@");
  const name = url.split("/").pop();
  execSync(`psql "${admin}" -qtc "SELECT 1 FROM pg_database WHERE datname='${name}'" | grep -q 1 || psql "${admin}" -qc "CREATE DATABASE ${name} OWNER yc"`, { stdio: "inherit", shell: "/bin/bash" });
  const db = path.resolve(here, "../../../packages/db");
  const env = { ...process.env, DATABASE_URL: url };
  execSync("npx prisma migrate deploy", { cwd: db, env, stdio: "pipe" });
  applyGrants(url);
  execSync(`npx tsx ${path.resolve(here, "seed.ts")}`, { cwd: db, env, stdio: "inherit" });
}
