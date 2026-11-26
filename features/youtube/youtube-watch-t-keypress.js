// Auto-enter theater mode on /watch pages by clicking the player's size button
// only when the page isn't already in theater mode (the button is a toggle).
(function() {
  'use strict';

  const POLL_MS = 500;
  const CLICK_COOLDOWN_MS = 1500; // give YouTube time to apply a click before retrying
  const MAX_WAIT_MS = 20000;

  let pollTimer = null;

  function isWatchPage() {
    return location.hostname === 'www.youtube.com' && location.pathname === '/watch';
  }

  function isTheaterOrFullscreen(flexy) {
    return flexy.hasAttribute('theater') || flexy.hasAttribute('fullscreen') || !!document.fullscreenElement;
  }

  function ensureTheater() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (!isWatchPage()) return;

    // YouTube also reads this cookie on full page loads to start in theater mode.
    document.cookie = 'wide=1; domain=.youtube.com; path=/; max-age=31536000';

    const startedAt = Date.now();
    let lastClickAt = 0;

    const tick = () => {
      const flexy = document.querySelector('ytd-watch-flexy');
      if (!isWatchPage() || Date.now() - startedAt > MAX_WAIT_MS || (flexy && isTheaterOrFullscreen(flexy))) {
        clearInterval(pollTimer);
        pollTimer = null;
        return;
      }

      // A click before the player is initialized is silently ignored, so keep
      // retrying until the theater attribute actually shows up.
      const sizeButton = document.querySelector('#movie_player .ytp-size-button');
      if (flexy && sizeButton && Date.now() - lastClickAt > CLICK_COOLDOWN_MS) {
        lastClickAt = Date.now();
        sizeButton.click();
      }
    };

    pollTimer = setInterval(tick, POLL_MS);
    tick();
  }

  // YouTube is an SPA; this fires after each in-app navigation.
  document.addEventListener('yt-navigate-finish', ensureTheater);
  ensureTheater();
})();
