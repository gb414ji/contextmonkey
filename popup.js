// ContextMonkey — Popup Orchestrator
// Manages UI state, tab queries, and content script bridge communication

"use strict";

// ── Platform Detection ────────────────────────────────────────────────────────

const PLATFORM_MAP = [
  { pattern: /chatgpt\.com|chat\.openai\.com/,  name: "ChatGPT",  short: "GPT" },
  { pattern: /gemini\.google\.com/,             name: "Gemini",   short: "GEM" },
  { pattern: /claude\.ai/,                      name: "Claude",   short: "CLD" },
  { pattern: /deepseek\.com/,                   name: "DeepSeek", short: "DSK" }
];

function detectPlatform(url) {
  for (const p of PLATFORM_MAP) {
    if (p.pattern.test(url)) return p;
  }
  return null;
}

// ── DOM References ────────────────────────────────────────────────────────────

const btnCopy        = document.getElementById("btn-copy");
const btnInject      = document.getElementById("btn-inject");
const statusBox      = document.getElementById("status-box");
const platformDot    = document.getElementById("platform-dot");
const platformLabel  = document.getElementById("platform-label");
const platformName   = document.getElementById("platform-name");
const contextPreview = document.getElementById("context-preview");
const contextMeta    = document.getElementById("context-meta");
const contextSnippet = document.getElementById("context-snippet");

// ── Status Logger ─────────────────────────────────────────────────────────────

let _firstLog = true;

function log(msg, type = "info") {
  if (_firstLog) {
    statusBox.innerHTML = "";
    _firstLog = false;
  }

  const now = new Date();
  const ts = `${String(now.getHours()).padStart(2,"0")}:${String(now.getMinutes()).padStart(2,"0")}:${String(now.getSeconds()).padStart(2,"0")}`;

  const line = document.createElement("div");
  line.className = "status-line";
  line.innerHTML = `
    <span class="status-ts">${ts}</span>
    <span class="status-msg ${type}">${escHtml(msg)}</span>
  `;
  statusBox.appendChild(line);
  statusBox.scrollTop = statusBox.scrollHeight;

  // Forward to background for telemetry
  chrome.runtime.sendMessage({ type: "CM_LOG", payload: { message: `[${type.toUpperCase()}] ${msg}` } })
    .catch(() => {}); // ignore if background not ready
}

function logClear() {
  statusBox.innerHTML = "";
  _firstLog = false;
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Button State Helpers ──────────────────────────────────────────────────────

function setButtonBusy(btn, busy) {
  if (busy) {
    btn.disabled = true;
    const icon = btn.querySelector(".btn-icon");
    icon._orig = icon.textContent;
    icon.innerHTML = `<span class="spinner"></span>`;
  } else {
    btn.disabled = false;
    const icon = btn.querySelector(".btn-icon");
    if (icon._orig) { icon.textContent = icon._orig; delete icon._orig; }
  }
}

// ── Platform Strip Update ─────────────────────────────────────────────────────

function updatePlatformStrip(url) {
  const p = detectPlatform(url || "");
  if (p) {
    platformDot.className = "platform-dot active";
    platformLabel.textContent = url ? (new URL(url)).hostname : p.name;
    platformName.textContent = p.short;
  } else {
    platformDot.className = "platform-dot warn";
    platformLabel.textContent = url ? (new URL(url)).hostname : "Unknown page";
    platformName.textContent = "N/A";
  }
}

// ── Context Preview Update ────────────────────────────────────────────────────

function refreshContextPreview() {
  chrome.storage.local.get(["cm_extracted_context", "cm_source_url", "cm_extracted_at"], (data) => {
    if (chrome.runtime.lastError) return;

    if (data.cm_extracted_context) {
      contextPreview.classList.add("visible");
      const chars = data.cm_extracted_context.length;
      const words = data.cm_extracted_context.split(/\s+/).filter(Boolean).length;
      const src   = data.cm_source_url ? (new URL(data.cm_source_url)).hostname : "unknown";
      const ago   = data.cm_extracted_at
        ? Math.round((Date.now() - data.cm_extracted_at) / 1000) + "s ago"
        : "";
      contextMeta.textContent = `${words}w · ${chars}c · ${ago}`;
      contextSnippet.textContent = data.cm_extracted_context.slice(0, 160) + (chars > 160 ? "…" : "");
    } else {
      contextPreview.classList.remove("visible");
    }
  });
}

// ── Active Tab Helper ─────────────────────────────────────────────────────────

function getActiveTab() {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!tabs || tabs.length === 0) return reject(new Error("No active tab found."));
      resolve(tabs[0]);
    });
  });
}

// ── Content Script Messenger ──────────────────────────────────────────────────

function sendToContent(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        return reject(new Error(chrome.runtime.lastError.message));
      }
      resolve(response);
    });
  });
}

// ── Ensure Content Script Is Injected ────────────────────────────────────────

async function ensureContentScript(tabId) {
  try {
    // Try a ping first — if content.js is already loaded, this will succeed
    const pong = await sendToContent(tabId, { type: "CM_PING" });
    if (pong && pong.ok) return; // already alive
  } catch (_) {
    // Not loaded — inject programmatically
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });

  // Brief wait for script initialization
  await new Promise(r => setTimeout(r, 300));
}

// ── Copy Context Action ───────────────────────────────────────────────────────

btnCopy.addEventListener("click", async () => {
  logClear();
  log("Initiating context extraction…", "info");
  setButtonBusy(btnCopy, true);

  try {
    const tab = await getActiveTab();
    log(`Active tab: ${tab.url}`, "info");

    const platform = detectPlatform(tab.url || "");
    if (!platform) {
      log("⚠ This page is not a supported AI platform.", "warn");
      log("Navigate to ChatGPT, Gemini, Claude, or DeepSeek first.", "warn");
      setButtonBusy(btnCopy, false);
      return;
    }

    log(`Platform detected: ${platform.name}`, "success");
    log("Injecting content script…", "info");

    await ensureContentScript(tab.id);

    log("Sending EXTRACT command…", "info");
    const response = await sendToContent(tab.id, { type: "CM_EXTRACT" });

    if (!response) {
      throw new Error("Content script returned no response.");
    }

    if (!response.ok) {
      throw new Error(response.error || "Extraction failed.");
    }

    const ctx = response.context;
    if (!ctx || ctx.trim().length === 0) {
      log("⚠ No conversation turns found on this page.", "warn");
      log("Scroll through the chat or start a conversation first.", "warn");
      setButtonBusy(btnCopy, false);
      return;
    }

    // Persist to storage
    await chrome.storage.local.set({
      cm_extracted_context: ctx,
      cm_source_tab_id: tab.id,
      cm_source_url: tab.url,
      cm_extracted_at: Date.now()
    });

    const wordCount = ctx.split(/\s+/).filter(Boolean).length;
    const charCount = ctx.length;
    log(`✓ Extracted ${response.turnCount} turns (${wordCount} words, ${charCount} chars).`, "success");
    log("Context stored. Switch to target tab and inject.", "success");

    refreshContextPreview();

  } catch (err) {
    log(`✗ Error: ${err.message}`, "error");
    if (err.message.includes("Cannot access") || err.message.includes("chrome://")) {
      log("Cannot access browser internal pages.", "warn");
    } else if (err.message.includes("Could not establish connection")) {
      log("Content script not reachable. Try refreshing the page.", "warn");
    }
  } finally {
    setButtonBusy(btnCopy, false);
  }
});

// ── Inject Context Action ─────────────────────────────────────────────────────

btnInject.addEventListener("click", async () => {
  logClear();
  log("Initiating context injection…", "info");
  setButtonBusy(btnInject, true);

  try {
    // Load stored context first
    const stored = await new Promise((resolve, reject) => {
      chrome.storage.local.get(["cm_extracted_context", "cm_source_url"], (data) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        resolve(data);
      });
    });

    if (!stored.cm_extracted_context) {
      log("⚠ No context stored yet.", "warn");
      log("Use 'Copy Chat Context' on a source tab first.", "warn");
      setButtonBusy(btnInject, false);
      return;
    }

    const wordCount = stored.cm_extracted_context.split(/\s+/).filter(Boolean).length;
    log(`Loaded context: ${wordCount} words from storage.`, "info");

    const tab = await getActiveTab();
    log(`Target tab: ${tab.url}`, "info");

    const platform = detectPlatform(tab.url || "");
    if (!platform) {
      log("⚠ This page is not a supported AI platform.", "warn");
      log("Navigate to ChatGPT, Gemini, Claude, or DeepSeek first.", "warn");
      setButtonBusy(btnInject, false);
      return;
    }

    log(`Target platform: ${platform.name}`, "success");
    log("Injecting content script…", "info");

    await ensureContentScript(tab.id);

    log("Sending INJECT command…", "info");
    const response = await sendToContent(tab.id, {
      type: "CM_INJECT",
      context: stored.cm_extracted_context,
      sourcePlatform: stored.cm_source_url ? detectPlatform(stored.cm_source_url)?.name : "Unknown"
    });

    if (!response) {
      throw new Error("Content script returned no response.");
    }

    if (!response.ok) {
      throw new Error(response.error || "Injection failed.");
    }

    log(`✓ Context injected via: ${response.method}`, "success");
    if (response.clipboardFallback) {
      log("📋 Also copied to clipboard as backup.", "info");
    }
    log("Review the input field and send when ready.", "success");

  } catch (err) {
    log(`✗ Error: ${err.message}`, "error");
    if (err.message.includes("Could not establish connection")) {
      log("Content script not reachable. Try refreshing the page.", "warn");
    }
  } finally {
    setButtonBusy(btnInject, false);
  }
});

// ── Initialization ────────────────────────────────────────────────────────────

(async () => {
  try {
    const tab = await getActiveTab();
    updatePlatformStrip(tab.url || "");
  } catch (_) {
    updatePlatformStrip("");
  }
  refreshContextPreview();
})();
