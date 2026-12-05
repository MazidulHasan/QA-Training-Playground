/**
 * Database checks for tests, without exposing PostgreSQL: statements run through the
 * SQL Practice API (`POST /sql-practice/execute`) as admin_user, as a restricted database role.
 * Reads run in a read-only transaction; tests only ever read.
 */
export class Db {
  /** @param {import('./api.js').ApiClient} admin a signed-in client with sql_practice:use */
  constructor(admin) {
    this.admin = admin;
  }

  /** Runs one SELECT and returns rows as objects. */
  async query(sql) {
    const response = await this.admin.post("/sql-practice/execute", { sql });
    const body = await response.json();
    if (!response.ok()) throw new Error(`SQL failed (${response.status()}): ${body.error?.message}\n${sql}`);
    return body.rows.map((row) => Object.fromEntries(body.columns.map((c, i) => [c.name, row[i]])));
  }

  async one(sql) {
    const rows = await this.query(sql);
    if (rows.length !== 1) throw new Error(`Expected one row, got ${rows.length}\n${sql}`);
    return rows[0];
  }
}

/** SQL string literal (tests build queries from values they control, never from user input). */
export const lit = (value) => `'${String(value).replace(/'/g, "''")}'`;
