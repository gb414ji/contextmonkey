# 🐵 ContextMonkey — AI Context Bridge

A Chrome Extension (Manifest V3) that lets you **extract** full conversation history from any supported AI chat and **inject** it seamlessly into another.

---

## Supported Platforms

| Platform   | Extract | Inject |
|------------|---------|--------|
| ChatGPT    | ✅      | ✅     |
| Gemini     | ✅      | ✅     |
| Claude     | ✅      | ✅     |
| DeepSeek   | ✅      | ✅     |

---

## File Structure

```
ContextMonkey/
├── manifest.json       # MV3 manifest, permissions, host rules
├── background.js       # Service worker, state & telemetry
├── popup.html          # Extension popup UI
├── popup.js            # Popup orchestration logic
├── content.js          # Core extract/inject engine
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## Installation

1. **Add icons**: Place 16×16, 48×48, and 128×128 PNG files in the `icons/` folder.
   - You can convert the emoji SVG in `icons/generate_icons.js` using any online SVG→PNG converter.
   - Or use any PNG files renamed accordingly.

2. **Load the extension in Chrome**:
   - Open `chrome://extensions`
   - Enable **Developer mode** (top-right toggle)
   - Click **Load unpacked**
   - Select the `ContextMonkey/` folder

3. The 🐵 icon will appear in your toolbar.

---

## Usage — Two-Step Workflow

### Step 1 — Extract
1. Navigate to a ChatGPT / Gemini / Claude / DeepSeek conversation with messages.
2. Click the ContextMonkey toolbar icon.
3. Press **🐵 Copy Chat Context**.
4. The conversation is extracted, structured, and saved to `chrome.storage.local`.
5. A preview showing word/character count appears in the popup.

### Step 2 — Inject
1. Open a new tab with any supported AI platform.
2. Click the ContextMonkey icon again.
3. Press **🚀 Inject Into Target**.
4. The stored context is injected into the chat input field.
5. Review the content, then send.

> **Clipboard Fallback**: If direct injection fails, the text is automatically copied to your clipboard. Use `Ctrl+V` / `Cmd+V` to paste manually.

---

## Technical Details

### Extraction
- Uses a multi-layer selector dictionary (`SELECTORS`) with cascading fallbacks per platform.
- Strips noise elements (buttons, tooltips, timestamps, SVGs) before text extraction.
- Classifies turns as `[User]` or `[Assistant]` via role attributes, CSS classes, and positional heuristics.
- Output format: structured Markdown with `---` separators.

### Injection — Strategy Cascade
1. **`document.execCommand('insertText')`** — native browser command, respected by most rich-text editors.
2. **`InputEvent` dispatch** — fires `beforeinput`, `input`, `change` events to trigger React/Angular/Vue reconcilers.
3. **React Fiber / `__reactProps`** — directly invokes the `onChange` handler via internal React event props.
4. **Native prototype setter** — uses `Object.getOwnPropertyDescriptor` on `HTMLInputElement.prototype.value` to bypass value caching.
5. **Clipboard fallback** — `navigator.clipboard.writeText()` always runs in parallel as a silent backup.

---

## Permissions

| Permission     | Purpose |
|----------------|---------|
| `activeTab`    | Access the current visible tab |
| `scripting`    | Programmatically inject content.js if needed |
| `storage`      | Persist extracted context between popup opens |
| `tabs`         | Query active tab URL for platform detection |
| `host_permissions` | Access AI platform pages to read/write DOM |

---

## Notes

- Context is stored locally in `chrome.storage.local` — never transmitted anywhere.
- AI platforms update their DOM frequently. If selectors break, update the `SELECTORS` dictionary in `content.js`.
- The extension does **not** auto-send — you always review before hitting Send.

---

## License

MIT — free for personal and commercial use.
