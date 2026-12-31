import leave from "../sample_docs/hr_leave_policy.txt";
import expenses from "../sample_docs/finance_expense_policy.txt";
import engineering from "../sample_docs/engineering_handbook.txt";
import { now, requireThat, field, json, ApiError } from "./common.js";

const types = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroenabled.12",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};
function passages(db, id, text) {
  const parts = [];
  for (let i = 0; i < text.length;) {
    const end = Math.min(i + 900, text.length);
    const newline = text.lastIndexOf("\n", end);
    const cut = end === text.length ? end : newline > i + 350 ? newline : end;
    parts.push(text.slice(i, cut));
    if (cut === text.length) break;
    i = cut - 80;
  }
  return db.sql("INSERT INTO passages SELECT ?,key,value FROM json_each(?)", id, JSON.stringify(parts));
}

function seed(db, workspace) {
  return [["Annual leave policy.txt", leave], ["Expense policy.txt", expenses], ["Engineering handbook.txt", engineering]]
    .flatMap(([name, text]) => {
      const id = crypto.randomUUID();
      return [db.sql(`INSERT INTO documents SELECT ?,?,id,?,?,?,?,1 FROM users WHERE workspace=?`,
        id, workspace, name, new TextEncoder().encode(text).byteLength, now(), text, workspace),
      db.sql("INSERT INTO shared SELECT ?,id FROM groups WHERE workspace=?", id, workspace),
      passages(db, id, text)];
    });
}

// Every document query, including retrieval, intersects the user's current workspace and group grants.
function access(user) {
  return {
    clause: `d.workspace=? AND (?='admin' OR EXISTS (
      SELECT 1 FROM shared s JOIN memberships m ON m.group_id=s.group_id WHERE s.doc_id=d.id AND m.user_id=?
    ))`,
    args: [user.workspace, user.role, user.id]
  };
}

async function list(db, user) {
  const { clause, args } = access(user);
  const rows = await db.all(`SELECT d.id,d.filename,d.created_at,d.uploaded_by,d.size_bytes,u.full_name AS uploader,
    (SELECT json_group_array(s.group_id) FROM shared s WHERE s.doc_id=d.id AND
      (?='admin' OR s.group_id IN (SELECT group_id FROM memberships WHERE user_id=?))) AS groups_json,
    EXISTS(SELECT 1 FROM favorites f WHERE f.doc_id=d.id AND user_id=?) AS favorite
    FROM documents d JOIN users u ON u.id=d.uploaded_by WHERE ${clause} ORDER BY d.created_at DESC`,
  user.role, user.id, user.id, ...args);
  return rows.map(({ groups_json, ...row }) => ({
    ...row, group_ids: JSON.parse(groups_json), can_delete: user.role === "admin" || user.id === row.uploaded_by
  }));
}

async function extract(file, name, env) {
  const ext = name.split(".").pop().toLowerCase();
  if (["txt", "md", "csv"].includes(ext)) return file.text();
  requireThat(Object.hasOwn(types, ext), 422, "Unsupported file type.");
  requireThat(env.AI, 503, "This local server supports TXT, CSV and Markdown. Use the hosted app for PDF or Office files.");
  try {
    const [result] = await env.AI.toMarkdown([{ name, blob: file.slice(0, file.size, types[ext]) }]);
    return result.format === "markdown" ? result.data : "";
  } catch {
    throw new ApiError(422, "Could not extract text. Check the file or upload a text version.");
  }
}

async function upload(request, db, user, env) {
  requireThat(!user.expires, 403, "Create a workspace to upload your own files.");
  const data = await request.formData();
  const file = data.get("files");
  requireThat(file instanceof File && file.size && file.size <= 25 * 1024 * 1024, 413, "Choose a file up to 25 MB.");
  const name = field(file.name.split(/[\\/]/).pop(), "Filename", 1, 220);
  const groups = [...new Set(data.getAll("group_ids").map(Number))];
  const allowed = await db.all(`SELECT id FROM groups WHERE workspace=? AND
    (?='admin' OR id IN (SELECT group_id FROM memberships WHERE user_id=?))`, user.workspace, user.role, user.id);
  requireThat(groups.length && groups.every(id => allowed.some(g => g.id === id)), 403, "Select only your own groups.");
  const usage = await db.one("SELECT count(*) AS n,coalesce(sum(size_bytes),0) AS bytes FROM documents WHERE workspace=?", user.workspace);
  requireThat(usage.n < 60 && usage.bytes + file.size <= 100 * 1024 * 1024, 413,
    "Workspace storage is full. Remove files to stay below 60 documents and 100 MB.");
  const text = (await extract(file, name, env)).replaceAll("\0", "").trim();
  requireThat(text.length, 422, "This file has no readable text.");
  requireThat(text.length <= 240000, 413, "Split this document into files under 240,000 text characters.");
  const id = crypto.randomUUID();
  const ops = [
    db.sql("INSERT INTO documents VALUES(?,?,?,?,?,?,?,0)", id, user.workspace, user.id, name, file.size, now(), text),
    ...groups.map(group => db.sql("INSERT INTO shared VALUES(?,?)", id, group)),
    passages(db, id, text), db.log(user, "document_uploaded", name)
  ];
  await env.FILES.put(id, file.stream());
  try {
    await db.batch(ops);
  } catch (error) {
    await env.FILES.delete(id);
    throw error;
  }
  return json({ documents: [{ id, filename: name }] }, 201);
}

async function documentAction(db, env, user, id, action, method) {
  const { clause, args } = access(user);
  const doc = await db.one(`SELECT d.* FROM documents d WHERE d.id=? AND ${clause}`, id, ...args);
  requireThat(doc, 404, "Document unavailable.");
  if (action === "preview" && method === "GET") return json({ content: doc.content });
  if (action === "download" && method === "GET") {
    const body = doc.sample ? doc.content : (await env.FILES.get(id))?.body;
    requireThat(body, 404, "Original file unavailable.");
    await db.log(user, "document_downloaded", doc.filename).run();
    return new Response(body, { headers: {
      "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
    } });
  }
  if (action === "favorite" && ["PUT","DELETE"].includes(method)) {
    await db.sql(method === "PUT" ? "INSERT OR IGNORE INTO favorites VALUES(?,?)" :
      "DELETE FROM favorites WHERE user_id=? AND doc_id=?", user.id, id).run();
    return json({ favorite: method === "PUT" });
  }
  requireThat(!action && method === "DELETE", 405, "Invalid operation.");
  requireThat(user.role === "admin" || user.id === doc.uploaded_by, 403, "Only the uploader or admin can delete files.");
  await db.batch([db.sql("DELETE FROM documents WHERE id=?", id), db.log(user, "document_deleted", doc.filename)]);
  if (!doc.sample) await env.FILES.delete(id);
  return json({ deleted: true });
}
export { access, seed, list, upload, documentAction };
