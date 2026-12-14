import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { runMigrations } from './migrations';

export type MomentsDb = BetterSQLite3Database<typeof schema>;

export interface DbContext {
  sqlite: Database.Database;
  db: MomentsDb;
  dbPath: string;
  close: () => void;
}

export function openDatabase(dbPath: string, options: { migrate?: boolean } = {}): DbContext {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('busy_timeout = 5000');

  if (options.migrate !== false) {
    runMigrations(sqlite);
  }

  const db = drizzle(sqlite, { schema });
  return {
    sqlite,
    db,
    dbPath,
    close: () => {
      sqlite.close();
    },
  };
}

export function upsertSearchIndex(
  sqlite: Database.Database,
  entry: {
    entityType: 'memory' | 'asset';
    entityId: string;
    title: string;
    body: string;
    locationText: string;
    tagsText: string;
  },
): void {
  sqlite
    .prepare('DELETE FROM search_fts WHERE entity_type = ? AND entity_id = ?')
    .run(entry.entityType, entry.entityId);
  sqlite
    .prepare(
      'INSERT INTO search_fts (entity_type, entity_id, title, body, location_text, tags_text) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(
      entry.entityType,
      entry.entityId,
      entry.title,
      entry.body,
      entry.locationText,
      entry.tagsText,
    );
}

export { schema };
