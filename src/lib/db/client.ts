import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import { env } from "@/env";

import * as schema from "./schema";

const sqlite = new Database(env.DATABASE_PATH);
sqlite.pragma("journal_mode = WAL");
// SQLite disables FK enforcement per-connection by default — without this,
// the ON DELETE CASCADE declared on chunks.documentId (schema.ts) is inert.
sqlite.pragma("foreign_keys = ON");

export const db = drizzle(sqlite, { schema });

export { schema };
export type Db = typeof db;
