// ContextMonkey — Content Script v1.1
// Patches: CSS bleed, LaTeX dedup, speaker-prefix strip, <style>/<script> removal
// Runs at document_end on all supported AI platform pages

"use strict";

// ── Selector Dictionary ───────────────────────────────────────────────────────

const SELECTORS = {
  chatgpt: {
    turns: [
      "[data-testid^='conversation-turn']",
      "article[data-testid*='message']",
      "[class*='ConversationItem']",
      ".group\\/conversation-turn",
      "[class*='group'][class*='w-full']",
      "div[class*='message']"
    ],
    userTurn: [
      "[data-message-author-role='user']",
      "[class*='user-message']",
      "[data-testid*='user-message']",
      ".whitespace-pre-wrap"
    ],
    assistantTurn: [
      "[data-message-author-role='assistant']",
      "[class*='assistant-message']",
      "[data-testid*='assistant-message']",
      "[class*='markdown']"
    ],
    input: [
      "#prompt-textarea",
      "textarea[data-id='root']",
      "[contenteditable='true'][class*='ProseMirror']",
      "[contenteditable='true'][id*='prompt']",
      "textarea[placeholder*='Message']",
      "textarea[tabindex='0']",
      "[data-testid='composer-input']",
      "[contenteditable='true']"
    ]
  },

  gemini: {
    turns: [
      "message-content",
      "[class*='conversation-container'] [class*='message']",
      ".conversation-container .user-query",
      "model-response",
      "[class*='response-container']",
      ".message-container",
      "div[class*='query'] , div[class*='response']"
    ],
    userTurn: [
      ".user-query-text",
      "[class*='user-message']",
      "[class*='query-text']",
      ".query"
    ],
    assistantTurn: [
      "model-response",
      "[class*='model-response']",
      "[class*='response-text']",
      ".response-container"
    ],
    input: [
      "[class*='ql-editor']",
      "[contenteditable='true'][class*='input']",
      "rich-textarea [contenteditable='true']",
      "div[contenteditable='true']",
      "textarea[placeholder*='message']",
      "textarea[placeholder*='Gemini']",
      ".input-area [contenteditable]",
      "[contenteditable='true']"
    ]
  },

  claude: {
    turns: [
      "[data-testid='human-turn']",
      "[data-testid='assistant-turn']",
      "[class*='human-turn']",
      "[class*='assistant-turn']",
      ".font-claude-message",
      "[class*='ConversationTurn']",
      "[class*='message-content']",
      "[class*='prose']"
    ],
    userTurn: [
      "[data-testid='human-turn']",
      "[class*='human']",
      ".human-turn"
    ],
    assistantTurn: [
      "[data-testid='assistant-turn']",
      "[class*='assistant']",
      ".assistant-turn"
    ],
    input: [
      "[contenteditable='true'][class*='ProseMirror']",
      "div.ProseMirror[contenteditable='true']",
      "[data-testid='composer-input'] [contenteditable]",
      "[class*='composer'] [contenteditable='true']",
      "[placeholder*='Reply']",
      "[placeholder*='message']",
      "div[contenteditable='true']",
      "[contenteditable='true']"
    ]
  },

  deepseek: {
    turns: [
      "[class*='dad65929']",
      "[class*='_messageItem']",
      "[class*='message-item']",
      "[class*='chat-message']",
      "[class*='MessageContent']",
      "[class*='message_content']",
      "[class*='bubble']",
      "div[class*='message']"
    ],
    userTurn: [
      "[class*='user']",
      "[class*='human']",
      "[class*='_question']"
    ],
    assistantTurn: [
      "[class*='assistant']",
      "[class*='_answer']",
      "[class*='ds-markdown']",
      "[class*='markdown']"
    ],
    input: [
      "textarea#chat-input",
      "textarea[placeholder*='Send']",
      "textarea[placeholder*='message']",
      "[contenteditable='true'][class*='editor']",
      "div[contenteditable='true']",
      "textarea",
      "[contenteditable='true']"
    ]
  }
};

// ── Noise Element Selectors ───────────────────────────────────────────────────
// FIX 1: Added style, script, and ChatGPT-specific widget/chart selectors

const STRIP_SELECTORS = [
  // Standard UI noise
  "button", "svg", "[aria-label]",
  "[class*='action']", "[class*='toolbar']", "[class*='feedback']",
  "[class*='copy']", "[class*='edit']", "[class*='delete']",
  "[class*='regenerate']", "[class*='like']", "[class*='dislike']",
  "[class*='share']", "[class*='tooltip']", "time",
  "[class*='timestamp']", "[class*='meta']",

  // FIX 1a: Strip embedded <style> and <script> blocks (chart widget CSS leakage)
  "style", "script",

  // FIX 1b: ChatGPT interactive chart / widget containers
  "[class*='graphable']", "[class*='chartjs']", "[class*='graph-']",
  "[class*='chart-']", "[class*='interactive']", "[class*='canvas-']",
  "canvas", "figure[class*='chart']",

  // FIX 1c: ChatGPT math renderer duplicates (rendered MathJax/KaTeX wrappers)
  // Keep .mjx-math text but remove the raw LaTeX source annotations
  "mjx-assistive-mml",        // hidden raw LaTeX screen-reader copy
  ".MathJax_Preview",         // MathJax pre-render placeholder
  "[class*='katex-html']",    // KaTeX rendered layer (keep source text instead)
  "annotation",               // MathML annotation nodes carrying raw LaTeX
  "[encoding='application/x-tex']",

  // FIX 1d: Speaker label UI elements ("You said:" / "ChatGPT said:")
  "[class*='agent-turn'] [class*='visually-hidden']",
  "[class*='sr-only']",
  ".sr-only"
];

// ── Speaker Prefix Patterns ───────────────────────────────────────────────────
// FIX 2: Strip "You said:" / "ChatGPT said:" prefixes left by innerText capture

const SPEAKER_PREFIX_RE = /^(you said\s*:\s*|chatgpt said\s*:\s*|assistant\s*:\s*|user\s*:\s*|human\s*:\s*|model\s*:\s*)/i;

// ── LaTeX Deduplication Pattern ───────────────────────────────────────────────
// FIX 3: Remove raw LaTeX strings that appear beside rendered math.
// These look like: A=P\left(1+\frac{r}{n}\right)^{nt} or $r$, \mathrm{PV} etc.
// Strategy: if a line is >60% backslash/brace/dollar LaTeX syntax chars, drop it.

function isRawLatexLine(line) {
  if (line.length < 4) return false;
  const latexChars = (line.match(/[\\{}$^_\[\]]/g) || []).length;
  const ratio = latexChars / line.length;
  // Also catch lines that are clearly doubled rendered+raw pairs like "A=P(...)A=P\left..."
  return ratio > 0.12 || /\\(?:left|right|frac|mathrm|text|begin|end|sqrt|sum|int)\b/.test(line);
}

function stripLatexDuplicates(text) {
  const lines = text.split("\n");
  const cleaned = lines.filter(line => !isRawLatexLine(line.trim()));
  return cleaned.join("\n");
}

// ── Platform Resolver ─────────────────────────────────────────────────────────

function resolvePlatform() {
  const h = location.hostname;
  if (/chatgpt\.com|chat\.openai\.com/.test(h)) return "chatgpt";
  if (/gemini\.google\.com/.test(h))             return "gemini";
  if (/claude\.ai/.test(h))                      return "claude";
  if (/deepseek\.com/.test(h))                   return "deepseek";
  return null;
}

// ── DOM Utilities ─────────────────────────────────────────────────────────────

function queryFallback(root, selectors) {
  for (const sel of selectors) {
    try {
      const nodes = root.querySelectorAll(sel);
      if (nodes && nodes.length > 0) return Array.from(nodes);
    } catch (_) {}
  }
  return [];
}

function queryOneFallback(root, selectors) {
  for (const sel of selectors) {
    try {
      const node = root.querySelector(sel);
      if (node) return node;
    } catch (_) {}
  }
  return null;
}

/**
 * Deep-clone a node, aggressively strip all noise, return clean text.
 * Now handles: <style> bleed, LaTeX dups, speaker prefixes.
 */
function extractCleanText(node) {
  const clone = node.cloneNode(true);

  // Pass 1: Remove all tagged noise elements (includes <style>, <script>, chart widgets)
  STRIP_SELECTORS.forEach(sel => {
    try { clone.querySelectorAll(sel).forEach(el => el.remove()); } catch (_) {}
  });

  // Pass 2: Remove any remaining <style> / <script> by tag name (belt-and-suspenders)
  ["style", "script", "noscript"].forEach(tag => {
    clone.querySelectorAll(tag).forEach(el => el.remove());
  });

  // Pass 3: Strip inline style attributes that might render as text in some browsers
  clone.querySelectorAll("[style]").forEach(el => el.removeAttribute("style"));

  // Get raw text — use innerText (respects display:none for hidden elements)
  let text = (clone.innerText ?? clone.textContent ?? "").trim();

  // Pass 4: Remove ChatGPT speaker prefixes ("You said:" / "ChatGPT said:")
  text = text.replace(SPEAKER_PREFIX_RE, "").trim();

  // Pass 5: Strip raw LaTeX duplicate lines
  text = stripLatexDuplicates(text);

  // Pass 6: Collapse excessive blank lines
  text = text.replace(/\n{3,}/g, "\n\n").trim();

  return text;
}

/**
 * Determine if a conversation turn node represents a user message.
 */
function classifyTurn(node, platform) {
  const cfg  = SELECTORS[platform];
  const cls  = (node.getAttribute("class") || "").toLowerCase();
  const role = node.getAttribute("data-message-author-role") || "";

  if (role === "user")      return "user";
  if (role === "assistant") return "assistant";

  for (const sel of cfg.userTurn) {
    try { if (node.matches(sel) || node.querySelector(sel)) return "user"; } catch (_) {}
  }
  for (const sel of cfg.assistantTurn) {
    try { if (node.matches(sel) || node.querySelector(sel)) return "assistant"; } catch (_) {}
  }

  if (/human|user|question/.test(cls))              return "user";
  if (/assistant|model|response|answer|claude/.test(cls)) return "assistant";

  return null;
}

// ── Extraction Engine ─────────────────────────────────────────────────────────

function extractContext() {
  const platform = resolvePlatform();
  if (!platform) {
    return { ok: false, error: "Unsupported platform: " + location.hostname };
  }

  const cfg = SELECTORS[platform];
  let turns = queryFallback(document, cfg.turns);
  turns = deduplicateTurns(turns);

  if (turns.length === 0) turns = findFallbackTurns();
  if (turns.length === 0) return { ok: false, error: "No conversation turns found on page." };

  const segments = [];
  let lastRole = null;

  for (let i = 0; i < turns.length; i++) {
    const node = turns[i];
    let role = classifyTurn(node, platform);
    if (!role) role = (lastRole === "user") ? "assistant" : "user";

    // Merge consecutive same-role turns
    if (role === lastRole && segments.length > 0) {
      const extra = extractCleanText(node);
      if (extra) segments[segments.length - 1].text += "\n\n" + extra;
      continue;
    }

    const text = extractCleanText(node);
    if (!text || text.length < 2) continue;

    segments.push({ role, text });
    lastRole = role;
  }

  if (segments.length === 0) {
    return { ok: false, error: "Could not parse any text from conversation turns." };
  }

  const formatted = segments.map(seg => {
    const label = seg.role === "user" ? "[User]" : "[Assistant]";
    return `${label}:\n${seg.text}`;
  }).join("\n\n---\n\n");

  const preamble = [
    "# Conversation Context",
    `> Extracted from: ${location.hostname} (${platform})`,
    `> Turns: ${segments.length}`,
    `> Exported: ${new Date().toISOString()}`,
    "",
    "---",
    ""
  ].join("\n");

  return {
    ok: true,
    context: preamble + formatted,
    turnCount: segments.length,
    platform
  };
}

function deduplicateTurns(nodes) {
  return nodes.filter(node =>
    !nodes.some(other => other !== node && other.contains(node))
  );
}

function findFallbackTurns() {
  const candidates = Array.from(document.querySelectorAll("div, p, article, section"))
    .filter(el => {
      const t = (el.textContent || "").trim();
      return t.length > 40 && t.length < 50000 && el.children.length < 20;
    })
    .slice(0, 100);
  return deduplicateTurns(candidates);
}

// ── Injection Engine ──────────────────────────────────────────────────────────

async function injectContext(contextText, sourcePlatform) {
  const platform = resolvePlatform();
  if (!platform) {
    return { ok: false, error: "Unsupported platform: " + location.hostname };
  }

  const cfg     = SELECTORS[platform];
  const inputEl = queryOneFallback(document, cfg.input);

  if (!inputEl) {
    return { ok: false, error: `Could not find input field on ${platform}. Try clicking the input area first.` };
  }

  const header  = `[ContextMonkey Import — from ${sourcePlatform || "AI Chat"}]\n\n`;
  const payload = header + contextText;

  inputEl.focus();
  inputEl.click();
  await sleep(80);

  let method  = "unknown";
  let success = false;

  // Strategy 1: execCommand insertText
  try {
    inputEl.focus();
    if (inputEl.contentEditable === "true") {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(inputEl);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("delete", false, null);
      await sleep(30);
    } else if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
      inputEl.value = "";
    }
    const result = document.execCommand("insertText", false, payload);
    if (result) { method = "execCommand:insertText"; success = true; }
  } catch (e) {
    console.warn("[ContextMonkey] execCommand failed:", e.message);
  }

  // Strategy 2: InputEvent dispatch
  if (!success || !verifyInputHasContent(inputEl)) {
    try {
      inputEl.focus();
      if (inputEl.contentEditable === "true") {
        inputEl.textContent = "";
        const textNode = document.createTextNode(payload);
        inputEl.appendChild(textNode);
        const sel = window.getSelection();
        const range = document.createRange();
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        inputEl.value = payload;
        inputEl.selectionStart = payload.length;
        inputEl.selectionEnd   = payload.length;
      }
      inputEl.dispatchEvent(new Event("focus", { bubbles: true }));
      inputEl.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: payload }));
      inputEl.dispatchEvent(new InputEvent("input",       { bubbles: true, cancelable: false, inputType: "insertText", data: payload }));
      inputEl.dispatchEvent(new Event("change",           { bubbles: true }));
      inputEl.dispatchEvent(new KeyboardEvent("keydown",  { bubbles: true }));
      inputEl.dispatchEvent(new KeyboardEvent("keyup",    { bubbles: true }));
      method = "InputEvent:dispatch";
      success = true;
    } catch (e) {
      console.warn("[ContextMonkey] InputEvent dispatch failed:", e.message);
    }
  }

  // Strategy 3: React fiber
  if (!success || !verifyInputHasContent(inputEl)) {
    try {
      success = injectViaReactFiber(inputEl, payload);
      if (success) method = "React:fiber";
    } catch (e) {
      console.warn("[ContextMonkey] React fiber injection failed:", e.message);
    }
  }

  // Always copy to clipboard as backup
  let clipboardFallback = false;
  try {
    await navigator.clipboard.writeText(payload);
    clipboardFallback = true;
  } catch (_) {}

  if (!success && !verifyInputHasContent(inputEl)) {
    if (clipboardFallback) {
      return { ok: true, method: "clipboard:fallback", clipboardFallback: true,
               warning: "Direct injection failed — text copied to clipboard. Paste with Ctrl+V / Cmd+V." };
    }
    return { ok: false, error: "All injection strategies failed for this platform." };
  }

  inputEl.focus();
  inputEl.scrollIntoView({ behavior: "smooth", block: "center" });
  return { ok: true, method, clipboardFallback };
}

function injectViaReactFiber(element, value) {
  const propsKey = Object.keys(element).find(k =>
    k.startsWith("__reactProps") || k.startsWith("__reactEventHandlers")
  );
  if (propsKey && element[propsKey]) {
    const props = element[propsKey];
    if (typeof props.onChange === "function") {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        element.tagName === "TEXTAREA"
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype, "value"
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      props.onChange({ target: element, currentTarget: element,
        nativeEvent: new Event("input"), type: "change", bubbles: true,
        preventDefault: () => {}, stopPropagation: () => {}, persist: () => {} });
      return true;
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value");
  if (descriptor?.set) {
    descriptor.set.call(element, value);
    element.dispatchEvent(new Event("input",  { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  return false;
}

function verifyInputHasContent(el) {
  return ((el.value || el.textContent || el.innerText || "").trim().length > 0);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Message Listener ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const { type } = message;

  if (type === "CM_PING") {
    sendResponse({ ok: true, platform: resolvePlatform(), url: location.href });
    return false;
  }
  if (type === "CM_EXTRACT") {
    try { sendResponse(extractContext()); }
    catch (err) { sendResponse({ ok: false, error: err.message }); }
    return false;
  }
  if (type === "CM_INJECT") {
    injectContext(message.context, message.sourcePlatform)
      .then(r => sendResponse(r))
      .catch(e => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  return false;
});

console.log(`[ContextMonkey v1.1] Loaded on ${location.hostname} (${resolvePlatform() || "unknown"})`);
