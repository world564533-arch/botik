import { Pool, QueryResultRow } from "pg";
import { appConfig } from "./config.js";

export const db = new Pool({
  connectionString: appConfig.dbUrl
});

export async function query<T extends QueryResultRow = any>(
  sql: string,
  params?: any[]
) {
  return db.query<T>(sql, params);
}





