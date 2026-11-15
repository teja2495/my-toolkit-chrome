(function () {
    if (window.__toolkitXHideAdsLoaded) return;
    window.__toolkitXHideAdsLoaded = true;

    const CELL_SELECTOR = '[data-testid="cellInnerDiv"]';
    const HIDDEN_ATTR = 'data-toolkit-x-ad';
    let scheduled = false;

    const style = document.createElement('style');
    style.textContent = `${CELL_SELECTOR}[${HIDDEN_ATTR}] { display: none !important; }`;
    (document.head || document.documentElement).appendChild(style);

    // Ads carry an "Ad"/"Promoted" label outside the post text. placementTracking is not a reliable
    // signal: X also wraps organic video players in it once they start playing.
    function isAdCell(cell) {
        const article = cell.querySelector('article[data-testid="tweet"]');
        if (!article) return false;
        return Array.from(article.querySelectorAll('span')).some((span) => !span.firstElementChild &&
            /^(?:Ad|Promoted)$/.test(span.textContent.trim()) && !span.closest('[data-testid="tweetText"]'));
    }

    function scan() {
        scheduled = false;
        // Re-evaluate every cell: X recycles cell nodes, so a previously hidden cell may now hold a normal post.
        document.querySelectorAll(CELL_SELECTOR).forEach((cell) => {
            const ad = isAdCell(cell);
            if (ad !== cell.hasAttribute(HIDDEN_ATTR)) cell.toggleAttribute(HIDDEN_ATTR, ad);
        });
    }

    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(scan);
    }

    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    schedule();
})();
