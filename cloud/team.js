import { json, field, requireThat, secret, digest } from "./common.js";

async function team(db, user, path, method, data) {
  const admin = user.role === "admin";
  if (path === "/groups" && method === "GET") {
    return json(await db.all(`SELECT g.id,g.name,g.description,
      (SELECT COUNT(*) FROM memberships m WHERE m.group_id=g.id) AS member_count
      FROM groups g WHERE g.workspace=? AND (?='admin' OR g.id IN
        (SELECT group_id FROM memberships WHERE user_id=?)) ORDER BY g.name`, user.workspace, user.role, user.id));
  }
  requireThat(admin, 403, "Administrator access required.");
  if (path === "/admin/users" && method === "GET") {
    const people = await db.all(`SELECT u.id,u.email,u.full_name,p.role,u.department,p.joined_at AS created_at
      FROM workspace_people p JOIN users u ON u.id=p.user_id
      WHERE p.workspace=? ORDER BY u.full_name`, user.workspace);
    const memberships = await db.all(`SELECT m.user_id,g.id,g.name FROM memberships m
      JOIN groups g ON m.group_id=g.id WHERE g.workspace=?`, user.workspace);
    return json(people.map(person => ({
      ...person, groups: memberships.filter(m => m.user_id === person.id).map(({ id, name }) => ({ id, name }))
    })));
  }
  if (path === "/admin/audit" && method === "GET") {
    return json(await db.all(`SELECT action,actor,details,created_at FROM events
      WHERE workspace=? ORDER BY id DESC LIMIT 100`, user.workspace));
  }
  if (path === "/groups" && method === "POST") {
    const name = field(data.name, "Group name", 2, 80);
    const description = field(data.description, "Description", 0, 300);
    const size = await db.one("SELECT count(*) AS n FROM groups WHERE workspace=?", user.workspace);
    requireThat(size.n < 32, 409, "This workspace already has 32 groups.");
    const group = await db.one(`INSERT OR IGNORE INTO groups(workspace,name,description)
      VALUES(?,?,?) RETURNING id,name,description`, user.workspace, name, description);
    requireThat(group, 409, "This group already exists.");
    await db.log(user, "group_created", name).run();
    return json(group, 201);
  }
  const route = path.match(/^\/groups\/(\d+)\/(invite|members)(?:\/(\d+))?$/);
  requireThat(route, 404, "Unknown route.");
  const [, groupId, action, memberId] = route;
  const group = await db.one("SELECT id,name FROM groups WHERE workspace=? AND id=?", user.workspace, groupId);
  requireThat(group, 404, "Group unavailable.");
  if (action === "invite" && method === "POST") {
    requireThat(!user.expires, 403, "Create your own workspace to invite people.");
    const token = secret();
    const expires = Date.now() + 86400000;
    await db.batch([db.sql("INSERT INTO invites VALUES(?,?,?)", digest(token), group.id, expires),
      db.log(user, "invitation_created", group.name)]);
    return json({ token, expires }, 201);
  }
  const add = method === "POST" && !memberId;
  requireThat(action === "members" && (add || (method === "DELETE" && memberId)), 405, "Invalid operation.");
  const member = await db.one(`SELECT u.id,u.email FROM workspace_people p JOIN users u ON u.id=p.user_id
    WHERE p.workspace=? AND p.user_id=?`,
    user.workspace, Number(add ? data.user_id : memberId) || 0);
  requireThat(member, 404, "User unavailable.");
  await db.batch([db.sql(add ? "INSERT OR IGNORE INTO memberships VALUES(?,?)" :
    "DELETE FROM memberships WHERE user_id=? AND group_id=?", member.id, group.id),
  db.log(user, add ? "group_member_added" : "group_member_removed", `${member.email} · ${group.name}`)]);
  return json({ updated: true }, add ? 201 : 200);
}
export { team };
