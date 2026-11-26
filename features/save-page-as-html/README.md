# Save Page as HTML

Right-click → **Toolkit → Save as HTML** saves the current page's live DOM as a `.html` file (with a Save As dialog).

- Uses `chrome.scripting` to serialize the DOM and `chrome.downloads` to save it.
- Injects a `<base href>` so relative images/CSS resolve when opened from disk (assets stay remote, not embedded).
- Doesn't work on restricted pages (`chrome://`, Chrome Web Store).
- Loaded into the service worker via `importScripts` from `features/close-other-tabs/custom-context-menu-actions.js`.
