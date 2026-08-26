import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const documents = sqliteTable("documents", {
	id: text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	filename: text("filename").notNull(),
	mimeType: text("mime_type").notNull(),
	createdAt: integer("created_at", { mode: "timestamp" })
		.notNull()
		.default(sql`(unixepoch())`),
});

export const chunks = sqliteTable("chunks", {
	id: text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	documentId: text("document_id")
		.notNull()
		.references(() => documents.id, { onDelete: "cascade" }),
	content: text("content").notNull(),
	embedding: text("embedding", { mode: "json" }).$type<number[]>().notNull(),
	chunkIndex: integer("chunk_index").notNull(),
	page: integer("page"),
	createdAt: integer("created_at", { mode: "timestamp" })
		.notNull()
		.default(sql`(unixepoch())`),
});

export type Document = typeof documents.$inferSelect;
export type NewDocument = typeof documents.$inferInsert;
export type Chunk = typeof chunks.$inferSelect;
export type NewChunk = typeof chunks.$inferInsert;
