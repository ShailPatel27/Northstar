import test from "node:test";
import assert from "node:assert/strict";

// Exercise the local Worker only. These tests never create hosted accounts.
const origin = "http://127.0.0.1:8796";
const account = () => ({
  email: `${crypto.randomUUID()}@example.org`, full_name: "Test User", password: crypto.randomUUID()
});
function client() {
  let cookie = "";
  return async (path, method = "GET", data, expected = 200, workspace) => {
    const form = data instanceof FormData;
    const headers = { Origin: origin, "X-Northstar": "1", Cookie: cookie };
    if (workspace) headers["X-Northstar-Workspace"] = workspace;
    if (data && !form) headers["Content-Type"] = "application/json";
    const response = await fetch(`${origin}/northstar/api${path}`, {
      method, headers, body: form ? data : JSON.stringify(data)
    });
    const body = response.headers.get("Content-Type")?.includes("application/json")
      ? await response.json() : await response.text();
    assert.equal(response.status, expected, `${method} ${path} returned ${response.status} · ${body.detail || ""}`);
    if (response.headers.has("Set-Cookie")) {
      assert.match(response.headers.get("Set-Cookie"), /HttpOnly/);
      cookie = response.headers.get("Set-Cookie").split(";")[0];
    }
    return body;
  };
}
test("demo content, favorites and private chats", async () => {
  const guest = client();
  await guest("/auth/demo", "POST", {}, 201);
  assert.equal((await guest("/me")).demo, true);
  assert.equal((await guest("/me")).full_name, "Demo User");
  const [file] = await guest("/search?q=approval");
  await guest(`/documents/${file.id}/favorite`, "PUT");
  assert.equal((await guest("/documents")).filter(d => d.favorite).length, 1);
  const answer = await guest("/chat", "POST", { question: "Who approves?", document_id: file.id });
  assert.ok(answer.sources.length && answer.sources.every(s => s.document_id === file.id));
  const path = `/conversations/${answer.conversation_id}`;
  await guest(path, "PATCH", { title: "Approval rules" });
  assert.equal((await guest("/conversations"))[0].title, "Approval rules");
  await guest(path, "DELETE");
  await guest(path, "GET", undefined, 404);
});
test("account isolation, single-use invites, file access and revocation", async () => {
  const admin = client(), member = client(), other = client();
  const user = account();
  await admin("/auth/signup", "POST", user, 201);
  await admin("/auth/logout", "POST");
  await admin("/me", "GET", undefined, 401);
  await admin("/auth/login", "POST", user);
  const [group] = await admin("/groups");
  const { token } = await admin(`/groups/${group.id}/invite`, "POST", {}, 201);
  const joined = await member("/auth/signup", "POST", { ...account(), invite: token }, 201);
  assert.equal(joined.user.role, "employee");
  await other("/auth/signup", "POST", { ...account(), invite: token }, 422);
  await other("/auth/signup", "POST", account(), 201);
  const form = new FormData();
  form.set("files", new Blob(["Trial document about renewals."]), "trial.txt");
  form.set("group_ids", group.id);
  await other("/documents", "POST", form, 403);
  const { documents: [doc] } = await admin("/documents", "POST", form, 201);
  const path = `/documents/${doc.id}`;
  assert.match(await member(`${path}/download`), /renewals/);
  assert.equal((await member("/search?q=renewals")).length, 1);
  assert.equal((await other("/search?q=renewals")).length, 0);
  await other(`${path}/preview`, "GET", undefined, 404);
  await other(`${path}/download`, "GET", undefined, 404);
  await member("/admin/users", "GET", undefined, 403);
  const reply = await member("/chat", "POST", { question: "What about renewals?" });
  const conversation = `/conversations/${reply.conversation_id}`;
  await admin(conversation, "GET", undefined, 404);
  await admin(`/groups/${group.id}/members/${joined.user.id}`, "DELETE");
  assert.deepEqual((await member(conversation))[1].sources, []);
  await member(`${path}/download`, "GET", undefined, 404);
  await member("/chat", "POST", { question: "What about renewals?", document_id: doc.id }, 409);
  await admin(path, "DELETE");
});

test("existing accounts can sign in or accept in-session without transferring ownership or chat history", async () => {
  const host = client(), guest = client();
  const credentials = { ...account(), samples: "yes" };
  const home = (await guest("/auth/signup", "POST", credentials, 201)).user.workspace;
  const target = (await host("/auth/signup", "POST", { ...account(), samples: "yes" }, 201)).user.workspace;
  const [group] = await host("/groups");
  const link = async id => ({ invite: (await host(`/groups/${id}/invite`, "POST", {}, 201)).token });
  const invite = await link(group.id);
  const personal = await guest("/chat", "POST", { question: "Annual leave?" });
  await guest("/documents", "GET", undefined, 403, target);
  // The server must recognize a session with no client-side login hint.
  const preview = { ...invite };
  assert.equal((await host("/invitations/preview", "POST", preview)).account.joinedWorkspace, target);
  assert.equal((await guest("/invitations/preview", "POST", preview)).account.joinedWorkspace, null);
  assert.equal((await client()("/invitations/preview", "POST", preview)).account, undefined);
  const staleHint = { ...invite, signedIn: false };
  assert.equal((await guest("/invitations/preview", "POST", staleHint)).account.email, credentials.email);
  await client()("/invitations/accept", "POST", invite, 401);
  await host("/invitations/accept", "POST", invite);
  assert.equal((await host("/me")).role, "admin");
  assert.equal((await guest("/invitations/preview", "POST", invite)).group, group.name);
  const existing = await guest("/auth/login", "POST", { ...credentials, invite: invite.invite });
  assert.equal(existing.user.workspace, target);
  assert.equal(existing.user.role, "employee");
  await host("/invitations/accept", "POST", invite, 422);
  const team = (path, method = "GET", body, status = 200) => guest(path, method, body, status, target);
  assert.equal((await team("/me")).workspaces.length, 2);
  assert.equal((await team("/me")).role, "employee");
  await team("/admin/users", "GET", undefined, 403);
  assert.deepEqual(await team("/conversations"), []);
  await team(`/conversations/${personal.conversation_id}`, "GET", undefined, 404);
  await team("/chat", "POST", { question: "Follow-up", conversation_id: personal.conversation_id }, 404);
  const teamChat = await team("/chat", "POST", { question: "What expenses?" });
  assert.equal((await team("/conversations"))[0].id, teamChat.conversation_id);
  await guest(`/conversations/${teamChat.conversation_id}`, "GET", undefined, 404);
  assert.equal((await guest("/conversations"))[0].id, personal.conversation_id);
  assert.equal((await guest("/me")).workspace, home);
  assert.equal((await guest("/me")).role, "admin");
  const people = await host("/admin/users");
  const employee = people.find(person => person.id === existing.user.id);
  assert.equal(employee.role, "employee");
  assert.deepEqual(employee.groups.map(g => g.id), [group.id]);
  const group2 = await host("/groups", "POST", { name: "Second group" }, 201);
  const secondInvite = await link(group2.id);
  await guest("/invitations/accept", "POST", { ...secondInvite, accountId: -1 }, 409);
  const result = await guest("/invitations/accept", "POST", { ...secondInvite, accountId: employee.id });
  assert.equal(result.user.workspace, target);
  assert.equal((await team("/groups")).length, 2);
  assert.equal((await guest("/groups")).length, 1);
  await host(`/groups/${group.id}/members/${employee.id}`, "DELETE");
  assert.deepEqual(await team("/documents"), []);
  assert.equal((await guest("/documents")).length, 3);
  await host(`/groups/${group.id}/members`, "POST", { user_id: employee.id }, 201);
  assert.equal((await team("/documents")).length, 3);
});
