import initSqlJs, {
  type Database as SqlJsDatabase,
  type SqlJsStatic,
  type Statement as SqlJsRawStatement,
} from "sql.js";
import { withTimeout } from "@/lib/with-timeout";

/**
 * A synchronous SQLite database with the small surface the repositories use.
 *
 * Node's `node:sqlite` already matches this shape. The browser does not have a
 * synchronous SQLite API, so `sql.js` is wrapped in the same interface. The
 * repository layer therefore does not know which engine it is running on.
 */
export interface SqliteStatement {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes: number; lastInsertRowid: number };
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

export class SqliteUnavailableError extends Error {
  constructor() {
    super("Open a database file to continue.");
    this.name = "SqliteUnavailableError";
  }
}

function isNodeRuntime(): boolean {
  return (
    typeof globalThis.process !== "undefined" &&
    typeof globalThis.process.versions?.node === "string"
  );
}

/**
 * Node built-ins are resolved through `process.getBuiltinModule`, not an
 * import statement. That keeps `node:sqlite` and `node:fs` out of the browser
 * bundle while letting the same module serve the test suite and the dev
 * scripts.
 */
function nodeBuiltin<T>(name: string): T {
  const proc = globalThis.process as
    | (NodeJS.Process & { getBuiltinModule?: (id: string) => unknown })
    | undefined;
  if (!proc?.getBuiltinModule) {
    throw new SqliteUnavailableError();
  }
  return proc.getBuiltinModule(name) as T;
}

interface NodeDatabaseSync {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): { changes: number; lastInsertRowid: number };
  };
  close(): void;
}

let active: SqliteDatabase | null = null;
let sqlJsPromise: Promise<SqlJsStatic> | null = null;
let writeListener: (() => void) | null = null;
let trackWrites = false;
let writesBlocked = false;

export function setDatabase(database: SqliteDatabase | null): void {
  active = database;
}

export function setWriteListener(listener: (() => void) | null): void {
  writeListener = listener;
}

/** Boot and migration writes are not user edits; do not mark the file dirty. */
export function setWriteTracking(enabled: boolean): void {
  trackWrites = enabled;
}

function notifyWrite(): void {
  if (writesBlocked) {
    throw new Error("This tab is read-only. Take over editing before making changes.");
  }
  if (trackWrites) writeListener?.();
}

/** A second tab owns the file, or the disk copy changed under us. */
export function setWritesBlocked(blocked: boolean): void {
  writesBlocked = blocked;
}

export function hasDatabase(): boolean {
  return active !== null;
}

export function requireDatabase(): SqliteDatabase {
  if (!active) throw new SqliteUnavailableError();
  return active;
}

/**
 * Open the Node database used by tests, migrations scripts and one-off
 * tooling. Browser code never reaches this branch.
 */
export function openNodeDatabase(filePath: string): SqliteDatabase {
  const fs = nodeBuiltin<{
    mkdirSync(path: string, options: { recursive: boolean }): void;
    chmodSync(path: string, mode: number): void;
  }>("node:fs");
  const nodePath = nodeBuiltin<{ dirname(path: string): string }>("node:path");
  fs.mkdirSync(nodePath.dirname(filePath), { recursive: true });

  const { DatabaseSync } = nodeBuiltin<{ DatabaseSync: new (path: string) => NodeDatabaseSync }>(
    "node:sqlite",
  );
  const database = new DatabaseSync(filePath);
  // A health diary is owner-only on a shared machine. The browser cannot set
  // file modes, but Node (tests and one-off tooling) still can.
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Filesystems without POSIX modes are fine.
  }
  return {
    exec: (sql) => database.exec(sql),
    prepare: (sql) => database.prepare(sql),
    close: () => database.close(),
  };
}

const SQL_JS_LOAD_TIMEOUT_MS = 15_000;

function loadSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const attempt = withTimeout(
      initSqlJs({
        // The file is served from `public/`. Keeping the WASM out of the JS bundle
        // means the browser can cache it independently and the initial shell stays
        // small.
        //
        // The bundler resolves sql.js's `browser` export, which asks for
        // `sql-wasm-browser.wasm`; Node's import asks for `sql-wasm.wasm`. The two
        // files are byte-identical, so both names point at the one copy we ship.
        locateFile: () => "/sql-wasm.wasm",
      }),
      SQL_JS_LOAD_TIMEOUT_MS,
      "The database engine took too long to load. Reload the page and try again.",
    ).catch((error: unknown) => {
      // A transient fetch failure or timeout must not poison every retry.
      sqlJsPromise = null;
      throw error;
    });
    sqlJsPromise = attempt;
  }
  return sqlJsPromise;
}

class SqlJsPreparedStatement implements SqliteStatement {
  private readonly statement: SqlJsRawStatement;

  constructor(
    private readonly database: SqlJsDatabase,
    statement: SqlJsRawStatement,
  ) {
    this.statement = statement;
  }

  private bind(params: unknown[]): void {
    this.statement.reset();
    if (params.length > 0) {
      this.statement.bind(
        params.map((value) => {
          if (value === undefined) return null;
          if (typeof value === "boolean") return value ? 1 : 0;
          return value as never;
        }),
      );
    }
  }

  get(...params: unknown[]): unknown {
    this.bind(params);
    return this.statement.step() ? this.statement.getAsObject() : undefined;
  }

  all(...params: unknown[]): unknown[] {
    this.bind(params);
    const rows: unknown[] = [];
    while (this.statement.step()) rows.push(this.statement.getAsObject());
    this.statement.reset();
    return rows;
  }

  run(...params: unknown[]): { changes: number; lastInsertRowid: number } {
    this.bind(params);
    this.statement.step();
    // Statements are cached and reset instead of freed; repositories reuse
    // prepared statements in insert loops.
    this.statement.reset();
    const changes = this.database.getRowsModified();
    if (changes > 0) notifyWrite();
    const row = this.database.exec("SELECT last_insert_rowid() AS id")[0]?.values[0]?.[0];
    return {
      changes,
      lastInsertRowid: typeof row === "number" ? row : Number(row ?? 0),
    };
  }
}

class SqlJsDatabaseAdapter implements SqliteDatabase {
  private readonly statements = new Map<string, SqlJsRawStatement>();

  constructor(private readonly database: SqlJsDatabase) {}

  exec(sql: string): void {
    if (
      writesBlocked &&
      /\b(insert|update|delete|replace|create|drop|alter|vacuum|attach|detach)\b/i.test(sql)
    ) {
      throw new Error("This tab is read-only. Take over editing before making changes.");
    }
    this.database.exec(sql);
    if (/\b(insert|update|delete|replace|create|drop|alter)\b/i.test(sql)) notifyWrite();
  }

  prepare(sql: string): SqliteStatement {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.database.prepare(sql);
      this.statements.set(sql, statement);
    }
    return new SqlJsPreparedStatement(this.database, statement);
  }

  close(): void {
    for (const statement of this.statements.values()) {
      try {
        statement.free();
      } catch {
        // Already freed by a failed close.
      }
    }
    this.statements.clear();
    this.database.close();
  }

  export(): Uint8Array {
    return this.database.export();
  }
}

/**
 * Open bytes (or an empty database) in `sql.js`. Callers must bootstrap the
 * schema after this resolves; opening a file and running migrations is kept in
 * `db/client.ts` because that is where the schema lives.
 */
export async function openBrowserDatabase(bytes?: Uint8Array): Promise<{
  database: SqliteDatabase;
  exportBytes: () => Uint8Array;
}> {
  const SQL = await loadSqlJs();
  const raw = bytes ? new SQL.Database(bytes) : new SQL.Database();
  const adapter = new SqlJsDatabaseAdapter(raw);
  return { database: adapter, exportBytes: () => adapter.export() };
}

/** True in a real browser (not jsdom or the build process). */
export function isBrowserRuntime(): boolean {
  return (
    !isNodeRuntime() &&
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    typeof indexedDB !== "undefined"
  );
}
