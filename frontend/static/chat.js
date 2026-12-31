import { state, icon, esc, count, formatDate, searchField, request, selectChat, toast, empty, dialog } from "./shared.js";
import { renderMarkdown } from "./markdown.js";
import { downloadButton, noGroups } from "./library.js";

function sources(items = []) {
  if (!items.length) return "";
  return `<div class="sources"><h4>Sources</h4>${items.map((source, index) => {
    const doc = state.documents.find(d => d.id === source.document_id);
    const location = source.page ? `Page ${esc(source.page)}` : source.sheet ? `Sheet ${esc(source.sheet)}` : "";
    return `<details><summary>${icon("files")}<span>[${index + 1}] ${esc(source.filename)} ${location && `· ${location}`}</span>${icon("chevron")}</summary>
      <div><p>${esc(source.excerpt || "No excerpt available.")}</p>${doc ? `<button class="link" data-preview="${esc(doc.id)}">Preview</button>${downloadButton(doc)}` : ""}</div></details>`;
  }).join("")}</div>`;
}

function messageMarkup(message, i) {
  if (message.role === "user") return `<div class="question">${esc(message.content)}</div>`;
  return `<article class="answer"><div class="row"><strong>${icon("spark")} Northstar</strong>
    <button class="icon-btn" title="Copy answer" aria-label="Copy answer" data-copy="${i}">${icon("copy")}</button></div>
    <div class="markdown">${renderMarkdown(message.content)}</div>${sources(message.sources)}</article>`;
}

async function renderChat(content, question = "", initialMessages = null) {
  const id = state.conversationId;
  if (!state.documents.some(doc => doc.id === state.scope)) state.scope = "";
  const active = state.conversations.find(c => c.id === id);
  const blocked = !state.groups.length || !state.documents.length;
  content.innerHTML = `<div class="chat-layout card">
    <aside class="history"><div class="row"><h3>Conversations</h3>
      <button class="icon-btn mobile" id="close-history" aria-label="Close conversations">${icon("close")}</button></div>
      <button class="btn" id="new-chat">${icon("plus")} New chat</button>
      ${searchField("chat-search", "Search chats")}
      <div class="threads"></div>
    </aside>
    <section class="chat">
      <header class="row"><button class="icon-btn mobile" id="show-history" aria-label="Conversations">${icon("menu")}</button>
        <strong>${esc(active?.title || "New conversation")}</strong>
        ${active ? `<button class="icon-btn" id="rename-chat" aria-label="Rename conversation" title="Rename conversation">${icon("edit")}</button>
          <button class="icon-btn" id="export-chat" aria-label="Export Markdown" title="Export Markdown">${icon("download")}</button>
          <button class="icon-btn delete" id="delete-chat" aria-label="Delete conversation" title="Delete conversation">${icon("trash")}</button>` : ""}
        <button class="icon-btn mobile" id="mobile-new" aria-label="New chat">${icon("plus")}</button></header>
      <div class="messages" aria-live="polite"></div>
      <div class="composer">
        <p class="error" role="alert"></p>
        ${blocked ? `<a class="link" href="#documents">Check your knowledge base →</a>` : `
        <label class="scope">${icon("files")}<select id="scope" aria-label="Documents to search"><option value="">All accessible documents</option>
            ${state.documents.map(doc => `<option value="${esc(doc.id)}">${esc(doc.filename)}</option>`).join("")}</select></label>
          <form class="ask" id="chat-form"><textarea id="chat-input" rows="1" maxlength="4000" required
          aria-label="Ask Northstar" placeholder="Ask about your documents…" disabled></textarea>
          <button class="send" aria-label="Send message" disabled>${icon("send")}</button></form>
        <small>Check important details in the cited documents.</small>`}
      </div>
    </section></div>`;
  const panel = content.querySelector(".chat-layout");
  const list = panel.querySelector(".messages");
  const input = panel.querySelector("#chat-input");
  const send = panel.querySelector(".send");
  const error = panel.querySelector(".error");
  const search = panel.querySelector("#chat-search");
  const threads = panel.querySelector(".threads");
  const current = () => panel.isConnected && id === state.conversationId;
  const open = next => { state.scope = ""; selectChat(next); renderChat(content); };
  const showHistory = show => {
    panel.classList.toggle("show-history", show);
    if (show) search.focus();
    else panel.querySelector("#show-history").focus();
  };
  panel.querySelector("#show-history").onclick = () => showHistory(true);
  panel.querySelector("#close-history").onclick = () => showHistory(false);
  panel.onkeydown = event => { if (event.key === "Escape") showHistory(false); };
  panel.querySelectorAll("#new-chat,#mobile-new").forEach(btn => btn.onclick = () => open(null));
  function filter() {
    const term = search.value.trim().toLowerCase();
    threads.innerHTML = state.conversations.filter(c => c.title.toLowerCase().includes(term)).map(c =>
      `<button class="thread ${c.id === id ? "selected" : ""}" data-id="${esc(c.id)}" title="${esc(c.title)}">
        <span>${esc(c.title)}</span><small>${formatDate(c.updated_at)}</small></button>`).join("")
      || `<p>${term ? "No matching chats." : "Your chats will appear here."}</p>`;
  }
  search.oninput = filter;
  filter();
  threads.onclick = event => {
    const item = event.target.closest("[data-id]");
    if (item) open(item.dataset.id);
  };
  panel.querySelector("#delete-chat")?.addEventListener("click", () => {
    if (state.pending?.id === id) return toast("Wait for the answer before deleting this chat.");
    dialog("Delete conversation?", `<p>“${esc(active.title)}” and all its messages will be permanently deleted.</p>`,
      "Delete", async () => {
        await request(`/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
        state.conversations = state.conversations.filter(c => c.id !== id);
        state.drafts.delete(id);
        open(null);
        toast("Conversation deleted.");
      }, true);
  });

  let messages = initialMessages || [];
  const scope = panel.querySelector("#scope");
  if (scope) {
    scope.value = state.scope;
    scope.onchange = () => { state.scope = scope.value; if (!messages.length) draw(); };
  }
  const rename = panel.querySelector("#rename-chat");
  if (rename) rename.onclick = () => {
    if (state.pending?.id === id) return toast("Wait for the current answer before renaming.");
    dialog("Rename conversation", `<label>Title<input name="title" value="${esc(active.title)}" required maxlength="100" autofocus></label>`,
      "Save", async data => {
        const result = await request(`/conversations/${encodeURIComponent(id)}`, {
          method: "PATCH", body: JSON.stringify({ title: data.get("title") })
        });
        active.title = result.title;
        panel.querySelector("header strong").textContent = active.title;
        filter();
      });
  };
  const exportButton = panel.querySelector("#export-chat");
  if (exportButton) exportButton.onclick = async () => {
    try {
      const history = await request(`/conversations/${encodeURIComponent(id)}`);
      const output = history.map(m => {
        const refs = m.sources?.map(s => `- ${s.filename}${s.page ? ` (page ${s.page})` : ""}`).join("\n");
        return `## ${m.role === "user" ? "You" : "Northstar"}\n\n${m.content}${refs ? `\n\n### Sources\n\n${refs}` : ""}`;
      });
      const link = document.createElement("a");
      link.download = "northstar-conversation.md";
      link.href = URL.createObjectURL(new Blob([`# ${active.title}\n\n${output.join("\n\n")}`], { type: "text/markdown" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (error) { toast(error.message, true); }
  };
  function draw(waiting = false) {
    if (!current()) return;
    if (messages.length) {
      list.innerHTML = messages.map(messageMarkup).join("") +
        (waiting ? `<p class="thinking" role="status">${icon("spark")} Searching your documents…</p>` : "");
      list.scrollTop = list.scrollHeight;
    } else if (blocked) {
      list.innerHTML = state.groups.length ? empty("files", "No documents yet", "Upload a document to start a chat.") : noGroups();
    } else {
      list.innerHTML = `<div class="chat-start"><span class="tile">${icon("spark")}</span>
        <h2>What would you like to know?</h2>
        <p>${state.scope ? `Searching only ${esc(state.documents.find(d => d.id === state.scope).filename)}` : `Search ${count(state.documents.length, "document")} across ${count(state.groups.length, "group")}.`}</p>
        <div class="suggestions">${(state.scope ? ["Summarize this document", "List the key requirements"] : ["What policies are available?", "Summarize key procedures", "What deadlines should I know about?"])
          .map(prompt => `<button class="btn">${prompt}</button>`).join("")}</div></div>`;
    }
    if (input) {
      scope.disabled = input.disabled = send.disabled = waiting;
      input.value = state.drafts.get(id) || "";
      resize();
    }
  }
  function resize() {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }
  list.onclick = async event => {
    const suggestion = event.target.closest(".suggestions button");
    if (suggestion) {
      input.value = suggestion.textContent;
      input.oninput();
      input.focus();
    }
    const button = event.target.closest("[data-copy]");
    if (button) {
      try {
        await navigator.clipboard.writeText(messages[button.dataset.copy].content);
        toast("Answer copied.");
      } catch { toast("Clipboard unavailable. Select the answer to copy it.", true); }
    }
  };

  async function ask(text) {
    if (!text) return;
    if (state.pending) return toast("An answer is still in progress. Please wait before sending another question.");
    error.textContent = "";
    state.drafts.delete(id);
    messages.push({ role: "user", content: text });
    const job = { id, messages };
    state.pending = job;
    draw(true);
    try {
      const result = await request("/chat", { method: "POST", body: JSON.stringify({ question: text, conversation_id: id, document_id: state.scope || null }) });
      if (state.pending !== job) return;
      messages.push({ role: "assistant", content: result.answer, sources: result.sources });
      state.conversations = [{ id: result.conversation_id, title: active?.title || text.slice(0, 80),
        updated_at: new Date().toISOString() }, ...state.conversations.filter(c => c.id !== result.conversation_id)];
      if (state.conversationId === id) selectChat(result.conversation_id);
      state.pending = null;
      if (!id && panel.isConnected) {
        renderChat(content, "", messages);
        return;
      }
      if (current()) {
        draw();
        filter();
        input.focus();
      } else {
        window.dispatchEvent(new Event("chat-updated"));
      }
    } catch (problem) {
      if (state.pending !== job) return;
      state.pending = null;
      messages.pop();
      state.drafts.set(id, text);
      if (current()) {
        draw();
        error.textContent = problem.message;
        input.focus();
      } else {
        toast(problem.message, true);
        window.dispatchEvent(new Event("chat-updated"));
      }
    }
  }
  if (input) {
    input.oninput = () => { error.textContent = ""; state.drafts.set(id, input.value); resize(); };
    input.onkeydown = event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        input.form.requestSubmit();
      }
    };
    input.form.onsubmit = event => { event.preventDefault(); ask(input.value.trim()); };
  }
  if (state.pending?.id === id) {
    messages = state.pending.messages;
    return draw(true);
  }
  if (id && !initialMessages) {
    list.innerHTML = `<p role="status">Loading conversation…</p>`;
    try {
      messages = await request(`/conversations/${encodeURIComponent(id)}`);
    } catch (problem) {
      list.innerHTML = `<p class="error">${esc(problem.message)}</p><button class="btn">Try again</button>`;
      list.querySelector("button").onclick = () => open(id);
      return;
    }
  }
  draw();
  if (question && current() && input) ask(question);
}
export { renderChat };
