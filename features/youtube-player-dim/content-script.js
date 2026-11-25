(() => {
  const OVERLAY_ID = "toolkit-youtube-player-dim";
  const DIM_OPACITY = 0.85;
  const FADE_MS = 300;

  let overlay = null;
  let observedPlayer = null;
  let frame = 0;

  const resizeObserver = new ResizeObserver(() => schedule());

  function ensureOverlay() {
    if (overlay && overlay.isConnected) return overlay;
    overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    // A transparent box sitting over the player whose huge shadow darkens everything else.
    // pointer-events: none keeps the page and the player fully clickable.
    Object.assign(overlay.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "0",
      height: "0",
      pointerEvents: "none",
      zIndex: "2147483000",
      boxShadow: `0 0 0 200vmax rgba(0, 0, 0, ${DIM_OPACITY})`,
      opacity: "0",
      transition: `opacity ${FADE_MS}ms ease`
    });
    document.documentElement.appendChild(overlay);
    return overlay;
  }

  function getPlayer() {
    if (location.pathname !== "/watch") return null;
    // The watch page container has changed over time (ytd-watch-flexy, ytd-watch-grid, ...),
    // so pick the largest visible video player instead of relying on one wrapper.
    let best = null;
    let bestArea = 0;
    for (const player of document.querySelectorAll("#movie_player, .html5-video-player")) {
      if (!player.querySelector("video")) continue;
      const rect = player.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        best = player;
        bestArea = area;
      }
    }
    return best;
  }

  // Covers both window scrolling and YouTube layouts that scroll an inner container.
  function isScrolledToTop(player) {
    if (window.scrollY > 0) return false;
    const root = document.scrollingElement;
    if (root && root.scrollTop > 0) return false;
    for (let el = player.parentElement; el && el !== document.body; el = el.parentElement) {
      if (el.scrollTop > 0) return false;
    }
    return true;
  }

  function shouldDim(player) {
    if (!player) return false;
    if (document.fullscreenElement) return false;
    if (!isScrolledToTop(player)) return false;
    const video = player.querySelector("video");
    if (!video || video.paused || video.ended) return false;
    const rect = player.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function update() {
    frame = 0;
    const player = getPlayer();

    if (player !== observedPlayer) {
      if (observedPlayer) resizeObserver.unobserve(observedPlayer);
      if (player) resizeObserver.observe(player);
      observedPlayer = player;
    }

    if (!shouldDim(player)) {
      if (overlay) overlay.style.opacity = "0";
      return;
    }

    const el = ensureOverlay();
    const rect = player.getBoundingClientRect();
    const radiusSource = player.closest("#ytd-player") || player;
    el.style.top = `${rect.top}px`;
    el.style.left = `${rect.left}px`;
    el.style.width = `${rect.width}px`;
    el.style.height = `${rect.height}px`;
    el.style.borderRadius = getComputedStyle(radiusSource).borderRadius || "0";
    el.style.opacity = "1";
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  // Media events don't bubble, so listen in the capture phase.
  for (const type of ["play", "playing", "pause", "ended", "emptied", "loadedmetadata"]) {
    document.addEventListener(type, schedule, true);
  }
  // Capture phase also catches scrolls of inner containers, which don't bubble.
  document.addEventListener("scroll", schedule, { capture: true, passive: true });
  window.addEventListener("scroll", schedule, { passive: true });
  // Fallback for state changes that fire no event we listen to (e.g. autoplay before injection).
  setInterval(schedule, 1000);
  window.addEventListener("resize", schedule);
  document.addEventListener("fullscreenchange", schedule);
  document.addEventListener("yt-navigate-finish", schedule);
  document.addEventListener("yt-page-data-updated", schedule);

  schedule();
})();
