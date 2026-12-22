(() => {
  const PLAYER_SELECTOR = "shreddit-player, shreddit-player-2";
  const SAVED_PATH = /^\/(?:user|u)\/[^/]+\/saved(?:\/|$)/;
  const BUTTON_CLASS = "toolkit-reddit-video-download";
  const RESET_MS = 2500;
  const ICONS = {
    idle: "M12 3v12m0 0 5-5m-5 5-5-5M4 20h16",
    busy: "M12 3a9 9 0 1 0 9 9",
    done: "m5 12 5 5 9-10",
    error: "M12 5v9m0 4v.5"
  };
  const LABELS = {
    idle: "Download video",
    busy: "Preparing download",
    done: "Download started",
    error: "Download failed"
  };

  let frame = 0;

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

  async function download(button, container) {
    if (button.dataset.state === "busy") return;
    setState(button, "busy");
    let state = "error";
    try {
      const post = container.closest("shreddit-post");
      const url = post && (await findVideoUrl(post, container.querySelector(PLAYER_SELECTOR)));
      if (url) {
        const result = await chrome.runtime.sendMessage({
          action: "redditVideoDownload.download",
          url,
          title: post.getAttribute("post-title") || ""
        });
        if (result?.ok) state = "done";
      }
    } catch {
      // The button shows the failure.
    }
    setState(button, state);
    setTimeout(() => {
      if (button.dataset.state === state) setState(button, "idle");
    }, RESET_MS);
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
    if (!SAVED_PATH.test(location.pathname)) {
      document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((button) => button.remove());
      return;
    }
    for (const player of document.querySelectorAll(PLAYER_SELECTOR)) {
      if (!player.closest("shreddit-post")) continue;
      const container = player.closest('[slot="post-media-container"]') || player.parentElement;
      if (!container || container.querySelector(`.${BUTTON_CLASS}`)) continue;
      if (getComputedStyle(container).position === "static") container.style.position = "relative";
      // Keep the button below Reddit's sticky header when the video scrolls under it.
      container.style.isolation = "isolate";
      container.append(createButton(container));
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(addButtons);
  }

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true
  });
  schedule();
})();
