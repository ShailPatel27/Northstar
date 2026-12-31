import { icon, esc, state, selectChat, searchField } from "./shared.js";
import { preview } from "./library.js";

function findInWorkspace(navigate) {
  if (!state.user || document.querySelector("dialog[open]")) return;
  const modal = document.createElement("dialog");
  modal.className = "finder";
  modal.setAttribute("aria-label", "Search workspace");
  modal.innerHTML = `<header>${searchField("finder-query", "Find a document, chat or group")}
    <button class="icon-btn" aria-label="Close">${icon("close")}</button></header>
    <section id="finder-results"></section><small>↑ ↓ to navigate · Enter to open · Esc to close</small>`;
  const input = modal.querySelector("input");
  const results = modal.querySelector("section");
  const openGroup = group => {
    Object.assign(state, { search: "", favoritesOnly: false, group: String(group.id) });
    navigate("documents");
  };
  const entries = [
    ...state.documents.map(doc => ({ label: doc.filename, kind: "Document", icon: doc.favorite ? "star" : "files",
      open: () => preview(doc) })),
    ...state.conversations.map(chat => ({ label: chat.title, kind: "Chat", icon: "chat",
      open: () => { state.scope = ""; selectChat(chat.id); navigate("chat"); } })),
    ...state.groups.map(group => ({ label: group.name, kind: "Group", icon: "users", open: () => openGroup(group) }))
  ];
  let matches = [];
  let selected = 0;
  function update() {
    const query = input.value.trim().toLowerCase();
    matches = entries.filter(item => item.label.toLowerCase().includes(query));
    selected = 0;
    results.innerHTML = matches.map((item, i) => `<button data-index="${i}" class="${i ? "" : "selected"}">
      ${icon(item.icon)}<span>${esc(item.label)}</span><small>${item.kind}</small></button>`).join("") ||
      "<p>No results. Try a different name.</p>";
    results.scrollTop = 0;
  }
  function choose(index) {
    modal.close();
    modal.remove();
    matches[index]?.open();
  }
  modal.onclose = () => modal.remove();
  modal.onclick = event => {
    if (event.target === modal || event.target.closest(".icon-btn")) modal.close();
    const button = event.target.closest("[data-index]");
    if (button) choose(Number(button.dataset.index));
  };
  input.oninput = update;
  input.onkeydown = event => {
    if (!matches.length || event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      choose(selected);
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    results.children[selected].classList.remove("selected");
    selected = (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
    results.children[selected].classList.add("selected");
    results.children[selected].scrollIntoView({ block: "nearest" });
  };
  document.body.append(modal);
  update();
  modal.showModal();
  input.focus();
}
export { findInWorkspace };
