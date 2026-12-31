import { cloud, app, state, icon, esc, initials, formatDate, selectChat, TOKEN_KEY, selectWorkspace, clearSession, request, loadWorkspace, toast, empty, dialog } from "./shared.js";
import { renderDocuments, preview, fileName, downloadButton, download } from "./library.js";
import { renderChat } from "./chat.js";
import { findInWorkspace } from "./finder.js";
import { renderAdmin } from "./admin.js";

const brand = `<span class="brand"><img src="./assets/northstar%20logo%202%20no%20bg.png" alt="">Northstar</span>`;
const nav = [
  ["dashboard", "grid", "Overview", renderDashboard],
  ["chat", "spark", "AI assistant", renderChat],
  ["documents", "book", "Knowledge base", renderDocuments],
  ["admin", "users", "Administration", renderAdmin]
];

let invitation;
function exitInvitation() {
  history.replaceState(null, "", location.pathname);
  location.reload();
}

function invitationCard(title, body) {
  document.title = "Team invitation | Northstar";
  app.innerHTML = `<main class="auth-layout">
    <section class="story">${brand}<div><h1>Company knowledge,<br>in one place.</h1></div></section>
    <section class="auth-panel"><div class="auth-card">${brand}<h2>${esc(title)}</h2>
    ${body}
    <div class="switch"><button class="link" id="invite-exit">${state.token ? "Return to workspace" : "Back to sign in"}</button></div>
    </div></section></main>`;
  app.querySelector("#invite-exit").onclick = exitInvitation;
}

function changeWorkspace(id) {
  selectWorkspace(id);
  history.replaceState(null, "", location.pathname);
  location.reload();
}

async function previewInvitation(invite) {
  const details = await request("/invitations/preview", { method: "POST", body: JSON.stringify({ invite }) });
  return { invite, ...details };
}

function showInvitation(details) {
  const { invite, group, owner, account } = details;
  if (!account) {
    invitation = details;
    state.user = null;
    return renderAuth();
  }
  if (account.id !== state.user.id) return location.reload();
  const joined = account.joinedWorkspace;
  const form = dialog(joined ? group : `Join ${group}`, `
    <p>${joined ? "You already have access to this group." : `${esc(owner)} invited you to join this group.`}</p>
    <div class="invite-identity"><small>Signed in as</small><strong>${esc(account.email)}</strong></div>
    <p>${joined ? "This invitation is still available for a teammate." : "You can switch back to your current workspace at any time."}</p>
    <button type="button" class="link" id="different-account">Use another account</button>`,
    joined ? "Open workspace" : "Accept invitation", async () => {
      if (joined) return changeWorkspace(joined);
      const { user } = await request("/invitations/accept", {
        method: "POST", body: JSON.stringify({ invite, accountId: account.id })
      });
      changeWorkspace(user.workspace);
    });
  form.querySelector('[type="submit"]').id = "accept-invite";
  const modal = form.closest("dialog");
  form.querySelector("#different-account").onclick = () => {
    invitation = details;
    state.user = null;
    modal.close();
    renderAuth();
  };
  modal.addEventListener("close", () => {
    if (state.user && location.hash === `#join=${invite}`) history.replaceState(null, "", location.pathname);
  });
}

function pasteInvitation() {
  dialog("Join group", `
    <p>Paste your Northstar invite to review it before joining.</p>
    <label>Invitation link<input name="link" required autofocus autocomplete="off" spellcheck="false"
      placeholder="Paste a link or invite code"></label>`, "Review invitation", async (data, form) => {
    const text = data.get("link").trim();
    let invite = text;
    if (!/^[0-9a-f]{64}$/.test(text)) {
      const invalid = new Error("Paste the full Northstar invitation link.");
      let url;
      try { url = new URL(text, location.href); }
      catch { throw invalid; }
      if (url.origin !== location.origin || url.pathname.replace(/\/$/, "") !== "/northstar" ||
        !/^#join=[0-9a-f]{64}$/.test(url.hash)) throw invalid;
      invite = url.hash.slice("#join=".length);
    }
    const details = await previewInvitation(invite);
    form.closest("dialog").close();
    history.replaceState(null, "", `#join=${invite}`);
    showInvitation(details);
  });
}

async function openInvitation() {
  const invite = location.hash.slice("#join=".length);
  try {
    const details = await previewInvitation(invite);
    if (details.account) {
      if (!state.token) {
        state.token = crypto.randomUUID();
        localStorage.setItem(TOKEN_KEY, state.token);
      }
      await loadWorkspace();
      render();
    }
    showInvitation(details);
  } catch (error) {
    invitationCard("Invitation unavailable", `<p role="alert">${esc(error.message)}</p>`);
  }
}

function renderAuth(signup = false) {
  const invite = invitation?.invite;
  document.title = `${signup ? "Create account" : "Sign in"} | Northstar`;
  app.innerHTML = `<main class="auth-layout">
    <section class="story">${brand}
      <div><h1>Company knowledge,<br>in one place.</h1>
        <p>Ask questions, find team documents, and follow every answer back to its source.</p></div>
    </section>
    <section class="auth-panel"><div class="auth-card">${brand}
      <h2>${invite ? `Join ${esc(invitation.group)}` : signup ? "Create your account" : "Welcome back"}</h2>
      <p>${invite ? `${esc(invitation.owner)} invited you to this group. ${signup ? "Create an account to join." : "Sign in to accept with your existing account."}` : signup ? (cloud ? "Start a private workspace and invite your team." : "Your administrator can add you to groups after signup.") : "Sign in to your Northstar workspace."}</p>
      ${invite && invitation.demo ? "<p>A temporary demo can’t join a private group. Use a permanent account to accept.</p>" : ""}
      <form id="auth-form" class="fields">
        ${signup ? `<label>Full name<input autocomplete="name" name="full_name" required minlength="2" maxlength="100" placeholder="Your full name"></label>
          <label>Department (optional)<input name="department" maxlength="100" placeholder="e.g. Engineering"></label>` : ""}
        <label>Work email<input type="email" autocomplete="email" name="email" placeholder="you@company.com" required maxlength="254"></label>
        <label>Password<span class="password">
          <input type="password" autocomplete="${signup ? "new-password" : "current-password"}" name="password"
            placeholder="${signup ? "At least 8 characters" : "Enter your password"}" minlength="${signup ? 8 : 1}" maxlength="128" required>
          <button type="button" class="link" id="show-password">Show</button></span></label>
        ${invite ? `<input name="invite" type="hidden" value="${esc(invite)}">` : signup && cloud ?
          `<label class="sample-choice"><input name="samples" type="checkbox" value="yes" checked> Include three sample documents</label>` : ""}
        ${signup && cloud ? `<small>Public prototype. Cloudflare processes uploads and questions. Use non-sensitive files only.</small>` : ""}
        <p class="error" role="alert"></p>
        <button class="btn primary" type="submit">${invite ? (signup ? "Create account and join" : "Sign in and join") : signup ? "Create account" : "Sign in"} ${icon("arrow")}</button>
      </form>
      ${!signup && cloud && !invite ? `<button class="btn try-demo" id="demo">${icon("spark")} Explore a sample workspace</button>
        <small class="demo-info">No account needed · Resets after 24 hours</small>` : ""}
      <div class="switch">${signup ? "Already have an account?" : "New to Northstar?"}
        <button class="link" id="auth-switch">${signup ? "Sign in" : "Create an account"}</button></div>
      ${invite ? `<div class="invite-copy"><p>Already signed in elsewhere? Paste this link in <strong>Overview → Join group</strong> there.</p>
        <button class="link" id="copy-invite">Copy invite link</button></div>
        <div class="switch"><button class="link" id="invite-exit">Cancel invitation</button></div>` : ""}
    </div></section></main>`;
  if (invite) {
    app.querySelector("#invite-exit").onclick = exitInvitation;
    app.querySelector("#copy-invite").onclick = async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        toast("Invitation link copied.");
      } catch { toast("Copy the invitation link from your address bar.", true); }
    };
  }
  const form = app.querySelector("form");
  const toggle = app.querySelector("#auth-switch");
  toggle.onclick = () => {
    const email = form.elements.email.value;
    renderAuth(!signup);
    app.querySelector("form").elements.email.value = email;
  };
  app.querySelector("#show-password").onclick = event => {
    const field = form.elements.password;
    field.type = field.type === "password" ? "text" : "password";
    event.currentTarget.textContent = field.type === "password" ? "Show" : "Hide";
  };
  const demo = app.querySelector("#demo");
  async function start(event) {
    event.preventDefault();
    const submit = form.querySelector("[type=submit]");
    const error = form.querySelector(".error");
    error.textContent = "";
    const trial = event.currentTarget === demo;
    submit.disabled = toggle.disabled = true;
    if (demo) demo.disabled = true;
    try {
      const result = await request(trial ? "/auth/demo" : signup ? "/auth/signup" : "/auth/login", {
        method: "POST", body: JSON.stringify(trial ? {} : Object.fromEntries(new FormData(form)))
      });
      state.token = cloud ? crypto.randomUUID() : result.access_token;
      localStorage.setItem(TOKEN_KEY, state.token);
      if (invite) return changeWorkspace(result.user.workspace);
      if (cloud) selectWorkspace(result.user.workspace);
      else selectChat(null);
      await boot();
    } catch (problem) {
      error.textContent = problem.message;
      submit.disabled = toggle.disabled = false;
      if (demo) demo.disabled = false;
    }
  }
  form.onsubmit = start;
  if (demo) demo.onclick = start;
}

function renderDashboard(content) {
  const first = esc(state.user.full_name.split(/\s+/)[0]);
  const hour = new Date().getHours();
  const docs = state.documents.slice(0, 5);
  content.innerHTML = `<div class="heading"><div>
      <h1>${state.user.demo ? "Explore Northstar" : `Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, ${first}`}</h1>
      <p>${state.user.demo ? "Sample workspace · Changes expire in 24 hours" : "Here’s what’s available in your workspace."}</p></div>
      ${state.user.demo ? `<button id="leave-demo" class="btn primary">Create my workspace ${icon("arrow")}</button>` :
        `<div class="row overview-actions">
          ${cloud ? `<button id="join-group" class="btn">${icon("plus")} Join group</button>` : ""}
          ${state.groups.length ? `<button id="quick-upload" class="btn">${icon("upload")} Upload documents</button>` : ""}
        </div>`}</div>
    <section class="banner"><h2>${icon("spark")} Ask Northstar</h2>
      ${docs.length ? `<form id="quick-ask" class="ask">
        <input required maxlength="4000" placeholder="Ask about your files…" aria-label="Ask Northstar">
        <button class="send" aria-label="Send message">${icon("send")}</button></form>
        ${state.user.demo ? `<div class="quick-prompts"><button>How much leave can I take?</button><button>Who approves expenses?</button></div>` : ""}` :
        state.groups.length ? `<p>Upload your first document to start asking questions.</p>` :
        state.user.role === "admin" ? `<p>Create a group to start sharing documents.</p><a href="#admin">Create a group →</a>` :
        `<p>Ask your administrator for group access, then refresh your workspace.</p>`}
    </section>
    <div class="stats">${[["files", "Documents", state.documents.length, "documents"],
      ["chat", "Conversations", state.conversations.length, "chat"],
      ["users", "Groups", state.groups.length, state.user.role === "admin" ? "admin" : "documents"]]
      .map(([symbol, name, n, link]) => `<a href="#${link}" class="card">
        <span class="tile">${icon(symbol)}</span><div><strong>${n}</strong><span>${name}</span></div>${icon("chevron")}</a>`).join("")}</div>
    ${state.documents.some(d => d.favorite) ? `<section class="saved-row"><h3>${icon("star")} Starred</h3>
      ${state.documents.filter(d => d.favorite).slice(0, 4).map(d => `<button class="tag" data-preview="${esc(d.id)}">${esc(d.filename)}</button>`).join("")}
      <button class="link" id="all-starred">See all</button></section>` : ""}
    <div class="panels">
      <section class="card"><header class="row"><h2>Recent documents</h2><a class="link" href="#documents">View all ${icon("arrow")}</a></header>
        ${docs.length ? docs.map(doc => `<div class="recent row">${fileName(doc)}
          <small>${formatDate(doc.created_at)}</small>${downloadButton(doc)}</div>`).join("")
          : empty("files", "No documents yet", "Files shared with your groups will appear here.")}
      </section>
      <section class="card"><header class="row"><h2>Recent chats</h2><a class="link" href="#chat">View all ${icon("arrow")}</a></header>
        ${state.conversations.slice(0, 5).map(c => `<a class="recent row" href="#chat" data-chat="${esc(c.id)}">
          ${icon("chat")}<div><strong>${esc(c.title)}</strong><small>${formatDate(c.updated_at)}</small></div>${icon("chevron")}</a>`).join("")
          || empty("chat", "No conversations yet", "Ask Northstar a question to start a chat.")}
      </section>
    </div>
    <section class="group-links"><h3>Your groups</h3>
      ${state.groups.map(g => `<a class="tag" href="#documents" data-group="${g.id}">${esc(g.name)}</a>`).join("") || "No groups assigned"}</section>`;
  content.querySelector("#join-group")?.addEventListener("click", pasteInvitation);
  content.querySelector("#leave-demo")?.addEventListener("click", async () => { await logout(); renderAuth(true); });
  content.querySelector("#all-starred")?.addEventListener("click", () => {
    Object.assign(state, { favoritesOnly: true, search: "", group: "" });
    location.hash = "documents";
  });
  content.querySelectorAll(".quick-prompts button").forEach(button => button.onclick = () => {
    const input = content.querySelector("#quick-ask input");
    input.value = button.textContent;
    input.form.requestSubmit();
  });
  content.querySelector("#quick-upload")?.addEventListener("click", () => {
    history.pushState(null, "", "#documents");
    render();
    app.querySelector("#upload-open").click();
  });
  content.querySelector("#quick-ask")?.addEventListener("submit", event => {
    event.preventDefault();
    const text = event.currentTarget.querySelector("input").value.trim();
    if (!text) return;
    if (state.pending) return toast("Wait for your current answer before starting another chat.");
    selectChat(null);
    state.scope = "";
    history.pushState(null, "", "#chat");
    render(text);
  });
}

function workspacePicker() {
  const options = state.user.workspaces;
  if (!options || options.length < 2) return "<span>Workspace</span>";
  return `<label class="workspace-picker">${icon("users")}
    <select aria-label="Switch workspace" id="workspace-picker">${options.map(item => {
      const name = item.role === "admin" ? "My workspace" : `${item.owner}’s workspace`;
      const duplicate = options.some(other => other.id !== item.id && item.role === other.role && item.owner === other.owner);
      return `<option value="${esc(item.id)}" ${item.id === state.user.workspace ? "selected" : ""}>${esc(name)}${duplicate ? ` · ${esc(item.id.slice(0, 6))}` : ""}</option>`;
    }).join("")}</select></label>`;
}

function render(question = "") {
  if (!state.user) return;
  const pages = nav.filter(([page]) => page !== "admin" || state.user.role === "admin");
  const [page, , label, show] = pages.find(([key]) => key === location.hash.slice(1)) || pages[0];
  document.querySelector("dialog")?.close();
  document.title = `${label} | Northstar`;
  app.innerHTML = `<div class="workspace" data-page="${page}">
    <aside class="sidebar">
      <a href="#dashboard">${brand}</a>
      <nav aria-label="Workspace">${pages.map(([key, glyph, name]) => `<a href="#${key}" ${key === page ? 'aria-current="page"' : ""}>
        ${icon(glyph)}<span>${name}</span></a>`).join("")}</nav>
      <div class="profile"><span class="avatar">${initials(state.user.full_name)}</span><div>
        <strong>${esc(state.user.full_name)}</strong>
        <small>${esc(state.user.role === "admin" ? "Workspace admin" : state.user.department || "Employee")}</small></div>
        <button class="icon-btn" aria-label="Sign out" title="Sign out" id="logout">${icon("logout")}</button></div>
    </aside>
    <main><header class="topbar">${workspacePicker()}${icon("chevron")}<strong>${label}</strong>
      <button class="icon-btn" id="finder-open" title="Search workspace (Ctrl+K)" aria-label="Search workspace">${icon("search")}<span>Search workspace</span><kbd>Ctrl K</kbd></button>
      <button class="icon-btn" id="refresh" title="Refresh workspace" aria-label="Refresh workspace">${icon("refresh")}</button></header>
      <div id="page-content"></div>
    </main></div>`;
  app.querySelector("#workspace-picker")?.addEventListener("change", event => changeWorkspace(event.target.value));
  app.querySelector("#logout").onclick = logout;
  app.querySelector("#finder-open").onclick = openFinder;
  app.querySelector("#refresh").onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await loadWorkspace();
      if (button.isConnected) render();
      toast("Workspace refreshed.");
    } catch (problem) { toast(problem.message, true); }
    finally { button.disabled = false; }
  };
  show(app.querySelector("#page-content"), question);
  window.scrollTo(0, 0);
}

function openFinder() {
  findInWorkspace(page => {
    if (location.hash === "#" + page) render();
    else location.hash = page;
  });
}

window.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && state.user) {
    event.preventDefault();
    openFinder();
  }
});
// Other tabs must discard the previous user's private UI when the session changes.
window.addEventListener("storage", event => {
  if ((event.key === TOKEN_KEY || event.key === null) && localStorage.getItem(TOKEN_KEY) !== state.token) {
    location.reload();
  }
});

app.addEventListener("click", event => {
  const button = event.target.closest("[data-download]");
  if (button) download(button);
  const id = event.target.closest("[data-preview]")?.dataset.preview;
  if (id) preview(state.documents.find(d => d.id === id));
  const link = event.target.closest("a");
  if (link?.dataset.chat) { state.scope = ""; selectChat(link.dataset.chat); }
  if (link?.dataset.group) {
    state.favoritesOnly = false;
    state.group = link.dataset.group;
    state.search = "";
  }
});
window.addEventListener("hashchange", () => {
  if (invitation || (cloud && location.hash.startsWith("#join="))) return location.reload();
  state.user ? render() : renderAuth();
});
window.addEventListener("ask-file", () => {
  history.pushState(null, "", "#chat");
  render();
});
window.addEventListener("signed-out", () => {
  if (cloud && location.hash.startsWith("#join=")) return location.reload();
  renderAuth();
});
window.addEventListener("chat-updated", () => {
  const chat = app.querySelector(".chat-layout");
  if (chat) {
    if (chat.querySelector(".thinking")) renderChat(app.querySelector("#page-content"));
    else chat.querySelector("#chat-search").dispatchEvent(new Event("input"));
  }
  const field = app.querySelector("#quick-ask input");
  if (field && !field.value && field !== document.activeElement) render();
});

async function logout() {
  try { await request("/auth/logout", { method: "POST" }); }
  catch {
    clearSession();
    toast("Signed out on this device. Could not confirm server sign-out.", true);
    return;
  }
  clearSession();
}

async function boot() {
  if (cloud && location.hash.startsWith("#join=")) return openInvitation();
  if (!state.token) return renderAuth();
  try { await loadWorkspace(); render(); }
  catch (error) {
    if (!state.token) return renderAuth();
    app.innerHTML = `<main class="reconnect">${brand}<h2>Couldn’t load your workspace</h2>
      <p>${esc(error.message)} Your sign-in is saved on this device.</p>
      <button class="btn primary" id="retry">Try again</button><button class="link" id="logout">Sign out</button></main>`;
    app.querySelector("#retry").onclick = boot;
    app.querySelector("#logout").onclick = logout;
  }
}
boot();
