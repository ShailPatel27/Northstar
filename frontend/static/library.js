import { selectChat, state, icon, esc, count, searchField, formatDate, request, toast, empty, dialog } from "./shared.js";

function formatBytes(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1048576) return `${Math.ceil(size / 1024)} KB`;
  return `${(size / 1048576).toFixed(1)} MB`;
}

function groupsFor(doc) {
  return state.groups.filter(group => doc.group_ids.includes(group.id));
}

function fileName(doc) {
  const ext = doc.filename.split(".").pop().toUpperCase();
  const color = ({ PDF: "red", XLSX: "green", XLSM: "green", CSV: "green", DOCX: "blue" })[ext] || "gray";
  return `<div class="file"><span class="file-type ${color}">${esc(ext.slice(0, 4))}</span>
    <div><button class="file-open" data-preview="${esc(doc.id)}" title="Preview document">${esc(doc.filename)}</button><small>${formatBytes(doc.size_bytes)}</small></div></div>`;
}

function downloadButton(doc) {
  const label = `Download ${esc(doc.filename)}`;
  return `<button class="icon-btn" data-download="${esc(doc.id)}" title="${label}" aria-label="${label}">${icon("download")}</button>`;
}

async function download(button) {
  const doc = state.documents.find(d => d.id === button.dataset.download);
  if (!doc) return toast("This file is no longer available. Refresh the workspace.", true);
  button.disabled = true;
  try {
    const blob = await request(`/documents/${encodeURIComponent(doc.id)}/download`, { download: true });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = doc.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch (error) { toast(error.message, true); }
  finally { button.disabled = false; }
}

function preview(doc) {
  if (!doc) return;
  const form = dialog(doc.filename, `<div class="file-info">${icon("files")} ${formatBytes(doc.size_bytes)} · ${esc(doc.uploader)} · ${formatDate(doc.created_at)}</div>
    <p class="preview-body" role="status">Loading extracted text…</p>`, "Ask about this file", () => {
    selectChat(null);
    state.scope = doc.id;
    window.dispatchEvent(new Event("ask-file"));
  });
  form.closest("dialog").classList.add("preview");
  const footer = form.querySelector("footer");
  footer.querySelector("[data-close]").remove();
  footer.insertAdjacentHTML("afterbegin", downloadButton(doc));
  const button = footer.querySelector("[data-download]");
  button.onclick = () => download(button);
  const body = form.querySelector(".preview-body");
  request(`/documents/${encodeURIComponent(doc.id)}/preview`).then(result => {
    body.textContent = result.content;
  }).catch(error => { body.textContent = error.message; });
}

function starButton(doc) {
  const label = doc.favorite ? "Remove star" : "Star document";
  return `<button class="icon-btn star" data-star="${esc(doc.id)}" aria-label="${label} · ${esc(doc.filename)}"
    aria-pressed="${!!doc.favorite}" title="${label}">${icon("star")}</button>`;
}

function renderDocuments(content) {
  content.innerHTML = `<div class="heading"><div><h1>Knowledge base</h1>
    <p>Find and share documents across your groups.</p></div>
    ${state.groups.length && !state.user.demo ? `<button class="btn primary" id="upload-open">${icon("upload")} Upload documents</button>` : ""}
    </div>
    <div class="toolbar">
      ${searchField("document-search", "Search names or contents", state.search)}
      <button class="btn saved-toggle" aria-pressed="${state.favoritesOnly}" title="Show starred documents" aria-label="Show starred documents">${icon("star")}</button>
      <select id="group" aria-label="Filter by group"><option value="">All groups</option>
        ${state.groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select>
      <select id="sort" aria-label="Sort documents"><option value="recent">Newest first</option>
        <option value="old">Oldest first</option><option value="name">Name A–Z</option>
        <option value="size">Largest first</option></select>
    </div>
    <div class="row results"><span id="result-count" role="status"></span>
      <button class="link" id="reset">Clear filters</button></div>
    <div id="document-list" class="card"></div>`;
  const search = content.querySelector("#document-search");
  const group = content.querySelector("#group");
  const sort = content.querySelector("#sort");
  group.value = state.group;
  sort.value = state.sort;
  const list = content.querySelector("#document-list");
  const starred = content.querySelector(".saved-toggle");
  let matches = new Map();
  let sequence = 0;
  let timer;
  function searchContent() {
    const query = search.value.trim();
    const version = ++sequence;
    clearTimeout(timer);
    matches = new Map();
    update();
    if (query.length < 2) return;
    content.querySelector("#result-count").textContent = "Searching document text…";
    timer = setTimeout(async () => {
      try {
        const results = await request(`/search?q=${encodeURIComponent(query.slice(0, 100))}`);
        if (version !== sequence || !list.isConnected) return;
        matches = new Map(results.map(row => [row.id, row.snippet]));
        update();
      } catch (error) {
        if (version === sequence && list.isConnected) {
          update();
          toast("Text search unavailable. Showing name matches.", true);
        }
      }
    }, 250);
  }
  starred.onclick = () => {
    state.favoritesOnly = !state.favoritesOnly;
    starred.setAttribute("aria-pressed", state.favoritesOnly);
    update();
  };
  function update() {
    Object.assign(state, { search: search.value, group: group.value, sort: sort.value });
    const term = search.value.toLowerCase().trim();
    const docs = state.documents.filter(doc =>
      (!state.favoritesOnly || doc.favorite) && (!group.value || doc.group_ids.includes(Number(group.value))) &&
      (matches.has(doc.id) || [doc.filename, doc.uploader, ...groupsFor(doc).map(g => g.name)]
        .some(value => value?.toLowerCase().includes(term))));
    if (sort.value === "old") docs.reverse();
    if (sort.value === "name") docs.sort((a, b) => a.filename.localeCompare(b.filename));
    if (sort.value === "size") docs.sort((a, b) => b.size_bytes - a.size_bytes);
    content.querySelector("#result-count").textContent = count(docs.length, "document");
    content.querySelector("#reset").hidden = !term && !group.value && !state.favoritesOnly;
    if (!docs.length) {
      list.innerHTML = state.documents.length
        ? empty("search", "No matching documents", "Try another search or clear the filters.")
        : !state.groups.length ? noGroups() : empty("files", "No documents yet", "Upload a file to start asking questions.");
      return;
    }
    list.innerHTML = `<table><thead><tr><th>Document</th><th>Shared with</th><th>Added by</th><th>Added</th>
      <th aria-label="Actions"></th></tr></thead><tbody>${docs.map(doc => `<tr>
      <td>${fileName(doc)}${matches.has(doc.id) ? `<small class="snippet">${esc(matches.get(doc.id))}</small>` : ""}</td><td>${groupsFor(doc).map(g => `<span class="tag">${esc(g.name)}</span>`).join("")}</td>
      <td>${esc(doc.uploader || "Unknown")}</td><td>${formatDate(doc.created_at)}</td>
      <td class="actions"><div>${starButton(doc)}${downloadButton(doc)}${doc.can_delete
        ? `<button class="icon-btn delete" data-delete="${esc(doc.id)}" aria-label="Delete ${esc(doc.filename)}" title="Delete document">${icon("trash")}</button>` : ""}
      </div></td></tr>`).join("")}</tbody></table>`;
  }
  search.oninput = searchContent;
  group.onchange = sort.onchange = update;
  content.querySelector("#reset").onclick = () => { search.value = group.value = ""; state.favoritesOnly = false; starred.setAttribute("aria-pressed", false); searchContent(); search.focus(); };
  list.onclick = async event => {
    const star = event.target.closest("[data-star]");
    if (star) {
      const doc = state.documents.find(item => item.id === star.dataset.star);
      star.disabled = true;
      try {
        const result = await request(`/documents/${encodeURIComponent(doc.id)}/favorite`, { method: doc.favorite ? "DELETE" : "PUT" });
        doc.favorite = result.favorite;
        update();
        list.querySelector(`[data-star="${doc.id}"]`)?.focus();
      } catch (error) { toast(error.message, true); }
      finally { star.disabled = false; }
      return;
    }
    const button = event.target.closest("[data-delete]");
    if (!button) return;
    const doc = state.documents.find(d => d.id === button.dataset.delete);
    dialog("Delete document?", `<p>“${esc(doc.filename)}” will be removed from search for everyone. This cannot be undone.</p>`,
      "Delete", async () => {
        await request(`/documents/${encodeURIComponent(doc.id)}`, { method: "DELETE" });
        state.documents = state.documents.filter(item => item.id !== doc.id);
        update();
        toast("Document deleted.");
      }, true);
  };
  content.querySelector("#upload-open")?.addEventListener("click", () => upload(searchContent));
  searchContent();
}

function noGroups() {
  return state.user.role === "admin"
    ? `${empty("users", "Create your first group", "Choose who can access each document before uploading.")}<a class="center-link link" href="#admin">Go to administration →</a>`
    : empty("users", "Waiting for group access", "Ask your administrator to add you to a group, then refresh your workspace.");
}

function upload(update) {
  const form = dialog("Upload documents", `
    <label class="drop">${icon("upload")}<strong>Choose files or drop them here</strong>
      <small>PDF, DOCX, XLSX, XLSM, CSV, TXT or MD · 25 MB each</small>
      <input type="file" id="upload-files" multiple accept=".pdf,.docx,.xlsx,.xlsm,.csv,.txt,.md" aria-label="Choose files">
    </label><div id="selected"></div>
    <fieldset><legend>Share with groups</legend><div class="choices">
      ${state.groups.map(g => `<label><input type="checkbox" name="group_ids" value="${g.id}" ${state.groups.length === 1 ? "checked" : ""}>
        <span>${esc(g.name)}<small>${esc(g.description)}</small></span></label>`).join("")}
    </div></fieldset>`, "Upload and index", async (data, target) => {
    if (!queue.length) throw new Error("Choose at least one file.");
    const ids = data.getAll("group_ids");
    if (!ids.length) throw new Error("Select at least one group.");
    for (const file of queue) {
      if (!/\.(pdf|docx|xlsx|xlsm|csv|txt|md)$/i.test(file.name)) throw new Error(`Unsupported file type — ${file.name}`);
      if (!file.size || file.size > 25 * 1024 * 1024) throw new Error(`${file.name} must be nonempty and at most 25 MB.`);
    }
    const total = queue.length;
    // Keep only unfinished files in the queue if indexing fails partway through.
    while (queue.length) {
      target.querySelector("[type=submit]").textContent = `Indexing ${total - queue.length + 1} of ${total}…`;
      const body = new FormData();
      body.append("files", queue[0]);
      ids.forEach(id => body.append("group_ids", id));
      try {
        await request("/documents", { method: "POST", body });
      } catch (error) {
        throw new Error(`${total - queue.length} of ${total} uploaded. ${error.message}`);
      }
      queue.shift();
      showQueue();
      try {
        state.documents = await request("/documents");
        update();
      } catch (error) {
        throw new Error(`File uploaded. Refresh to update the list. ${error.message}`);
      }
    }
    toast(`${count(total, "document")} added.`);
  });
  let queue = [];
  const picker = form.querySelector("#upload-files");
  const selected = form.querySelector("#selected");
  function showQueue() {
    selected.innerHTML = queue.map((f, i) => `<div class="row"><span>${esc(f.name)} · ${formatBytes(f.size)}</span>
      <button type="button" class="icon-btn" data-remove="${i}" aria-label="Remove ${esc(f.name)}">${icon("close")}</button></div>`).join("");
  }
  selected.onclick = event => {
    const button = event.target.closest("[data-remove]");
    if (button) { queue.splice(Number(button.dataset.remove), 1); showQueue(); }
  };
  picker.onchange = () => {
    for (const file of picker.files) {
      if (!queue.some(f => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) queue.push(file);
    }
    picker.value = "";
    showQueue();
  };
}
export { preview, renderDocuments, noGroups, fileName, downloadButton, download };
