(() => {
  // Relative to Chrome's download folder; Chrome does not allow paths outside it.
  const FOLDER = "reddit";

  function getFilename(title) {
    const name = String(title || "")
      .replace(/[\\/:*?"<>|~%\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+/, "");
    const shortName = [...name].slice(0, 100).join("").replace(/[. ]+$/, "").trim();
    return `${shortName || "reddit-video"}.mp4`;
  }

  // Reused across a bulk download instead of requesting a token per video.
  let redgifsToken = null;

  async function getRedgifsUrl(id) {
    const api = "https://api.redgifs.com/v2";
    const fetchJson = async (path, options) => {
      const response = await fetch(`${api}/${path}`, { credentials: "omit", ...options });
      if (response.status === 401) redgifsToken = null;
      if (!response.ok) {
        const error = new Error(`RedGifs returned ${response.status}`);
        // Deleted videos will not come back, so bulk downloads should not retry them.
        error.skip = response.status === 404 || response.status === 410;
        throw error;
      }
      return response.json();
    };
    const fetchGif = async () => {
      redgifsToken ||= (await fetchJson("auth/temporary")).token;
      return fetchJson(`gifs/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${redgifsToken}` }
      });
    };
    const hadToken = Boolean(redgifsToken);
    const { gif } = await fetchGif().catch((error) => {
      // An expired token is cleared above; retry once with a new one.
      if (hadToken && !redgifsToken) return fetchGif();
      throw error;
    });
    return gif?.urls?.hd || gif?.urls?.sd;
  }

  function getMediaId(downloadUrl) {
    try {
      const { hostname, pathname } = new URL(downloadUrl);
      const [first] = pathname.toLowerCase().split("/").filter(Boolean);
      if (hostname.endsWith(".redgifs.com")) return first.match(/^([a-z0-9]+)(?:-[a-z]+)?\.mp4$/)?.[1];
      if (hostname.endsWith(".redd.it")) return first;
    } catch {
      // Not a video URL.
    }
    return undefined;
  }

  // Returns the media IDs whose finished download is still on disk.
  async function findFiles(mediaIds) {
    const query = { state: "complete", limit: 0 };
    // Searching makes Chrome recheck which files exist, but only later results reflect it.
    await chrome.downloads.search(query);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const items = await chrome.downloads.search(query);
    const onDisk = new Set(
      items
        .filter((item) => item.exists && item.fileSize > 0 && /^video\//.test(item.mime || "video/"))
        .flatMap((item) => [getMediaId(item.url), getMediaId(item.finalUrl)])
    );
    return mediaIds.filter((mediaId) => onDisk.has(mediaId));
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action === "redditVideoDownload.status") {
      chrome.downloads.search({ id: message.id }).then(
        ([item]) => sendResponse({ state: item?.state, error: item?.error }),
        () => sendResponse(null)
      );
      return true;
    }

    if (message?.action === "redditVideoDownload.findFiles") {
      findFiles(message.mediaIds).then(sendResponse, () => sendResponse(null));
      return true;
    }

    if (message?.action !== "redditVideoDownload.download") return;

    (async () => {
      const url = new URL(message.redgifsId ? await getRedgifsUrl(message.redgifsId) : message.url);
      if (url.protocol !== "https:" || !/\.(?:redd\.it|redgifs\.com)$/.test(url.hostname)) {
        throw new Error("Unexpected video URL");
      }
      return chrome.downloads.download({
        url: url.href,
        filename: `${FOLDER}/${getFilename(message.title)}`,
        saveAs: false
      });
    })().then(
      (id) => sendResponse({ ok: true, id }),
      (error) => sendResponse({ ok: false, skip: Boolean(error?.skip) })
    );
    return true;
  });
})();
