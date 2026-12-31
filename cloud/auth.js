import { scryptSync, timingSafeEqual } from "node:crypto";
import { now, secret, digest, requireThat, field, json } from "./common.js";
import { seed } from "./library.js";

const DAY = 86400000;
const lifetime = 30 * DAY;
function passwordHash(password, salt = secret()) {
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

function profile(user) {
  const { id, full_name, department, role, email } = user;
  return { id, full_name, department, role, email, demo: !!user.expires };
}

function cookie(request, value, ttl) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `northstar_session=${value}; Path=/northstar/; Max-Age=${ttl / 1000}; HttpOnly; SameSite=Strict${secure}`;
}

function sessionId(request) {
  const raw = request.headers.get("Cookie")?.match(/(?:^|;\s*)northstar_session=([0-9a-f]{64})(?:;|$)/);
  return digest(raw?.[1] || "");
}

async function authenticate(request, db) {
  const user = await db.one(`SELECT u.id,u.workspace,u.email,u.full_name,u.department,u.role,w.expires
    FROM sessions s JOIN users u ON s.user_id=u.id JOIN workspaces w ON u.workspace=w.id
    WHERE s.digest=? AND s.expires>? AND (w.expires IS NULL OR w.expires>?)`,
  sessionId(request), Date.now(), Date.now());
  requireThat(user, 401, "Sign in to continue.");
  return user;
}

async function register(db, payload, demo) {
  const name = demo ? "Alex Morgan" : field(payload.full_name, "Name", 2, 100);
  const email = demo ? `${crypto.randomUUID()}@demo.invalid` : field(payload.email, "Email", 5, 254).toLowerCase();
  requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 422, "Enter a valid email address.");
  const department = field(payload.department, "Department", 0, 100);
  const invite = field(payload.invite, "Invitation", 0, 64);
  const key = digest(invite);
  if (!demo) requireThat(typeof payload.password === "string" && payload.password.length >= 8 &&
    payload.password.length <= 128, 422, "Use a password with 8–128 characters.");
  const password = demo ? null : passwordHash(payload.password);
  const workspace = crypto.randomUUID();
  const ops = [];
  if (invite) {
    const group = await db.one("SELECT group_id FROM invites WHERE digest=? AND expires>?", key, Date.now());
    requireThat(group, 422, "This invitation has expired or has already been used.");
    // Resolve the workspace inside the batch so concurrent redemptions cannot both succeed.
    ops.push(db.sql(`INSERT INTO users(workspace,email,full_name,department,role,password,created_at)
      VALUES((SELECT g.workspace FROM invites i JOIN groups g ON g.id=i.group_id WHERE i.digest=? AND i.expires>?),
      ?,?,?,'employee',?,?)`, key, Date.now(), email, name, department, password, now()),
    db.sql("INSERT INTO memberships VALUES((SELECT id FROM users WHERE email=?),?)", email, group.group_id),
    db.sql("DELETE FROM invites WHERE digest=?", key));
  } else {
    ops.push(db.sql("INSERT INTO workspaces VALUES(?,?)", workspace, demo ? Date.now() + DAY : null),
      db.sql(`INSERT INTO users(workspace,email,full_name,department,role,password,created_at)
        VALUES(?,?,?,?,'admin',?,?)`, workspace, email, name, department, password, now()),
      db.sql("INSERT INTO groups(workspace,name,description) VALUES(?,?,?)", workspace, "Team", "Shared team documents"),
      db.sql(`INSERT INTO memberships SELECT u.id,g.id FROM users u JOIN groups g ON u.workspace=g.workspace
        WHERE u.workspace=?`, workspace));
    if (demo || payload.samples === "yes") ops.push(...seed(db, workspace));
  }
  try {
    await db.batch(ops);
  } catch (error) {
    requireThat(!String(error).includes("UNIQUE constraint failed: users.email"), 409, "This email already has an account.");
    requireThat(!String(error).includes("NOT NULL constraint failed: users.workspace"), 409, "Invitation already used.");
    throw error;
  }
  return db.one("SELECT u.*,w.expires FROM users u JOIN workspaces w ON w.id=u.workspace WHERE u.email=?", email);
}

async function auth(request, action, data, db) {
  if (action === "logout") {
    await db.sql("DELETE FROM sessions WHERE digest=?", sessionId(request)).run();
    return json({ message: "Signed out." }, 200, { "Set-Cookie": cookie(request, "", 0) });
  }
  let user;
  if (action === "login") {
    user = await db.one("SELECT * FROM users WHERE email=?", field(data.email, "Email", 5, 254).toLowerCase());
    const stored = user?.password || "";
    const password = typeof data.password === "string" ? data.password.slice(0, 129) : "";
    const candidate = passwordHash(password, stored.split(":")[0] || secret());
    requireThat(stored && timingSafeEqual(new TextEncoder().encode(stored), new TextEncoder().encode(candidate)),
      401, "Email or password is incorrect.");
  } else {
    user = action === "demo" ? await register(db, {}, true) : await register(db, data, false);
  }
  const token = secret();
  const ttl = user.expires ? DAY : lifetime;
  await db.batch([
    db.sql("DELETE FROM sessions WHERE digest=?", sessionId(request)),
    db.sql("INSERT INTO sessions VALUES(?,?,?)", digest(token), user.id, Date.now() + ttl),
    db.log(user, action)
  ]);
  return json({ user: profile(user) }, action === "login" ? 200 : 201, { "Set-Cookie": cookie(request, token, ttl) });
}
export { auth, authenticate, profile };
