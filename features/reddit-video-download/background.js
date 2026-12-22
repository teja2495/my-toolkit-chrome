(() => {
  // Relative to Chrome's download folder; Chrome does not allow paths outside it.
  // ~/Downloads/reddit is a symlink to ~/Files/Temp/reddit.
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

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action !== "redditVideoDownload.download") return;

    (async () => {
      const url = new URL(message.url);
      if (url.protocol !== "https:" || !url.hostname.endsWith(".redd.it")) {
        throw new Error("Unexpected video URL");
      }
      await chrome.downloads.download({ url: url.href, filename: `${FOLDER}/${getFilename(message.title)}` });
    })().then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  });
})();
