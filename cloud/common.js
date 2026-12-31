import { createHash, randomBytes } from "node:crypto";

const now = () => new Date().toISOString();
const secret = () => randomBytes(32).toString("hex");
const digest = value => createHash("sha256").update(value).digest("hex");

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireThat(ok, status, message) {
  if (!ok) throw new ApiError(status, message);
}

function field(value, name, min, max) {
  const text = typeof value === "string" ? value.trim() : "";
  requireThat(text.length >= min && text.length <= max, 422, `${name} must be ${min}–${max} characters.`);
  return text;
}

function database(db) {
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  return {
    sql,
    one: (query, ...args) => sql(query, ...args).first(),
    all: async (query, ...args) => (await sql(query, ...args).all()).results,
    batch: statements => db.batch(statements),
    log: (user, action, details = "") => sql("INSERT INTO events(workspace,actor,action,details,created_at) VALUES(?,?,?,?,?)",
      user.workspace, user.email, action, details, now())
  };
}

function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...extra } });
}

export { ApiError, now, secret, digest, requireThat, field, database, json };
