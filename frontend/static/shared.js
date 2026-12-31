const cloud = location.pathname.startsWith("/northstar/");
const TOKEN_KEY = "northstar_access_token";
const CHAT_KEY = "northstar_conversation_id";
function initialState() {
  return { token: localStorage.getItem(TOKEN_KEY), user: null, groups: [], documents: [],
    conversations: [], users: [], conversationId: localStorage.getItem(CHAT_KEY),
    pending: null, scope: "", favoritesOnly: false, drafts: new Map(), search: "", group: "", sort: "recent" };
}
const state = initialState();
const app = document.querySelector("#app");
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const esc = (value = "") => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const initials = name => esc(name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase());
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const searchField = (id, label, value = "") => `<label class="search">${icon("search")}
  <input type="search" id="${id}" aria-label="${label}" placeholder="${label}" value="${esc(value)}"></label>`;

function formatDate(value, time = false) {
  if (!value) return "—";
  const date = new Date(/(Z|[+-]\d\d:\d\d)$/i.test(value) ? value : `${value}Z`);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(undefined, {
    month: "short", day: "numeric", year: "numeric", ...(time ? {hour: "numeric", minute: "2-digit"} : {})
  });
}

function selectChat(id) {
  state.conversationId = id;
  if (id) localStorage.setItem(CHAT_KEY, id);
  else localStorage.removeItem(CHAT_KEY);
}

// Only the workspace choice is tab-specific. The login marker changes on account switch.
function selectWorkspace(id) {
  if (!cloud) return;
  if (id) {
    sessionStorage.setItem("northstar_workspace", id);
    sessionStorage.setItem("northstar_session_marker", state.token);
  } else {
    sessionStorage.removeItem("northstar_workspace");
    sessionStorage.removeItem("northstar_session_marker");
  }
  selectChat(null);
}

function clearSession() {
  selectWorkspace(null);
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(CHAT_KEY);
  Object.assign(state, initialState());
  document.querySelector("dialog")?.close();
  document.querySelector("#toast-region").replaceChildren();
  if (!location.hash.startsWith("#join=")) history.replaceState(null, "", location.pathname);
  window.dispatchEvent(new Event("signed-out"));
}

async function request(path, options = {}) {
  const token = state.token;
  const headers = new Headers(options.headers);
  if (cloud) {
    headers.set("X-Northstar", "1");
    const workspace = sessionStorage.getItem("northstar_workspace");
    if (workspace && token && sessionStorage.getItem("northstar_session_marker") === token) {
      headers.set("X-Northstar-Workspace", workspace);
    }
  } else if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const { download, ...init } = options;
  const response = await fetch(cloud ? `./api${path}` : path, { ...init, headers });
  if (token !== state.token) throw new Error("Your session changed.");
  if (response.status === 401 && token && !path.startsWith("/auth/")) {
    clearSession();
    throw new Error("Session expired. Please sign in again.");
  }
  if (response.ok && download) return response.blob();
  const body = await response.json().catch(() => ({}));
  if (token !== state.token) throw new Error("Your session changed.");
  if (!response.ok) {
    const detail = Array.isArray(body.detail)
      ? body.detail.map(item => `${String(item.loc.at(-1)).replaceAll("_", " ")} — ${item.msg}`).join(". ")
      : body.detail;
    throw new Error(detail || `Request failed (${response.status})`);
  }
  return body;
}

async function loadWorkspace() {
  const user = await request("/me");
  const [groups, documents, conversations, users] = await Promise.all([
    request("/groups"), request("/documents"), request("/conversations"),
    user.role === "admin" ? request("/admin/users") : []
  ]);
  Object.assign(state, { user, groups, documents, conversations, users });
  if (!groups.some(g => String(g.id) === state.group)) state.group = "";
  if (state.conversationId && !conversations.some(c => c.id === state.conversationId)) selectChat(null);
}

function toast(message, error = false) {
  const item = document.createElement("div");
  item.className = error ? "toast error" : "toast";
  item.textContent = message;
  document.querySelector("#toast-region").replaceChildren(item);
  setTimeout(() => item.remove(), 4500);
}

function empty(symbol, title, description) {
  return `<div class="empty"><span class="tile">${icon(symbol)}</span>
    <h3>${esc(title)}</h3><p>${esc(description)}</p></div>`;
}

function dialog(title, fields, action, save, destructive = false) {
  const modal = document.createElement("dialog");
  modal.setAttribute("aria-labelledby", "dialog-title");
  modal.innerHTML = `<form>
    <header><h2 id="dialog-title">${esc(title)}</h2>
      <button type="button" class="icon-btn" aria-label="Close" data-close>${icon("close")}</button>
    </header>
    <div class="fields">${fields}</div><p class="error" role="alert"></p>
    <footer><button type="button" class="btn" data-close>Cancel</button>
      <button class="btn ${destructive ? "danger" : "primary"}" type="submit">${action}</button>
    </footer></form>`;
  document.body.append(modal);
  const form = modal.querySelector("form");
  const submit = form.querySelector('[type="submit"]');
  const error = form.querySelector(".error");
  modal.onclose = () => modal.remove();
  modal.oncancel = event => { if (submit.disabled) event.preventDefault(); };
  modal.onclick = event => {
    if (!submit.disabled && (event.target === modal || event.target.closest("[data-close]"))) modal.close();
  };
  form.oninput = () => { error.textContent = ""; };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const data = new FormData(form);
    error.textContent = "";
    form.inert = true;
    submit.disabled = true;
    submit.textContent = "Working…";
    try {
      await save(data, form);
      modal.close();
    } catch (problem) {
      error.textContent = problem.message;
    } finally {
      form.inert = false;
      submit.disabled = false;
      submit.textContent = action;
    }
  };
  modal.showModal();
  return form;
}

export { cloud, app, state, icon, esc, initials, count, searchField, formatDate, selectChat,
  TOKEN_KEY, selectWorkspace, clearSession, request, loadWorkspace, toast, empty, dialog };
