import { esc } from "./shared.js";

function inlineMarkdown(text) {
  return text.replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<strong>$1</strong>")
    .replace(/\*(?!\s)(.+?)(?<!\s)\*/g, "<em>$1</em>")
    .replace(/_(?!\s)(.+?)(?<!\s)_/g, "<em>$1</em>");
}
export function renderMarkdown(value = "") {
  const lines = esc(value).replace(/\r\n?/g, "\n").split("\n");
  const output = []; let paragraph = []; let listType = null; let code = []; let inCode = false;
  const flushParagraph = () => { if (paragraph.length) { output.push(`<p>${paragraph.map(inlineMarkdown).join("<br>")}</p>`); paragraph = []; } };
  const closeList = () => { if (listType) { output.push(`</${listType}>`); listType = null; } };
  for (const line of lines) {
    if (/^\s*```/.test(line)) { flushParagraph(); closeList(); if (inCode) { output.push(`<pre><code>${code.join("\n")}</code></pre>`); code = []; } inCode = !inCode; continue; }
    if (inCode) { code.push(line); continue; }
    if (!line.trim()) { flushParagraph(); closeList(); continue; }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    const quote = line.match(/^\s*&gt;\s?(.+)$/);
    if (heading) { flushParagraph(); closeList(); const level = heading[1].length; output.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`); }
    else if (unordered || ordered) { flushParagraph(); const nextType = unordered ? "ul" : "ol"; if (listType !== nextType) { closeList(); listType = nextType; output.push(`<${listType}>`); } output.push(`<li>${inlineMarkdown((unordered || ordered)[1])}</li>`); }
    else if (quote) { flushParagraph(); closeList(); output.push(`<blockquote>${inlineMarkdown(quote[1])}</blockquote>`); }
    else { closeList(); paragraph.push(line); }
  }
  flushParagraph(); closeList();
  if (inCode) output.push(`<pre><code>${code.join("\n")}</code></pre>`);
  return output.join("");
}
