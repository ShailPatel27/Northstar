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
  return { id, full_name, department, role, email, workspace: user.workspace, demo: !!user.expires };
}

function cookie(request, value, ttl) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `northstar_session=${value}; Path=/northstar/; Max-Age=${ttl / 1000}; HttpOnly; SameSite=Strict${secure}`;
}

function sessionId(request) {
  const raw = request.headers.get("Cookie")?.match(/(?:^|;\s*)northstar_session=([0-9a-f]{64})(?:;|$)/);
  return digest(raw?.[1] || "");
}

async function authenticate(request, db, optional = false) {
  const account = await db.one(`SELECT u.id,u.workspace AS home,u.email,u.full_name,u.department,w.expires
    FROM sessions s JOIN users u ON s.user_id=u.id JOIN workspaces w ON u.workspace=w.id
    WHERE s.digest=? AND s.expires>? AND (w.expires IS NULL OR w.expires>?)`,
  sessionId(request), Date.now(), Date.now());
  if (!account && optional) return null;
  requireThat(account, 401, "Sign in to continue.");
  const workspace = request.headers.get("X-Northstar-Workspace") || account.home;
  const grant = await db.one("SELECT role FROM workspace_people WHERE user_id=? AND workspace=?", account.id, workspace);
  requireThat(grant, 403, "You do not have access to this workspace.");
  return { ...account, workspace, role: grant.role };
}

async function me(db, user) {
  const workspaces = await db.all(`SELECT p.workspace AS id,p.role,owner.full_name AS owner
    FROM workspace_people p JOIN users owner ON owner.workspace=p.workspace AND owner.role='admin'
    WHERE p.user_id=? ORDER BY p.workspace=? DESC, p.joined_at`, user.id, user.home);
  return json({ ...profile(user), workspaces });
}

const unavailable = "This invitation has expired or has already been used.";
async function invitation(db, token) {
  requireThat(typeof token === "string" && /^[0-9a-f]{64}$/.test(token), 422, "This invitation link is incomplete or invalid.");
  const key = digest(token);
  const group = await db.one(`SELECT g.id,g.name,g.workspace,u.full_name AS owner
    FROM invites i JOIN groups g ON i.group_id=g.id
    JOIN users u ON u.workspace=g.workspace AND u.role='admin'
    WHERE i.digest=? AND i.expires>?`, key, Date.now());
  requireThat(group, 422, unavailable);
  return { group, key };
}

async function groupAccess(db, user, group) {
  const grant = await db.one("SELECT role FROM workspace_people WHERE user_id=? AND workspace=?", user.id, group.workspace);
  const role = grant?.role || "employee";
  const alreadyJoined = role === "admin" || !!await db.one(
    "SELECT 1 FROM memberships WHERE user_id=? AND group_id=?", user.id, group.id);
  return { role, alreadyJoined };
}

async function previewInvitation(db, request, data) {
  const { group } = await invitation(db, data.invite);
  const info = { group: group.name, owner: group.owner };
  // A valid session cookie works even in a tab without a local login marker.
  const user = await authenticate(request, db, true);
  if (user?.expires) info.demo = true;
  if (user && !user.expires) {
    const { alreadyJoined } = await groupAccess(db, user, group);
    info.account = { id: user.id, email: user.email, joinedWorkspace: alreadyJoined ? group.workspace : null };
  }
  return json(info);
}

async function acceptInvite(db, user, token) {
  requireThat(!user.expires, 403, "Sign in with a permanent account to join a group.");
  const { group, key } = await invitation(db, token);
  const home = user.home || user.workspace;
  const { role, alreadyJoined } = await groupAccess(db, user, group);
  // Opening your own link must not spend the invitation.
  if (!alreadyJoined) {
    const timestamp = now();
    const valid = "FROM invites WHERE digest=? AND group_id=? AND expires>?";
    const args = [key, group.id, Date.now()];
    // All writes depend on the same live invite inside a single D1 transaction.
    // A concurrent redemption that already deleted it leaves every statement a no-op.
    const ops = [];
    if (group.workspace !== home) {
      ops.push(db.sql(`INSERT OR IGNORE INTO joined_workspaces SELECT ?,?,? ${valid}`,
        user.id, group.workspace, timestamp, ...args));
    }
    ops.push(db.sql(`INSERT OR IGNORE INTO memberships SELECT ?,group_id ${valid}`, user.id, ...args),
      db.sql(`INSERT INTO events(workspace,actor,action,details,created_at)
        SELECT ?,?,'invitation_accepted',?,? ${valid}`, group.workspace, user.email, group.name, timestamp, ...args),
      db.sql(`DELETE ${valid}`, ...args));
    const results = await db.batch(ops);
    requireThat(results.at(-1).meta.changes === 1, 422, unavailable);
  }
  return { ...user, home, workspace: group.workspace, role };
}

async function register(db, payload, demo) {
  const name = demo ? "Demo User" : field(payload.full_name, "Name", 2, 100);
  const email = demo ? `${crypto.randomUUID()}@demo.invalid` : field(payload.email, "Email", 5, 254).toLowerCase();
  requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 422, "Enter a valid email address.");
  const department = field(payload.department, "Department", 0, 100);
  const invite = field(payload.invite, "Invitation", 0, 64);
  if (!demo) requireThat(typeof payload.password === "string" && payload.password.length >= 8 &&
    payload.password.length <= 128, 422, "Use a password with 8–128 characters.");
  const password = demo ? null : passwordHash(payload.password);
  const workspace = crypto.randomUUID();
  const ops = [];
  if (invite) {
    const { group, key } = await invitation(db, invite);
    // Resolve the workspace inside the batch so concurrent redemptions cannot both succeed.
    ops.push(db.sql(`INSERT INTO users(workspace,email,full_name,department,role,password,created_at)
      VALUES((SELECT g.workspace FROM invites i JOIN groups g ON g.id=i.group_id WHERE i.digest=? AND i.expires>?),
      ?,?,?,'employee',?,?)`, key, Date.now(), email, name, department, password, now()),
    db.sql("INSERT INTO memberships VALUES((SELECT id FROM users WHERE email=?),?)", email, group.id),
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
    if (data.invite) user = await acceptInvite(db, user, data.invite);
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
export { auth, authenticate, profile, me, previewInvitation, acceptInvite };
