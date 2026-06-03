// ContextMonkey — Background Service Worker
// Manifest V3 compliant service worker for state management and telemetry

const CM_VERSION = "1.0.0";
const LOG_PREFIX = "[ContextMonkey BG]";

// ── Initialization ────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener((details) => {
  const reason = details.reason;
  log(`Installed. Reason: ${reason}. Version: ${CM_VERSION}`);

  // Seed default storage state on fresh install
  if (reason === "install") {
    chrome.storage.local.set({
      cm_extracted_context: null,
      cm_source_tab_id: null,
      cm_source_url: null,
      cm_extracted_at: null,
      cm_telemetry: [],
      cm_initialized: true
    }, () => {
      log("Default storage state seeded.");
    });
  }
});

// ── Message Router ────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, payload } = message;

  switch (type) {
    case "CM_LOG":
      log(`[Tab ${sender.tab?.id ?? "popup"}] ${payload.message}`);
      appendTelemetry({ source: sender.tab?.id ?? "popup", msg: payload.message });
      sendResponse({ ok: true });
      break;

    case "CM_GET_CONTEXT":
      chrome.storage.local.get(["cm_extracted_context", "cm_source_url", "cm_extracted_at"], (data) => {
        sendResponse({ ok: true, data });
      });
      return true; // keep channel open for async

    case "CM_CLEAR_CONTEXT":
      chrome.storage.local.set({
        cm_extracted_context: null,
        cm_source_tab_id: null,
        cm_source_url: null,
        cm_extracted_at: null
      }, () => {
        log("Context cleared.");
        sendResponse({ ok: true });
      });
      return true;

    case "CM_PING":
      sendResponse({ ok: true, version: CM_VERSION, ts: Date.now() });
      break;

    default:
      log(`Unknown message type: ${type}`);
      sendResponse({ ok: false, error: "Unknown message type" });
  }
});

// ── Tab Event Hooks ───────────────────────────────────────────────────────────

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.get(["cm_source_tab_id"], (data) => {
    if (data.cm_source_tab_id === tabId) {
      log(`Source tab ${tabId} was closed. Context remains in storage.`);
    }
  });
});

// ── Telemetry Utilities ───────────────────────────────────────────────────────

function appendTelemetry(entry) {
  chrome.storage.local.get(["cm_telemetry"], (data) => {
    const log_entries = Array.isArray(data.cm_telemetry) ? data.cm_telemetry : [];
    log_entries.push({ ts: Date.now(), ...entry });

    // Keep last 100 entries only
    const trimmed = log_entries.slice(-100);
    chrome.storage.local.set({ cm_telemetry: trimmed });
  });
}

function log(msg) {
  console.log(`${LOG_PREFIX} ${msg}`);
}
