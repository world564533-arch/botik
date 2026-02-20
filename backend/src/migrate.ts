import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { db } from "./db.js";

async function main() {
  const migrationsDir = path.resolve(process.cwd(), "migrations");
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();

  for (const file of files) {
    const fullPath = path.join(migrationsDir, file);
    const sql = await readFile(fullPath, "utf8");
    await db.query(sql);
    console.log(`Applied: ${file}`);
  }

  await db.end();
}

main().catch(async (error) => {
  console.error(error);
  await db.end();
  process.exit(1);
});






