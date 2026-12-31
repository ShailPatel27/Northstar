import { cloud, state, icon, esc, count, initials, searchField, formatDate, request, toast, empty, dialog } from "./shared.js";

function renderAdmin(content) {
  content.innerHTML = `<div class="heading"><div><h1>Administration</h1>
    <p>Manage access and review workspace activity.</p></div></div>
    <nav class="tabs" aria-label="Administration">
      <button data-tab="groups">Groups</button><button data-tab="people">People (${state.users.length})</button>
      <button data-tab="activity">Activity log</button>
    </nav><section id="admin-content"></section>`;
  const target = content.querySelector("#admin-content");
  function select(tab) {
    content.querySelectorAll("[data-tab]").forEach(button => {
      button.setAttribute("aria-pressed", button.dataset.tab === tab);
      button.onclick = () => select(button.dataset.tab);
    });
    ({ groups, people, activity })[tab](target);
  }
  select("groups");
}

function groups(target) {
  target.innerHTML = `<div class="row admin-head"><h2>${count(state.groups.length, "group")}</h2>
    <button class="btn primary" id="create-group">${icon("plus")} Create group</button></div>
    <div class="group-grid">${state.groups.map(group => `<article class="card">
      <div class="row"><span class="tile">${icon("users")}</span>${count(group.member_count, "member")}</div>
      <h3>${esc(group.name)}</h3><p>${esc(group.description || "No description")}</p>
      <div class="row group-tools"><button class="link" data-manage="${group.id}">Manage members</button>
        ${cloud && !state.user.demo ? `<button class="link" data-invite="${group.id}">${icon("plus")} Invite</button>` : ""}</div>
    </article>`).join("")}</div>${state.groups.length ? "" : empty("users", "Create a group to start", "Groups control which documents employees can see.")}`;
  target.querySelectorAll("[data-invite]").forEach(button => button.onclick = async () => {
    button.disabled = true;
    try {
      const invite = await request(`/groups/${button.dataset.invite}/invite`, { method: "POST" });
      if (!button.isConnected) return;
      const link = new URL(`#join=${invite.token}`, location.href);
      const form = dialog("Invite a teammate", `<p>Send this link privately. One person can sign in or create an account to join this group. The link expires in 24 hours.</p>
        <label>Invitation link<input name="url" readonly value="${esc(link.href)}"></label>`, "Copy link", async () => {
        await navigator.clipboard.writeText(link.href);
        toast("Invitation copied.");
      });
      form.elements.url.select();
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; }
  });
  target.querySelector("#create-group").onclick = () => dialog("Create group", `
    <label>Group name<input name="name" required minlength="2" maxlength="80" autofocus placeholder="e.g. Engineering"></label>
    <label>Description (optional)<textarea name="description" maxlength="300" rows="3"></textarea></label>`,
    "Create group", async data => {
      const group = await request("/groups", { method: "POST", body: JSON.stringify(Object.fromEntries(data)) });
      state.groups.push({ ...group, member_count: 0 });
      state.groups.sort((a, b) => a.name.localeCompare(b.name));
      groups(target);
      toast("Group created.");
    });
  target.querySelectorAll("[data-manage]").forEach(button => button.onclick = () => {
    const group = state.groups.find(g => g.id === Number(button.dataset.manage));
    manage(group, target);
  });
}

function matches(user, value) {
  return [user.email, user.full_name, user.department].some(field => field?.toLowerCase().includes(value.trim().toLowerCase()));
}

function manage(group, target) {
  const has = user => user.groups.some(g => g.id === group.id);
  const form = dialog(`Manage ${group.name}`, `
    <p>Members can access documents shared with this group. Administrators already have access to all documents.</p>
    ${searchField("member-search", "Find a person")}
    <div class="choices">${state.users.map(user => `<label>
      <input type="checkbox" name="member" value="${user.id}" ${has(user) ? "checked" : ""}>
      <span>${esc(user.full_name)}${user.role === "admin" ? " · Admin" : ""}<small>${esc(user.email)}</small></span>
    </label>`).join("")}<p hidden>No matching people.</p></div>`, "Save membership", async data => {
    const selected = new Set(data.getAll("member").map(Number));
    // Apply only changes, including when retrying a partially saved selection.
    try {
      for (const user of state.users) {
        if (selected.has(user.id) === has(user)) continue;
        const path = `/groups/${group.id}/members`;
        if (selected.has(user.id)) {
          await request(path, { method: "POST", body: JSON.stringify({ user_id: user.id }) });
          user.groups.push({ id: group.id, name: group.name });
        } else {
          await request(`${path}/${user.id}`, { method: "DELETE" });
          user.groups = user.groups.filter(g => g.id !== group.id);
        }
      }
    } finally {
      group.member_count = state.users.filter(has).length;
      groups(target);
    }
    toast("Membership updated.");
  });
  form.querySelector("#member-search").oninput = event => {
    const rows = [...form.querySelectorAll(".choices label")];
    rows.forEach((row, i) => row.hidden = !matches(state.users[i], event.target.value));
    form.querySelector(".choices p").hidden = rows.some(row => !row.hidden);
  };
}

function people(target) {
  target.innerHTML = `<div class="admin-head">${searchField("people-search", "Search names, emails or departments")}</div>
    <div class="card" id="people"></div>`;
  const search = target.querySelector("input");
  function update() {
    const users = state.users.filter(user => matches(user, search.value));
    target.querySelector("#people").innerHTML = users.length ? `<table>
      <thead><tr><th>Person</th><th>Department</th><th>Role</th><th>Groups</th><th>Joined</th></tr></thead>
      <tbody>${users.map(user => `<tr><td><div class="file"><span class="avatar">${initials(user.full_name)}</span>
        <div><strong>${esc(user.full_name)}</strong><small>${esc(user.email)}</small></div></div></td>
        <td>${esc(user.department || "—")}</td><td>${esc(user.role)}</td>
        <td>${user.groups.map(g => `<span class="tag">${esc(g.name)}</span>`).join("") || "—"}</td>
        <td>${formatDate(user.created_at)}</td></tr>`).join("")}</tbody></table>` : empty("search", "No matches", "Try a different name or email.");
  }
  search.oninput = update;
  update();
}

async function activity(target) {
  target.innerHTML = `<div class="card" id="audit"><p class="empty">Loading activity…</p></div>`;
  const table = target.querySelector("#audit");
  try {
    const events = await request("/admin/audit");
    table.innerHTML = events.length ? `<table><thead><tr><th>Event</th><th>Actor</th><th>Details</th><th>Time</th></tr></thead>
      <tbody>${events.map(event => `<tr><td><strong>${esc(event.action.replaceAll("_", " "))}</strong></td>
        <td>${esc(event.actor || "System")}</td><td>${esc(event.details || event.target || "—")}</td>
        <td>${formatDate(event.created_at, true)}</td></tr>`).join("")}</tbody></table>` : empty("clock", "No activity yet", "");
  } catch (error) { table.innerHTML = `<p class="empty error">${esc(error.message)}</p>`; }
}

export { renderAdmin };
