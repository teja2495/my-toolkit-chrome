// Loaded into the background service worker via importScripts.
// Saves the current page's live DOM as a standalone .html file.

function savePageAsHtmlSanitizeFilename(name) {
    const cleaned = (name || 'page')
        .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);

    return cleaned || 'page';
}

function savePageAsHtmlToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    const chunkSize = 0x8000;

    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }

    return btoa(binary);
}

// Runs in the page. Adds a <base> so relative images/CSS/links still resolve
// when the file is opened from disk.
function savePageAsHtmlCollect() {
    const root = document.documentElement.cloneNode(true);
    let head = root.querySelector('head');

    if (!head) {
        head = document.createElement('head');
        root.insertBefore(head, root.firstChild);
    }

    if (!head.querySelector('base[href]')) {
        const base = document.createElement('base');
        base.href = document.baseURI;
        head.insertBefore(base, head.firstChild);
    }

    if (!head.querySelector('meta[charset]')) {
        const meta = document.createElement('meta');
        meta.setAttribute('charset', 'utf-8');
        head.insertBefore(meta, head.firstChild);
    }

    const doctype = document.doctype
        ? `<!DOCTYPE ${document.doctype.name}>`
        : '<!DOCTYPE html>';

    return { html: `${doctype}\n${root.outerHTML}`, title: document.title };
}

async function savePageAsHtml(tab) {
    if (!tab?.id) {
        return;
    }

    let result;
    try {
        [{ result }] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: savePageAsHtmlCollect
        });
    } catch {
        // Restricted pages (chrome://, Web Store, PDF viewer) can't be scripted.
        return;
    }

    if (!result?.html) {
        return;
    }

    const filename = `${savePageAsHtmlSanitizeFilename(result.title || tab.title)}.html`;

    await chrome.downloads.download({
        url: `data:text/html;charset=utf-8;base64,${savePageAsHtmlToBase64(result.html)}`,
        filename,
        saveAs: true
    });
}
