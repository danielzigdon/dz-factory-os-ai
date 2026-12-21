import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sql = (f: string) => path.resolve(here, "../../../packages/db/sql", f);

/** LOCAL-06: make sure the group roles exist, then apply the per-database grants as the schema owner. */
export function applyGrants(url: string) {
  const admin = url.replace(/\/[^/]+$/, "/postgres").replace(/\/\/[^@]+@/, "//postgres@");
  execSync(`psql "${admin}" -q -f "${sql("roles-cluster.sql")}"`, { stdio: "pipe", shell: "/bin/bash" });
  execSync(`psql "${url}" -q -v ON_ERROR_STOP=1 -f "${sql("grants.sql")}"`, { stdio: "pipe", shell: "/bin/bash" });
}
