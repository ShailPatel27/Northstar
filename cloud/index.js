import { ApiError, now, json, database, requireThat } from "./common.js";
import { auth, authenticate, profile, me, previewInvitation, acceptInvite } from "./auth.js";
import { team } from "./team.js";
import { ask, conversations } from "./chat.js";
import { list, upload, documentAction, access } from "./library.js";

const root = "/northstar";
async function api(request, env, url, path) {
  const method = request.method;
  const db = database(env.DB);
  if (path === "/health" && method === "GET") {
    await db.one("SELECT 1 FROM workspaces LIMIT 1");
    return json({ status: "ok" });
  }
  const signingIn = /^\/auth\/(signup|login|demo|logout)$/.test(path);
  const uploading = path === "/documents" && method === "POST";
  let data = {};
  if (method !== "GET") {
    requireThat(request.headers.get("Origin") === url.origin && request.headers.get("X-Northstar") === "1",
      403, "Use Northstar in your browser.");
    const limiter = signingIn ? env.AUTH_LIMIT : env.WRITE_LIMIT;
    const limit = await limiter.limit({ key: request.headers.get("CF-Connecting-IP") || "local" });
    requireThat(limit.success, 429, "Too many requests. Try again in one minute.");
    requireThat(Number(request.headers.get("Content-Length")) <= (uploading ? 26 * 1024 * 1024 : 32768), 413, "Request too large.");
    if (request.headers.get("Content-Type")?.includes("application/json")) {
      data = await request.json().catch(() => null);
      requireThat(data && typeof data === "object", 400, "Invalid JSON.");
    }
  }
  if (signingIn && method === "POST") return auth(request, path.split("/")[2], data, db);
  if (path === "/invitations/preview" && method === "POST") {
    return previewInvitation(db, request, data);
  }
  const user = await authenticate(request, db);
  if (path === "/invitations/accept" && method === "POST") {
    requireThat(data.accountId === undefined || data.accountId === user.id, 409,
      "Your account changed. Reopen the invitation to confirm which account to use.");
    return json({ user: profile(await acceptInvite(db, user, data.invite)) });
  }
  if (path === "/me" && method === "GET") return me(db, user);
  if (path.startsWith("/admin/") || path.startsWith("/groups")) return team(db, user, path, method, data);
  if (uploading) return upload(request, db, user, env);
  if (path === "/documents" && method === "GET") return json(await list(db, user));
  if (path === "/search" && method === "GET") {
    const query = (url.searchParams.get("q") || "").trim().slice(0, 100);
    requireThat(query.length >= 2, 422, "Enter at least two characters.");
    const { clause, args } = access(user);
    const results = await db.all(`SELECT d.id,substr(d.content,max(1,instr(lower(d.content),lower(?))-55),180) AS snippet
      FROM documents d WHERE ${clause} AND instr(lower(d.content),lower(?))>0 LIMIT 60`, query, ...args, query);
    return json(results);
  }
  const doc = path.match(/^\/documents\/([\da-f-]+)(?:\/(preview|favorite|download))?$/);
  if (doc) return documentAction(db, env, user, doc[1], doc[2], method);
  if (path === "/chat" && method === "POST") return ask(db, user, env, data);
  const chat = path.match(/^\/conversations(?:\/([\da-f-]+))?$/);
  if (chat) return conversations(db, user, chat[1] || "", method, data);
  return json({ detail: "Unknown request." }, 404);
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === root) {
      url.pathname += "/";
      return Response.redirect(url.href, 308);
    }
    if (!url.pathname.startsWith(root + "/")) return new Response("Not found", { status: 404 });
    const path = url.pathname.slice(root.length);
    if (path.startsWith("/api/")) {
      try {
        return await api(request, env, url, path.slice(4));
      } catch (error) {
        if (error instanceof ApiError) return json({ detail: error.message }, error.status);
        console.error("Northstar request failed", request.method, path.split("/")[2], error.name);
        return json({ detail: "Northstar could not complete the request. Please retry." }, 500);
      }
    }
    if (!/^\/(?:static\/[\w.-]+\.(?:js|css)|assets\/[^/]+\.(?:svg|png))?$/.test(path)) {
      return new Response("Not found", { status: 404 });
    }
    url.pathname = path;
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const headers = new Headers(asset.headers);
    headers.set("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(asset.body, { status: asset.status, headers });
  },
  async scheduled(event, env) {
    const db = database(env.DB);
    await db.batch([
      db.sql("DELETE FROM workspaces WHERE expires<=?", Date.now()),
      db.sql("DELETE FROM sessions WHERE expires<=?", Date.now()),
      db.sql("DELETE FROM invites WHERE expires<=?", Date.now()),
      db.sql("DELETE FROM usage WHERE day<?", now().slice(0, 10))
    ]);
  }
};
export default worker;
