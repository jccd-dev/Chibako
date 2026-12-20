import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

/**
 * Vault directory. Resolved on first use rather than at import so tests can
 * point CHIBAKO_DATA_DIR at a temporary vault after the module is loaded.
 */
export function dataDir(): string {
  return process.env.CHIBAKO_DATA_DIR ?? process.env.DATA_DIR ?? path.join(process.cwd(), "data");
}

let _db: Database.Database | null = null;
let _dbFile: string | null = null;
let _dbIdentity: string | null = null;

/**
 * Schema compatibility stamp (PRAGMA user_version). Bump it in the same change
 * as any migration an older image cannot run against, so downgrades are refused
 * before any write. Images that predate the stamp cannot enforce it.
 */
export const SCHEMA_VERSION = 12;

const FINANCE_ACCOUNT_COLUMNS = `
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('money', 'asset', 'credit')),
    currency TEXT NOT NULL CHECK (currency = 'PHP'),
    opening_balance_cents INTEGER NOT NULL CHECK (typeof(opening_balance_cents) = 'integer' AND opening_balance_cents BETWEEN -9007199254740991 AND 9007199254740991),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    maintaining_balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (typeof(maintaining_balance_cents) = 'integer' AND maintaining_balance_cents BETWEEN 0 AND 9007199254740991),
    account_group TEXT NOT NULL DEFAULT '',
    include_in_summary INTEGER NOT NULL DEFAULT 1 CHECK (include_in_summary IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    credit_limit_cents INTEGER CHECK (credit_limit_cents IS NULL OR (typeof(credit_limit_cents) = 'integer' AND credit_limit_cents BETWEEN 1 AND 9007199254740991)),
    statement_day INTEGER CHECK (statement_day IS NULL OR statement_day BETWEEN 1 AND 31),
    due_mode TEXT CHECK (due_mode IS NULL OR due_mode IN ('fixed_day', 'after_statement')),
    due_value INTEGER CHECK ((due_mode IS NULL AND due_value IS NULL)
      OR (due_mode = 'fixed_day' AND due_value BETWEEN 1 AND 31)
      OR (due_mode = 'after_statement' AND due_value BETWEEN 1 AND 60 AND statement_day IS NOT NULL)),
    CHECK (CASE WHEN kind = 'credit' THEN credit_limit_cents IS NOT NULL
      ELSE credit_limit_cents IS NULL AND statement_day IS NULL AND due_mode IS NULL END)
  `;

export class SchemaTooNewError extends Error {
  constructor(public found: number) {
    super(`This vault uses schema ${found}, newer than this Chibako release supports (${SCHEMA_VERSION}). Update Chibako instead of downgrading.`);
    this.name = "SchemaTooNewError";
  }
}

export class MaintenanceError extends Error {
  constructor() {
    super("Chibako is being updated. Try again in a moment.");
    this.name = "MaintenanceError";
  }
}

/** The updater creates this file to fence every writer (HTTP and local stdio MCP) while it snapshots or validates an update. */
export function maintenanceMarkerPath(): string {
  return path.join(dataDir(), ".chibako-maintenance");
}

const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS memory_session_requests (
    actor_id TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    receipt_json TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (actor_id, request_id)
  );`,
  `CREATE TABLE IF NOT EXISTS memory_records (
    note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    folder TEXT NOT NULL, title TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('session','wiki','preference','overview')),
    subject TEXT NOT NULL, owner_id TEXT NOT NULL,
    UNIQUE (folder, role, subject, owner_id)
  );
  CREATE TABLE IF NOT EXISTS memory_requests (
    actor_id TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    note_id TEXT NOT NULL, revision TEXT NOT NULL, session_id TEXT NOT NULL,
    confirmation_json TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (actor_id, request_id)
  );`,
  // Additive: older releases ignore it, so continued sessions there simply start their own checkpoint.
  `CREATE TABLE IF NOT EXISTS memory_session_links (
    owner_id TEXT NOT NULL, subject TEXT NOT NULL,
    note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, subject)
  );`,
  `CREATE TABLE IF NOT EXISTS auth_attempts (
    bucket TEXT PRIMARY KEY,
    window_started_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY);`,
  `
  CREATE TABLE IF NOT EXISTS notes (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    folder     TEXT NOT NULL DEFAULT '',
    content    TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT 'note',   -- note | wiki | index
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notes_folder ON notes (folder);
  CREATE INDEX IF NOT EXISTS idx_notes_title  ON notes (title);
  `,
  `
  -- Materialized [[wikilinks]]: rebuilt whenever a note changes.
  CREATE TABLE IF NOT EXISTS links (
    source_id    TEXT NOT NULL,
    target_title TEXT NOT NULL,
    target_id    TEXT,
    PRIMARY KEY (source_id, target_title)
  );
  CREATE INDEX IF NOT EXISTS idx_links_target ON links (target_title);
  -- Title lookups are case-insensitive, so the BINARY index above cannot serve
  -- them. unlinkedMentions excludes already-linked notes with a NOCASE match.
  CREATE INDEX IF NOT EXISTS idx_links_target_nocase ON links (target_title COLLATE NOCASE);
  `,
  `
  -- Full-text search over note title + content. id is stored (unindexed) so
  -- search results map straight back to notes without relying on rowids.
  CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    id UNINDEXED, title, content, folder, tokenize='unicode61'
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions (expires_at);
  `,
  `
  CREATE TABLE IF NOT EXISTS api_keys (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    key_hash    TEXT NOT NULL UNIQUE,          -- sha256 of the raw key
    scopes      TEXT NOT NULL DEFAULT 'notes:read',  -- comma separated
    created_at  INTEGER NOT NULL,
    last_used_at INTEGER
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS ingest_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id     TEXT NOT NULL,
    summary     TEXT NOT NULL,
    touched     TEXT NOT NULL DEFAULT '[]',
    contradictions TEXT NOT NULL DEFAULT '[]',
    created_at  INTEGER NOT NULL
  );
  `,
  `
  -- Optional dense embeddings for semantic recall. Populated only when an
  -- embedding provider is configured (CHIBAKO_EMBEDDING_* env). id maps to
  -- notes.id; the vector is stored as a JSON number array (384-dim small / 1536 etc).
  CREATE TABLE IF NOT EXISTS note_embeddings (
    note_id     TEXT PRIMARY KEY,
    model       TEXT NOT NULL,
    vector      TEXT NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  `,
  `
  -- Explicit memory observations recorded by agents (narrow version of the
  -- "fill itself" hook idea: agents call memory_save to persist decisions and
  -- patterns; auto-capture hooks are post-MVP).
  CREATE TABLE IF NOT EXISTS observations (
    id          TEXT PRIMARY KEY,
    note_id     TEXT,
    content     TEXT NOT NULL,
    source      TEXT NOT NULL DEFAULT 'agent',
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_observations_note ON observations (note_id);
  CREATE INDEX IF NOT EXISTS idx_observations_created ON observations (created_at);
  `,
  `
  -- Obsidian-style bookmarks: notes with a custom display label, optional
  -- group and a manual sort order (group_name avoids the reserved word GROUP).
  CREATE TABLE IF NOT EXISTS bookmarks (
    id         TEXT PRIMARY KEY,
    note_id    TEXT NOT NULL,
    label      TEXT NOT NULL DEFAULT '',
    group_name TEXT NOT NULL DEFAULT '',
    sort       INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_bookmarks_note ON bookmarks (note_id);
  `,
  `
  CREATE TABLE IF NOT EXISTS finance_accounts (${FINANCE_ACCOUNT_COLUMNS});
  CREATE INDEX IF NOT EXISTS idx_finance_accounts_list ON finance_accounts (archived, created_at, id);
  CREATE TABLE IF NOT EXISTS finance_requests (
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    payload TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (actor_id, request_id)
  );
  CREATE TABLE IF NOT EXISTS finance_audit (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    affected_ids TEXT NOT NULL,
    before_json TEXT NOT NULL,
    after_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (actor_id, request_id) REFERENCES finance_requests (actor_id, request_id) DEFERRABLE INITIALLY DEFERRED
  );
  CREATE INDEX IF NOT EXISTS idx_finance_audit_created ON finance_audit (created_at, id);
  `,
  `
  CREATE TABLE IF NOT EXISTS finance_classifications (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('category', 'tag')),
    type TEXT CHECK (type IN ('income', 'expense')),
    name TEXT NOT NULL,
    parent_id TEXT REFERENCES finance_classifications(id),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK ((kind = 'category' AND type IS NOT NULL) OR (kind = 'tag' AND type IS NULL AND parent_id IS NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_finance_classifications_list ON finance_classifications (kind, type, parent_id, name, id);
  CREATE TABLE IF NOT EXISTS finance_transactions (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    account_id TEXT NOT NULL REFERENCES finance_accounts(id),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
    transaction_date TEXT NOT NULL,
    category_id TEXT REFERENCES finance_classifications(id),
    subcategory_id TEXT REFERENCES finance_classifications(id),
    text TEXT NOT NULL DEFAULT '',
    tag_ids TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_finance_transactions_date ON finance_transactions (transaction_date DESC, created_at DESC, id);
  CREATE INDEX IF NOT EXISTS idx_finance_transactions_account ON finance_transactions (account_id, transaction_date);
  CREATE INDEX IF NOT EXISTS idx_finance_transactions_category ON finance_transactions (category_id, transaction_date);
  `,
  `
  CREATE TABLE IF NOT EXISTS finance_movements (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('transfer', 'reconciliation', 'valuation')),
    account_id TEXT NOT NULL REFERENCES finance_accounts(id),
    destination_account_id TEXT REFERENCES finance_accounts(id),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN -9007199254740991 AND 9007199254740991),
    transaction_date TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    tag_ids TEXT NOT NULL DEFAULT '[]',
    fee_transaction_id TEXT UNIQUE REFERENCES finance_transactions(id),
    compared_balance_cents INTEGER,
    actual_balance_cents INTEGER,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK ((type = 'transfer' AND destination_account_id IS NOT NULL AND destination_account_id != account_id AND amount_cents > 0 AND compared_balance_cents IS NULL AND actual_balance_cents IS NULL)
      OR (type != 'transfer' AND destination_account_id IS NULL AND fee_transaction_id IS NULL AND compared_balance_cents IS NOT NULL AND actual_balance_cents IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_finance_movements_date ON finance_movements (transaction_date DESC, created_at DESC, id);
  CREATE INDEX IF NOT EXISTS idx_finance_movements_account ON finance_movements (account_id, transaction_date);
  CREATE INDEX IF NOT EXISTS idx_finance_movements_destination ON finance_movements (destination_account_id, transaction_date);
  `,
  `
  CREATE TABLE IF NOT EXISTS finance_plans (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    account_id TEXT NOT NULL REFERENCES finance_accounts(id),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
    due_date TEXT NOT NULL,
    category_id TEXT REFERENCES finance_classifications(id),
    subcategory_id TEXT REFERENCES finance_classifications(id),
    text TEXT NOT NULL DEFAULT '', tag_ids TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'satisfied', 'cancelled')),
    transaction_id TEXT UNIQUE REFERENCES finance_transactions(id),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    CHECK ((status = 'satisfied' AND transaction_id IS NOT NULL) OR (status != 'satisfied' AND transaction_id IS NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_finance_plans_due ON finance_plans(status, due_date, id);
  `,
  `
  CREATE TABLE IF NOT EXISTS finance_budget_plans (
    category_id TEXT PRIMARY KEY REFERENCES finance_classifications(id),
    version INTEGER NOT NULL CHECK (version > 0)
  );
  CREATE TABLE IF NOT EXISTS finance_budget_limits (
    category_id TEXT NOT NULL REFERENCES finance_budget_plans(category_id),
    month TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('forward', 'correction')),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 0 AND 9007199254740991),
    PRIMARY KEY (category_id, month, mode)
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS finance_schedules (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('income','expense')),
    account_id TEXT NOT NULL REFERENCES finance_accounts(id),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
    category_id TEXT REFERENCES finance_classifications(id), subcategory_id TEXT REFERENCES finance_classifications(id),
    text TEXT NOT NULL DEFAULT '', tag_ids TEXT NOT NULL DEFAULT '[]',
    interval_count INTEGER NOT NULL CHECK (interval_count BETWEEN 1 AND 10000),
    interval_unit TEXT NOT NULL CHECK (interval_unit IN ('day','week','month','year')),
    start_date TEXT NOT NULL, end_date TEXT, paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1)),
    next_index INTEGER NOT NULL DEFAULT 0 CHECK (next_index >= 0), generation INTEGER NOT NULL DEFAULT 1,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    CHECK (end_date IS NULL OR end_date >= start_date)
  );
  `,
  `
  -- Goal holdings are attributed to their funding accounts; cash effects are recorded separately.
  CREATE TABLE IF NOT EXISTS finance_goals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    target_cents INTEGER NOT NULL CHECK (typeof(target_cents) = 'integer' AND target_cents BETWEEN 1 AND 9007199254740991),
    -- Retained for the draft dev schema; public progress is derived from allocations.
    saved_cents INTEGER NOT NULL CHECK (typeof(saved_cents) = 'integer' AND saved_cents BETWEEN -9007199254740991 AND 9007199254740991),
    due_date TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_finance_goals_list ON finance_goals (archived, created_at, id);
  CREATE TABLE IF NOT EXISTS finance_goal_allocations (
    goal_id TEXT NOT NULL REFERENCES finance_goals(id),
    account_id TEXT NOT NULL REFERENCES finance_accounts(id),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
    PRIMARY KEY (goal_id, account_id)
  );
  CREATE INDEX IF NOT EXISTS idx_finance_goal_allocations_account ON finance_goal_allocations(account_id);
  CREATE TABLE IF NOT EXISTS finance_goal_movements (
    id TEXT PRIMARY KEY,
    goal_id TEXT NOT NULL REFERENCES finance_goals(id),
    type TEXT NOT NULL CHECK (type IN ('deposit', 'withdrawal', 'relocation')),
    source_account_id TEXT REFERENCES finance_accounts(id),
    destination_account_id TEXT REFERENCES finance_accounts(id),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
    created_at INTEGER NOT NULL,
    CHECK (source_account_id IS NOT NULL OR destination_account_id IS NOT NULL)
  );
  CREATE INDEX IF NOT EXISTS idx_finance_goal_movements_goal ON finance_goal_movements(goal_id, created_at, id);
  CREATE INDEX IF NOT EXISTS idx_finance_goal_movements_source ON finance_goal_movements(source_account_id);
  CREATE INDEX IF NOT EXISTS idx_finance_goal_movements_destination ON finance_goal_movements(destination_account_id);
   `,
  `
  CREATE TABLE IF NOT EXISTS finance_obligations (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('debt','receivable')),
    name TEXT NOT NULL,
    opening_principal_cents INTEGER NOT NULL CHECK (typeof(opening_principal_cents) = 'integer' AND opening_principal_cents BETWEEN 0 AND 9007199254740991),
    starting_progress_cents INTEGER NOT NULL DEFAULT 0 CHECK (typeof(starting_progress_cents) = 'integer' AND starting_progress_cents BETWEEN 0 AND opening_principal_cents),
    due_date TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_finance_obligations_due ON finance_obligations(due_date, id);
  CREATE TABLE IF NOT EXISTS finance_obligation_movements (
    id TEXT PRIMARY KEY,
    obligation_id TEXT NOT NULL REFERENCES finance_obligations(id),
    type TEXT NOT NULL CHECK (type IN ('borrowing','lending')),
    account_id TEXT NOT NULL REFERENCES finance_accounts(id),
    amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
    transaction_date TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', tag_ids TEXT NOT NULL DEFAULT '[]',
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
    reverted INTEGER NOT NULL DEFAULT 0 CHECK (reverted IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_finance_obligation_movements_principal ON finance_obligation_movements(obligation_id, reverted);
  CREATE INDEX IF NOT EXISTS idx_finance_obligation_movements_account ON finance_obligation_movements(account_id, reverted);
  `,
  `
  WITH defaults(type, slug, name) AS (VALUES
    ('income', 'salary', 'Salary'),
    ('income', 'bonus', 'Bonus'),
    ('income', 'freelance', 'Freelance'),
    ('income', 'commission', 'Commission'),
    ('income', 'business', 'Business'),
    ('income', 'side-hustles', 'Side hustles'),
    ('income', 'allowance', 'Allowance'),
    ('income', 'gift', 'Gift'),
    ('income', 'refund', 'Refund'),
    ('income', 'cashback', 'Cashback'),
    ('income', 'interest', 'Interest'),
    ('income', 'dividend', 'Dividend'),
    ('income', 'rental', 'Rental'),
    ('income', 'others', 'Others'),
    ('expense', 'food', 'Food'),
    ('expense', 'transport', 'Transport'),
    ('expense', 'phone', 'Phone'),
    ('expense', 'bills', 'Bills'),
    ('expense', 'shopping', 'Shopping'),
    ('expense', 'fun', 'Fun'),
    ('expense', 'health', 'Health'),
    ('expense', 'fees', 'Fees'),
    ('expense', 'subscriptions', 'Subscriptions'),
    ('expense', 'other', 'Other')
  )
  INSERT OR IGNORE INTO finance_classifications (id, kind, type, name, created_at, updated_at)
    SELECT 'default-' || type || ':' || slug, 'category', type, name, unixepoch(), unixepoch()
    FROM defaults
    WHERE NOT EXISTS (
      SELECT 1 FROM finance_classifications c
      WHERE c.kind = 'category' AND c.type = defaults.type AND c.parent_id IS NULL
        AND c.name = defaults.name COLLATE NOCASE
    );
  `,
];

/** Existing-vault reads only: no creation, migrations, or writable handle during recovery. */
export function openReadOnlyDb(): Database.Database {
  return new Database(path.join(dataDir(), "brain.db"), { readonly: true, fileMustExist: true });
}

export function getDb(): Database.Database {
  if (fs.existsSync(maintenanceMarkerPath())) throw new MaintenanceError();
  return openDb();
}

function fileIdentity(file: string): string | null {
  try {
    const stat = fs.statSync(file);
    return `${stat.dev}:${stat.ino}`;
  } catch {
    return null;
  }
}

function dropDb(): void {
  try { _db?.close(); } catch { /* already closed */ }
  _db = null;
  _dbFile = null;
  _dbIdentity = null;
}

/**
 * A long-lived process (the local stdio MCP) can outlive a restore or migration that happened while it
 * never observed the maintenance marker. Reuse the cached connection only while it is still the same
 * database file at a schema this release supports; otherwise reopen, which re-runs the schema checks.
 */
function reusableDb(file: string): Database.Database | null {
  if (!_db) return null;
  if (_db.open && _dbFile === file && _dbIdentity === fileIdentity(file)) {
    const stamped = _db.pragma("user_version", { simple: true }) as number;
    if (stamped === SCHEMA_VERSION) return _db;
    dropDb();
    if (stamped > SCHEMA_VERSION) throw new SchemaTooNewError(stamped);
    return null;
  }
  dropDb();
  return null;
}

function openDb(): Database.Database {
  const dir = dataDir();
  const file = path.join(dir, "brain.db");
  const reusable = reusableDb(file);
  if (reusable) return reusable;
  fs.mkdirSync(dir, { recursive: true });
  const db = new Database(file);
  // Refuse a newer vault before any pragma or migration can mutate it.
  const stamped = db.pragma("user_version", { simple: true }) as number;
  if (stamped > SCHEMA_VERSION) {
    db.close();
    throw new SchemaTooNewError(stamped);
  }
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  // better-sqlite3 enables foreign keys by default; table rebuilds below need them off until COMMIT.
  db.pragma("foreign_keys = OFF");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const m of MIGRATIONS) db.exec(m);
    const memoryColumns = db.prepare("PRAGMA table_info(memory_records)").all() as Array<{ name: string }>;
    if (!memoryColumns.some(column => column.name === "closed_at")) db.exec("ALTER TABLE memory_records ADD COLUMN closed_at INTEGER");
    // Additive column migrations (CREATE IF NOT EXISTS can't add columns,
    // so guard with PRAGMA — this block re-runs safely on every boot).
    const cols = db.prepare(`PRAGMA table_info(notes)`).all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has("deleted_at")) db.exec(`ALTER TABLE notes ADD COLUMN deleted_at INTEGER`);
    if (!names.has("is_pinned")) db.exec(`ALTER TABLE notes ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0`);
    // Materialized property cache (JSON). The raw YAML frontmatter embedded in
    // content remains the source of truth; this column exists for cheap
    // WHERE-based filtering and list payloads, and is re-synced on every write.
    if (!names.has("properties")) db.exec(`ALTER TABLE notes ADD COLUMN properties TEXT NOT NULL DEFAULT '{}'`);
    if (!names.has("content_revision")) db.exec("ALTER TABLE notes ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 1");
    db.exec(`CREATE TRIGGER IF NOT EXISTS note_content_revision AFTER UPDATE OF content ON notes
      WHEN OLD.content <> NEW.content BEGIN
        UPDATE notes SET content_revision = OLD.content_revision + 1 WHERE id = NEW.id;
      END;
      CREATE TABLE IF NOT EXISTS folder_collections (
        folder TEXT PRIMARY KEY REFERENCES folders(path) ON DELETE CASCADE ON UPDATE CASCADE,
        config TEXT NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS note_property_defs (
        note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
        fields TEXT NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS task_projects (note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
        config TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 1);
      CREATE INDEX IF NOT EXISTS idx_task_project ON notes(json_extract(properties, '$.task_project_id'), title, id)
        WHERE deleted_at IS NULL AND json_valid(properties) AND lower(json_extract(properties, '$.type')) = 'task';`);
    const projectCols = new Set((db.prepare(`PRAGMA table_info(task_projects)`).all() as Array<{ name: string }>).map((c) => c.name));
    if (!projectCols.has("config")) db.exec(`ALTER TABLE task_projects ADD COLUMN config TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE task_projects ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;`);
    // Embedding freshness metadata (see CONTEXT.md / docs/adr/0001). Guarded the
    // same way so this block re-runs safely on every boot.
    const embCols = db.prepare(`PRAGMA table_info(note_embeddings)`).all() as Array<{ name: string }>;
    const embNames = new Set(embCols.map((c) => c.name));
    if (!embNames.has("content_hash")) db.exec(`ALTER TABLE note_embeddings ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''`);
    if (!embNames.has("dim")) db.exec(`ALTER TABLE note_embeddings ADD COLUMN dim INTEGER NOT NULL DEFAULT 0`);
    if (!embNames.has("input_version")) db.exec(`ALTER TABLE note_embeddings ADD COLUMN input_version INTEGER NOT NULL DEFAULT 1`);
    const accountColumns = db.prepare("PRAGMA table_info(finance_accounts)").all() as Array<{ name: string }>;
    const accountNames = new Set(accountColumns.map(column => column.name));
    if (!accountNames.has("account_group")) db.exec("ALTER TABLE finance_accounts ADD COLUMN account_group TEXT NOT NULL DEFAULT ''");
    if (!accountNames.has("include_in_summary")) db.exec("ALTER TABLE finance_accounts ADD COLUMN include_in_summary INTEGER NOT NULL DEFAULT 1 CHECK (include_in_summary IN (0, 1))");
    if (!accountNames.has("maintaining_balance_cents")) db.exec("ALTER TABLE finance_accounts ADD COLUMN maintaining_balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (typeof(maintaining_balance_cents) = 'integer' AND maintaining_balance_cents BETWEEN 0 AND 9007199254740991)");
    if (!accountNames.has("credit_limit_cents")) {
      // Schema 4: rebuild so the kind CHECK admits credit. Foreign keys are off during migrations; IDs are copied verbatim.
      const copied = "id, name, kind, currency, opening_balance_cents, archived, maintaining_balance_cents, account_group, include_in_summary, version, created_at, updated_at";
      db.exec(`CREATE TABLE finance_accounts_v4 (${FINANCE_ACCOUNT_COLUMNS});
        INSERT INTO finance_accounts_v4 (${copied}) SELECT ${copied} FROM finance_accounts;
        DROP TABLE finance_accounts;
        ALTER TABLE finance_accounts_v4 RENAME TO finance_accounts;
        CREATE INDEX IF NOT EXISTS idx_finance_accounts_list ON finance_accounts (archived, created_at, id);`);
    }
    // Schema 5: optional bank/wallet logo id (see features/finance/account-logos.ts). Re-read columns: the v4 rebuild above replaces the table.
    const logoColumns = db.prepare("PRAGMA table_info(finance_accounts)").all() as Array<{ name: string }>;
    if (!logoColumns.some(column => column.name === "logo")) db.exec("ALTER TABLE finance_accounts ADD COLUMN logo TEXT NOT NULL DEFAULT ''");
    const goalColumns = db.prepare("PRAGMA table_info(finance_goals)").all() as Array<{ name: string }>;
    if (!goalColumns.some(column => column.name === "linked_account_id")) {
      db.exec(`ALTER TABLE finance_goals ADD COLUMN linked_account_id TEXT REFERENCES finance_accounts(id);
        INSERT INTO finance_goal_movements (id, goal_id, type, source_account_id, amount_cents, created_at)
          SELECT 'goal-migration:' || a.goal_id || ':' || a.account_id, a.goal_id, 'deposit', a.account_id, a.amount_cents, g.updated_at
          FROM finance_goal_allocations a JOIN finance_goals g ON g.id = a.goal_id WHERE g.archived = 0;`);
    }
    // Schema 6: a linked goal's progress is its account's live balance, so its old contribution rows no longer apply.
    // Balances and goal movements are untouched.
    if (stamped < 6) db.exec("DELETE FROM finance_goal_allocations WHERE goal_id IN (SELECT id FROM finance_goals WHERE linked_account_id IS NOT NULL)");
    for (const table of ["finance_transactions", "finance_movements"]) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      const existing = new Set(columns.map(column => column.name));
      if (!existing.has("hidden")) db.exec(`ALTER TABLE ${table} ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))`);
      if (!existing.has("reverted")) db.exec(`ALTER TABLE ${table} ADD COLUMN reverted INTEGER NOT NULL DEFAULT 0 CHECK (reverted IN (0, 1))`);
    }
    db.exec(`CREATE TABLE IF NOT EXISTS finance_credit_statements (
      account_id TEXT NOT NULL REFERENCES finance_accounts(id) ON DELETE CASCADE,
      statement_date TEXT NOT NULL, due_date TEXT NOT NULL,
      balance_cents INTEGER NOT NULL CHECK (typeof(balance_cents)='integer' AND balance_cents BETWEEN 0 AND 9007199254740991),
      minimum_due_cents INTEGER NOT NULL CHECK (typeof(minimum_due_cents)='integer' AND minimum_due_cents BETWEEN 0 AND balance_cents),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY(account_id, statement_date)
    );`);
    const accountPaymentColumns = db.prepare("PRAGMA table_info(finance_accounts)").all() as Array<{ name: string }>;
    if (!accountPaymentColumns.some(column => column.name === "payment_account_id")) {
      db.exec("ALTER TABLE finance_accounts ADD COLUMN payment_account_id TEXT REFERENCES finance_accounts(id)");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS finance_cashbacks (
      expense_id TEXT PRIMARY KEY REFERENCES finance_transactions(id) ON DELETE CASCADE,
      income_id TEXT NOT NULL UNIQUE REFERENCES finance_transactions(id) ON DELETE CASCADE,
      mode TEXT NOT NULL CHECK (mode IN ('percent', 'amount')), value TEXT NOT NULL
    );`);
    if (stamped < 7) db.exec(`
      CREATE TABLE finance_cashbacks_v7 (
        expense_id TEXT PRIMARY KEY REFERENCES finance_transactions(id) ON DELETE CASCADE,
        income_id TEXT UNIQUE REFERENCES finance_transactions(id) ON DELETE CASCADE,
        mode TEXT NOT NULL CHECK (mode IN ('percent', 'amount')), value TEXT NOT NULL,
        account_id TEXT REFERENCES finance_accounts(id)
      );
      INSERT INTO finance_cashbacks_v7 (expense_id,income_id,mode,value) SELECT expense_id,income_id,mode,value FROM finance_cashbacks;
      DROP TABLE finance_cashbacks;
      ALTER TABLE finance_cashbacks_v7 RENAME TO finance_cashbacks;
    `);
    db.exec(`CREATE TABLE IF NOT EXISTS finance_cashback_applications (
      income_id TEXT PRIMARY KEY REFERENCES finance_transactions(id) ON DELETE CASCADE,
      expense_id TEXT NOT NULL REFERENCES finance_cashbacks(expense_id) ON DELETE CASCADE
    ); CREATE INDEX IF NOT EXISTS idx_finance_cashback_applications_expense ON finance_cashback_applications(expense_id);`);
    if (stamped < 8) db.exec(`INSERT OR IGNORE INTO finance_cashback_applications (income_id,expense_id)
      SELECT income_id,expense_id FROM finance_cashbacks WHERE income_id IS NOT NULL;`);
    db.exec(`CREATE TABLE IF NOT EXISTS finance_refunds (
      id TEXT PRIMARY KEY, expense_id TEXT NOT NULL REFERENCES finance_transactions(id),
      account_id TEXT NOT NULL REFERENCES finance_accounts(id),
      amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
      transaction_date TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', tag_ids TEXT NOT NULL DEFAULT '[]',
      hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)), reverted INTEGER NOT NULL DEFAULT 0 CHECK (reverted IN (0, 1)),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_finance_refunds_expense ON finance_refunds(expense_id);`);
    db.exec(`CREATE TABLE IF NOT EXISTS finance_note_links (
      activity_id TEXT NOT NULL,
      note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      PRIMARY KEY (activity_id, note_id)
    ); CREATE INDEX IF NOT EXISTS idx_finance_note_links_note ON finance_note_links(note_id);`);
    db.exec(`CREATE TABLE IF NOT EXISTS finance_obligation_payments (
      id TEXT PRIMARY KEY, obligation_id TEXT NOT NULL REFERENCES finance_obligations(id),
      cash_activity_id TEXT NOT NULL UNIQUE REFERENCES finance_transactions(id),
      amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
      created_at INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_finance_obligation_payments_obligation ON finance_obligation_payments(obligation_id, created_at, id);
    CREATE TABLE IF NOT EXISTS finance_obligation_writeoffs (
      id TEXT PRIMARY KEY, obligation_id TEXT NOT NULL REFERENCES finance_obligations(id),
      amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 9007199254740991),
      reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 2000), created_at INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_finance_obligation_writeoffs_obligation ON finance_obligation_writeoffs(obligation_id, created_at, id);`);
    const obligationColumns = new Set((db.prepare("PRAGMA table_info(finance_obligations)").all() as Array<{ name: string }>).map(column => column.name));
    if (!obligationColumns.has("starting_progress_cents")) db.exec("ALTER TABLE finance_obligations ADD COLUMN starting_progress_cents INTEGER NOT NULL DEFAULT 0 CHECK (typeof(starting_progress_cents) = 'integer' AND starting_progress_cents BETWEEN 0 AND opening_principal_cents)");
    if (!obligationColumns.has("counterparty_type")) db.exec("ALTER TABLE finance_obligations ADD COLUMN counterparty_type TEXT CHECK (counterparty_type IS NULL OR counterparty_type IN ('person','entity','organization'))");
    if (!obligationColumns.has("notes")) db.exec("ALTER TABLE finance_obligations ADD COLUMN notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000)");
    db.exec(`CREATE TABLE IF NOT EXISTS finance_import_migrations (
      id TEXT PRIMARY KEY, source_hash TEXT NOT NULL UNIQUE, proposal_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL, result_json TEXT NOT NULL
    ); CREATE TABLE IF NOT EXISTS finance_import_records (
      id INTEGER PRIMARY KEY,
      migration_id TEXT NOT NULL REFERENCES finance_import_migrations(id), collection TEXT NOT NULL,
      source_id TEXT NOT NULL, source_path TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('imported','skipped','excluded')),
      reason TEXT, source_json TEXT NOT NULL
    );`);
    const importRecordColumns = new Set((db.prepare("PRAGMA table_info(finance_import_records)").all() as Array<{ name: string }>).map(column => column.name));
    if (!importRecordColumns.has("id")) {
      db.exec(`ALTER TABLE finance_import_records RENAME TO finance_import_records_legacy;
        CREATE TABLE finance_import_records (
          id INTEGER PRIMARY KEY,
          migration_id TEXT NOT NULL REFERENCES finance_import_migrations(id), collection TEXT NOT NULL,
          source_id TEXT NOT NULL, source_path TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('imported','skipped','excluded')),
          reason TEXT, source_json TEXT NOT NULL
        );
        INSERT INTO finance_import_records (id,migration_id,collection,source_id,source_path,status,reason,source_json)
          SELECT rowid,migration_id,collection,source_id,source_path,status,reason,source_json FROM finance_import_records_legacy;
        DROP TABLE finance_import_records_legacy;`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_finance_import_records_status ON finance_import_records(migration_id,status,collection);
      CREATE INDEX IF NOT EXISTS idx_finance_import_records_identity ON finance_import_records(migration_id,collection,source_id);`);
    const planColumns = new Set((db.prepare("PRAGMA table_info(finance_plans)").all() as Array<{ name: string }>).map(column => column.name));
    if (!planColumns.has("schedule_id")) db.exec("ALTER TABLE finance_plans ADD COLUMN schedule_id TEXT REFERENCES finance_schedules(id)");
    if (!planColumns.has("occurrence_date")) db.exec("ALTER TABLE finance_plans ADD COLUMN occurrence_date TEXT");
    if (!planColumns.has("schedule_generation")) db.exec("ALTER TABLE finance_plans ADD COLUMN schedule_generation INTEGER");
    if (!planColumns.has("cancel_reason")) db.exec("ALTER TABLE finance_plans ADD COLUMN cancel_reason TEXT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_occurrence_identity ON finance_plans(schedule_id, schedule_generation, occurrence_date)");
    for (const table of ["finance_plans", "finance_schedules"]) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!columns.some(column => column.name === "obligation_id")) db.exec(`ALTER TABLE ${table} ADD COLUMN obligation_id TEXT REFERENCES finance_obligations(id)`);
    }
    for (const table of ["finance_plans", "finance_schedules"]) {
      const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(column => column.name));
      if (!columns.has("logged_time")) db.exec(`ALTER TABLE ${table} ADD COLUMN logged_time TEXT NOT NULL DEFAULT '00:00'`);
      if (!columns.has("timezone")) db.exec(`ALTER TABLE ${table} ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC'`);
      if (table === "finance_plans") {
        if (!columns.has("automatic_eligible")) db.exec("ALTER TABLE finance_plans ADD COLUMN automatic_eligible INTEGER NOT NULL DEFAULT 0 CHECK (automatic_eligible IN (0,1))");
        if (!columns.has("slot_index")) db.exec("ALTER TABLE finance_plans ADD COLUMN slot_index INTEGER CHECK (slot_index >= 0)");
        if (!columns.has("automatic_posted")) db.exec("ALTER TABLE finance_plans ADD COLUMN automatic_posted INTEGER NOT NULL DEFAULT 0 CHECK (automatic_posted IN (0,1)); UPDATE finance_plans SET automatic_posted=1 WHERE status='satisfied'");
      } else {
        if (!columns.has("handling")) db.exec("ALTER TABLE finance_schedules ADD COLUMN handling TEXT NOT NULL DEFAULT 'manual' CHECK (handling IN ('manual','automatic'))");
        if (!columns.has("max_occurrences")) db.exec("ALTER TABLE finance_schedules ADD COLUMN max_occurrences INTEGER CHECK (max_occurrences BETWEEN 1 AND 4000000)");
        if (!columns.has("total_limit_cents")) db.exec("ALTER TABLE finance_schedules ADD COLUMN total_limit_cents INTEGER CHECK (total_limit_cents IS NULL OR (typeof(total_limit_cents)='integer' AND total_limit_cents BETWEEN 1 AND 9007199254740991))");
        if (!columns.has("slot_offset")) db.exec("ALTER TABLE finance_schedules ADD COLUMN slot_offset INTEGER NOT NULL DEFAULT 0 CHECK (slot_offset >= 0)");
        if (!columns.has("automatic_error")) db.exec("ALTER TABLE finance_schedules ADD COLUMN automatic_error TEXT");
        if (!columns.has("deleted_at")) db.exec("ALTER TABLE finance_schedules ADD COLUMN deleted_at INTEGER");
      }
    }
    const paymentColumns = db.prepare("PRAGMA table_info(finance_obligation_payments)").all() as Array<{ name: string }>;
    if (!paymentColumns.some(column => column.name === "fee_transaction_id")) db.exec("ALTER TABLE finance_obligation_payments ADD COLUMN fee_transaction_id TEXT REFERENCES finance_transactions(id)");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_payment_fee ON finance_obligation_payments(fee_transaction_id)");
    db.exec(`CREATE TABLE IF NOT EXISTS finance_interest_configurations (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES finance_accounts(id),
      start_date TEXT NOT NULL, end_date TEXT,
      annual_rate_scaled INTEGER NOT NULL CHECK (annual_rate_scaled BETWEEN 0 AND 9007199254740991),
      tax_scaled INTEGER NOT NULL CHECK (tax_scaled BETWEEN 0 AND 1000000),
      frequency TEXT NOT NULL CHECK (frequency IN ('daily','monthly','quarterly','yearly')),
      actor_id TEXT NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      CHECK (end_date IS NULL OR end_date >= start_date),
      UNIQUE(account_id, start_date), UNIQUE(id, account_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_interest_active ON finance_interest_configurations(account_id) WHERE end_date IS NULL;
    CREATE TABLE IF NOT EXISTS finance_interest_periods (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES finance_accounts(id),
      configuration_id TEXT NOT NULL,
      start_date TEXT NOT NULL, end_date TEXT NOT NULL, payout_date TEXT NOT NULL,
      payout_transaction_id TEXT UNIQUE REFERENCES finance_transactions(id),
      amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents)='integer' AND amount_cents BETWEEN 0 AND 9007199254740991),
      carry_numerator TEXT NOT NULL, processed_at INTEGER NOT NULL,
      FOREIGN KEY(configuration_id, account_id) REFERENCES finance_interest_configurations(id, account_id),
      CHECK (end_date > start_date AND payout_date >= end_date),
      UNIQUE(configuration_id, start_date, end_date), UNIQUE(id, account_id)
    );
    CREATE INDEX IF NOT EXISTS idx_finance_interest_due ON finance_interest_periods(account_id, payout_date);
    CREATE TABLE IF NOT EXISTS finance_interest_adjustments (
      id TEXT PRIMARY KEY, period_id TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES finance_accounts(id),
      amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents)='integer' AND amount_cents != 0 AND amount_cents BETWEEN -9007199254740991 AND 9007199254740991),
      transaction_date TEXT NOT NULL, created_at INTEGER NOT NULL,
      FOREIGN KEY(period_id, account_id) REFERENCES finance_interest_periods(id, account_id)
    );
    CREATE INDEX IF NOT EXISTS idx_finance_interest_adjustment_account ON finance_interest_adjustments(account_id, transaction_date);`);
    const interestAdjustmentColumns = db.prepare("PRAGMA table_info(finance_interest_adjustments)").all() as Array<{ name: string }>;
    if (!interestAdjustmentColumns.some(column => column.name === "hidden")) db.exec(`ALTER TABLE finance_interest_adjustments ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1));
      ALTER TABLE finance_interest_adjustments ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991);
      ALTER TABLE finance_interest_adjustments ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;`);
    db.exec(`CREATE TABLE IF NOT EXISTS finance_interest_state (
      account_id TEXT PRIMARY KEY REFERENCES finance_accounts(id),
      source_snapshot TEXT, carry_numerator TEXT NOT NULL DEFAULT '0', processed_payout_date TEXT, category_id TEXT REFERENCES finance_classifications(id) ON DELETE SET NULL,
      category_initialized INTEGER NOT NULL DEFAULT 0 CHECK (category_initialized IN (0,1)),
      automatic_error TEXT
    );
    CREATE TABLE IF NOT EXISTS finance_interest_cursors (
      configuration_id TEXT PRIMARY KEY REFERENCES finance_interest_configurations(id),
      cursor_date TEXT NOT NULL
    );`);
    // Preserve existing folders, including ancestors and folders of trashed notes.
    const folders = db.prepare("SELECT DISTINCT folder FROM notes").all() as Array<{ folder: string }>;
    const insertFolder = db.prepare("INSERT OR IGNORE INTO folders (path) VALUES (?)");
    for (const { folder } of folders) {
      const parts = folder.split("/").filter(Boolean);
      for (let i = 1; i <= parts.length; i++) insertFolder.run(parts.slice(0, i).join("/"));
    }
    if (stamped < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  db.pragma("foreign_keys = ON");
  _db = db;
  _dbFile = file;
  _dbIdentity = fileIdentity(file);
  return db;
}

/**
 * Minimal probe used by the health adapter. It deliberately ignores the
 * maintenance marker: the updater validates a new image through health, which
 * runs migrations, while every other writer stays fenced.
 */
export function checkDatabase(): void {
  openDb().prepare("SELECT 1").get();
}

export function now(): number {
  return Math.floor(Date.now() / 1000);
}

export function uid(): string {
  return crypto.randomUUID();
}
