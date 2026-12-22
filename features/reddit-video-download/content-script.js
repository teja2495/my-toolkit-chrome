(() => {
  const PLAYER_SELECTOR = "shreddit-player, shreddit-player-2, shreddit-embed";
  const SAVED_PATH = /^\/(?:user|u)\/[^/]+\/saved(?:\/|$)/;
  const BUTTON_CLASS = "toolkit-reddit-video-download";
  const BULK_BUTTON_ID = "toolkit-reddit-video-download-all";
  const UNSAVE_BUTTON_ID = "toolkit-reddit-video-unsave";
  const STORAGE_KEY = "redditVideoDownload.downloadedPosts";
  const LOADER_SELECTOR = 'shreddit-feed faceplate-partial[slot="load-after"]';
  const RESET_MS = 2500;
  // Bulk runs are deliberately slow to stay clear of rate limits.
  const VIDEO_PAUSE_MS = 5000;
  const UNSAVE_PAUSE_MS = 2000;
  const RETRY_PAUSE_MS = 60000;
  const MAX_FAILURES_IN_A_ROW = 3;
  const DOWNLOAD_TIMEOUT_MS = 10 * 60000;
  const ICONS = {
    idle: "M12 3v12m0 0 5-5m-5 5-5-5M4 20h16",
    busy: "M12 3a9 9 0 1 0 9 9",
    done: "m5 12 5 5 9-10",
    error: "M12 5v9m0 4v.5"
  };
  const LABELS = {
    idle: "Download video",
    busy: "Downloading",
    done: "Downloaded",
    error: "Download failed"
  };

  // Posts bulk downloads skip: saved earlier (from storage) or attempted since the page loaded.
  const attemptedPosts = new Set();
  const unsavedPosts = new Set();
  // The bulk action in progress: "download", "unsave" or null.
  let activeRun = null;
  let progress = "";
  let stopRequested = false;
  let frame = 0;

  function getRedgifsId(player) {
    const html = player?.matches("shreddit-embed") ? player.getAttribute("html") || "" : "";
    return html.match(/redgifs\.com\/(?:ifr|watch)\/([a-z0-9]+)/i)?.[1].toLowerCase() || null;
  }

  // Packaged MP4s contain both video and audio, unlike Reddit's DASH files.
  function getPackagedUrl(player) {
    try {
      const media = JSON.parse(player?.getAttribute("packaged-media-json") || "null");
      const sources = (media?.playbackMp4s?.permutations || [])
        .map((permutation) => permutation?.source)
        .filter((source) => source?.url && !isExpired(source.url));
      const area = ({ dimensions }) => (dimensions?.width || 0) * (dimensions?.height || 0);
      // Each resolution comes in VP9 and H.264; QuickTime only plays the latter.
      const isH264 = ({ videoCodec }) => Number(videoCodec === "H264");
      sources.sort((a, b) => area(b) - area(a) || isH264(b) - isH264(a));
      return sources[0]?.url || null;
    } catch {
      return null;
    }
  }

  // Signed URLs carry their expiry as a Unix timestamp in "e".
  function isExpired(url) {
    const expiry = Number(new URL(url).searchParams.get("e"));
    return expiry > 0 && expiry * 1000 < Date.now() + 10000;
  }

  async function fetchPackagedUrl(postUrl, postId) {
    const response = await fetch(postUrl);
    if (!response.ok) return null;
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const post = [...page.querySelectorAll("shreddit-post")].find((item) => item.id === postId);
    return getPackagedUrl(post?.querySelector("[packaged-media-json]"));
  }

  // Reddit's fallback MP4 has no audio track, so only use it for silent videos.
  async function fetchSilentUrl(postUrl) {
    const response = await fetch(`${postUrl.replace(/\/$/, "")}.json?raw_json=1`);
    if (!response.ok) return null;
    const data = (await response.json())?.[0]?.data?.children?.[0]?.data;
    const media = data?.secure_media || data?.crosspost_parent_list?.[0]?.secure_media;
    const video = media?.reddit_video;
    return video && (video.is_gif || video.has_audio === false) ? video.fallback_url : null;
  }

  async function findVideoUrl(post, player) {
    const packagedUrl = getPackagedUrl(player);
    if (packagedUrl) return packagedUrl;

    const permalink = post.getAttribute("permalink");
    if (!permalink) return null;
    const postUrl = new URL(permalink, location.origin).href;
    return (
      (await fetchPackagedUrl(postUrl, post.id).catch(() => null)) ||
      (await fetchSilentUrl(postUrl).catch(() => null))
    );
  }

  function setState(button, state) {
    button.dataset.state = state;
    button.title = LABELS[state];
    button.setAttribute("aria-label", LABELS[state]);
    button.querySelector("path").setAttribute("d", ICONS[state]);
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isSavedPage() {
    return SAVED_PATH.test(location.pathname);
  }

  // The background script only starts downloads, so poll until the file is complete.
  async function waitForDownload(id) {
    const deadline = Date.now() + DOWNLOAD_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const status = await chrome.runtime.sendMessage({
        action: "redditVideoDownload.status",
        id
      });
      if (status?.state === "complete") return { ok: true };
      if (status?.state !== "in_progress") {
        return { ok: false, skip: status?.error === "USER_CANCELED" };
      }
      await wait(1000);
    }
    return { ok: false };
  }

  async function rememberDownloaded(postId) {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || [];
    await chrome.storage.local.set({ [STORAGE_KEY]: [...new Set([...stored, postId])] });
  }

  // "skip" marks failures that retrying cannot fix, such as deleted videos.
  async function download(button, container) {
    if (button.dataset.state === "busy") return { ok: false, skip: true };
    const post = container.closest("shreddit-post");
    if (post) attemptedPosts.add(post.id);
    setState(button, "busy");
    renderBulkButtons();
    let result = { ok: false };
    try {
      const player = container.querySelector(PLAYER_SELECTOR);
      const redgifsId = getRedgifsId(player);
      const url = post && !redgifsId ? await findVideoUrl(post, player) : null;
      if (post && (url || redgifsId)) {
        const started = await chrome.runtime.sendMessage({
          action: "redditVideoDownload.download",
          url,
          redgifsId,
          title: post.getAttribute("post-title") || ""
        });
        result = started?.ok ? await waitForDownload(started.id) : started || result;
        if (result.ok) await rememberDownloaded(post.id);
      }
    } catch {
      // The button shows the failure.
    }
    const state = result.ok ? "done" : "error";
    setState(button, state);
    // Failures stay red so they can be found and retried after a bulk download.
    if (result.ok) {
      setTimeout(() => {
        if (button.dataset.state === state) setState(button, "idle");
      }, RESET_MS);
    }
    return result;
  }

  function getVideos() {
    return [...document.querySelectorAll(`.${BUTTON_CLASS}`)]
      .map((button) => ({
        button,
        container: button.parentElement,
        postId: button.closest("shreddit-post")?.id
      }))
      .filter(({ postId }) => postId);
  }

  function getPendingVideos() {
    return getVideos().filter(({ postId }) => !attemptedPosts.has(postId));
  }

  function shouldStop() {
    return stopRequested || !isSavedPage();
  }

  // Waits in short steps so Stop takes effect quickly.
  async function pause(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end && !shouldStop()) await wait(500);
  }

  // Chrome does not run Reddit's scroll loading while the tab is hidden.
  async function waitUntilVisible() {
    while (document.hidden && !shouldStop()) await wait(1000);
  }

  // Reddit keeps a loader at the end of the feed until the last page has been loaded.
  async function loadMore() {
    const loader = document.querySelector(LOADER_SELECTOR);
    if (!loader) return false;
    for (let attempt = 0; attempt < 3 && !shouldStop(); attempt += 1) {
      await waitUntilVisible();
      // Move away first so the loader enters the viewport again on retries.
      window.scrollBy(0, -800);
      await wait(500);
      window.scrollTo(0, document.documentElement.scrollHeight);
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline && !shouldStop()) {
        await wait(1000);
        const current = document.querySelector(LOADER_SELECTOR);
        if (current?.id !== loader.id) return true;
      }
      if (document.hidden) attempt -= 1;
    }
    return false;
  }

  function setProgress(text) {
    progress = text;
    renderBulkButtons();
  }

  // Runs one bulk action at a time; clicking its button again stops it.
  async function toggleRun(name, action) {
    if (activeRun) {
      if (activeRun === name) stopRequested = true;
      renderBulkButtons();
      return;
    }
    activeRun = name;
    stopRequested = false;
    try {
      await action();
    } catch {
      // End the run; the buttons become available again.
    } finally {
      activeRun = null;
      renderBulkButtons();
    }
  }

  async function downloadAll() {
    if (!window.confirm("Have you stopped Google Drive sync?")) return;
    const failedInARow = [];
    let count = 0;
    setProgress("0 downloaded");
    while (!shouldStop()) {
      addButtons();
      const [video] = getPendingVideos();
      if (!video) {
        if (!(await loadMore())) break;
        await pause(VIDEO_PAUSE_MS);
        continue;
      }

      const { button, container, postId } = video;
      container.scrollIntoView({ block: "center", behavior: "smooth" });
      let result = await download(button, container);
      if (!result.ok && !result.skip) {
        await pause(RETRY_PAUSE_MS);
        if (shouldStop()) break;
        result = await download(button, container);
      }

      if (result.ok) {
        count += 1;
        setProgress(`${count} downloaded`);
        failedInARow.length = 0;
      } else if (!result.skip) {
        failedInARow.push(postId);
        if (failedInARow.length >= MAX_FAILURES_IN_A_ROW) {
          // Probably rate limited: stop, and let the next run try these again.
          failedInARow.forEach((id) => attemptedPosts.delete(id));
          break;
        }
      }
      await pause(VIDEO_PAUSE_MS);
    }
  }

  // The ID that appears in the URL of the downloaded file.
  function getMediaId(player) {
    const source = player?.getAttribute("src") || "";
    return (
      getRedgifsId(player) ||
      source.match(/\/\/(?:v|packaged-media)\.redd\.it\/([a-z0-9]+)/i)?.[1].toLowerCase() ||
      null
    );
  }

  // Same request Reddit's own "Remove from saved" menu item sends.
  async function unsave(postId) {
    const csrfToken = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/)?.[1];
    if (!csrfToken) return false;
    const response = await fetch("/svc/shreddit/graphql", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        operation: "UpdatePostSaveState",
        variables: { input: { postId, saveState: "NONE" } },
        csrf_token: decodeURIComponent(csrfToken)
      })
    });
    if (!response.ok) return false;
    const result = await response.json();
    return !result?.errors?.length && result?.data?.updatePostSaveState?.ok === true;
  }

  async function checkAndUnsave() {
    // Load the whole list before unsaving: Reddit pages from the last saved post,
    // so removing posts while scrolling could cut the list short.
    const videos = new Map();
    do {
      addButtons();
      for (const { container, postId } of getVideos()) {
        if (unsavedPosts.has(postId)) continue;
        videos.set(postId, getMediaId(container.querySelector(PLAYER_SELECTOR)));
      }
      setProgress(`${videos.size} checked`);
      await pause(VIDEO_PAUSE_MS);
    } while (!shouldStop() && (await loadMore()));
    if (shouldStop()) return;

    const found = await chrome.runtime.sendMessage({
      action: "redditVideoDownload.findFiles",
      mediaIds: [...videos.values()].filter(Boolean)
    });
    if (!Array.isArray(found)) return;
    const downloaded = [...videos].filter(([, mediaId]) => found.includes(mediaId));
    const missing = videos.size - downloaded.length;

    // Chrome suppresses dialogs from hidden tabs.
    await waitUntilVisible();
    if (shouldStop()) return;
    if (!downloaded.length) {
      window.alert(`${missing} videos not downloaded. Nothing to unsave.`);
      return;
    }
    const question = `Unsave ${downloaded.length} downloaded videos?`;
    if (!window.confirm(missing ? `${question}\n${missing} not downloaded will stay saved.` : question)) {
      return;
    }

    let count = 0;
    let failures = 0;
    setProgress("0 unsaved");
    for (const [postId] of downloaded) {
      if (shouldStop()) return;
      if (await unsave(postId).catch(() => false)) {
        failures = 0;
        count += 1;
        unsavedPosts.add(postId);
        // Keep Reddit's own post menu in step.
        document
          .querySelector(`shreddit-post-overflow-menu[post-id="${postId}"]`)
          ?.removeAttribute("is-post-saved");
        setProgress(`${count} unsaved`);
      } else {
        failures += 1;
        if (failures >= MAX_FAILURES_IN_A_ROW) {
          window.alert(`Stopped: Reddit rejected the request. ${count} videos unsaved.`);
          return;
        }
      }
      await pause(UNSAVE_PAUSE_MS);
    }
  }

  function renderBulkButton({ id, name, label, action, available }) {
    let button = document.getElementById(id);
    if (!isSavedPage()) {
      button?.remove();
      return;
    }
    if (!button) {
      button = document.createElement("button");
      button.id = id;
      button.type = "button";
      button.addEventListener("click", () => toggleRun(name, action));
      document.body.append(button);
    }
    const isActive = activeRun === name;
    const text = !isActive ? label : stopRequested ? "Stopping" : `Stop (${progress})`;
    // Unconditional writes would retrigger the mutation observer forever.
    if (button.textContent !== text) button.textContent = text;
    button.disabled = activeRun ? !isActive || stopRequested : !available;
  }

  function renderBulkButtons() {
    const hasMore = Boolean(document.querySelector(LOADER_SELECTOR));
    renderBulkButton({
      id: BULK_BUTTON_ID,
      name: "download",
      label: "Download all",
      action: downloadAll,
      available: hasMore || getPendingVideos().length > 0
    });
    renderBulkButton({
      id: UNSAVE_BUTTON_ID,
      name: "unsave",
      label: "Check and Unsave",
      action: checkAndUnsave,
      available: hasMore || getVideos().some(({ postId }) => !unsavedPosts.has(postId))
    });
  }

  function createButton(container) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = BUTTON_CLASS;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.append(document.createElementNS("http://www.w3.org/2000/svg", "path"));
    button.append(svg);
    setState(button, "idle");

    // Keep clicks from opening the post or toggling playback.
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick"]) {
      button.addEventListener(type, (event) => event.stopPropagation());
    }
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      download(button, container);
    });
    return button;
  }

  function addButtons() {
    frame = 0;
    // Reddit navigates without reloading, so check the page on every change.
    if (!isSavedPage()) {
      document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((button) => button.remove());
      renderBulkButtons();
      return;
    }
    for (const player of document.querySelectorAll(PLAYER_SELECTOR)) {
      if (!player.closest("shreddit-post")) continue;
      // Other embeds, such as YouTube, are not supported.
      if (player.matches("shreddit-embed") && !getRedgifsId(player)) continue;
      const container = player.closest('[slot="post-media-container"]') || player.parentElement;
      if (!container || container.querySelector(`.${BUTTON_CLASS}`)) continue;
      if (getComputedStyle(container).position === "static") container.style.position = "relative";
      // Keep the button below Reddit's sticky header when the video scrolls under it.
      container.style.isolation = "isolate";
      container.append(createButton(container));
    }
    renderBulkButtons();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(addButtons);
  }

  async function start() {
    try {
      const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || [];
      stored.forEach((postId) => attemptedPosts.add(postId));
    } catch {
      // Without the history, bulk downloads only skip videos from this page load.
    }
    new MutationObserver(schedule).observe(document.documentElement, {
      childList: true,
      subtree: true
    });
    schedule();
  }

  start();
})();
