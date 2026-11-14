# X feed return

When X automatically refreshes a timeline and removes or moves the post being viewed, shows **Wait, I didn't finish reading those posts. Bring them back!** above the first post of the refreshed feed. Clicking restores the previous feed's first five posts inline, in feed order, as static copies of X's own post markup, so they keep X's styling, theme, and images. Videos show their poster frame. The action bar (reply, repost, like, views, bookmark, share) stays visible with its counts, but clicking it opens the post in a new tab to act there, because a copy cannot run X's actions. The "more" menu and Grok button are removed. Clicking a copied post or any link inside it opens it in a new tab. Once the posts are restored, the banner removes itself; there is no hide step. Ads (posts marked **Ad** or **Promoted**) are skipped. If fewer than five posts were loaded, shows those available.

The first five posts are cached before refresh and retained even when X virtualizes them out of the DOM during scrolling. The central visible post is tracked for unexpected feed movement, independent of mouse position. The observer watches inserted/removed posts and virtualized cell transforms. A newer detected automatic refresh replaces the previous snapshot; refresh detection pauses for 2 seconds after restoring while X re-lays out the feed, then resumes, so a later refresh replaces the restored posts with a new banner.

Timeline-tab clicks, and English **See new posts**, **Show new posts**, or counted controls such as **Show 30 posts** suppress the banner and clear existing recovery. Both button and link controls are recognized. Manual refreshes quietly replace the snapshot until the changed feed has settled for 1.5 seconds, with a maximum suppression of 15 seconds if no change is detected. Navigation and normal scrolling are also ignored. Clicking Home while already on the Home feed is treated like an automatic refresh and shows the banner; clicking Home from another page counts as navigation. Refresh-source detection is heuristic; an automatic update during the manual settling period is suppressed too.

The banner is inserted into the new first post's cell in normal document flow. It scrolls with that post, rather than floating over the viewport. If X temporarily removes that cell, the banner reattaches when the same post renders again. The ✕ button or Escape dismisses the banner before restoring. Escape never clears posts that were already restored; switching timeline tabs or navigating away clears them too. Banner colors follow X's Default, Dim, or Lights out theme, read from the page background.

Recovered posts are kept only in memory. Browser refreshes start fresh without displaying a recovery banner from the previous page. The legacy session-storage snapshot is removed when the script loads. No network requests, external services, or new extension permissions are needed.

Detection is heuristic and depends on X's markup. It may miss a post replaced before the first scan (100 ms), ignore a refresh during active scrolling, or interpret a large layout shift as a refresh. It cannot recover content that was never loaded while the extension was running.

## Manual checks

1. Reload Toolkit at `chrome://extensions`, then refresh X. Note the first five posts.
2. Wait for X to refresh the feed on its own. Check that the **Bring them back!** banner appears above the first new tweet.
3. Click the banner. Check the previous five posts' text, media, order, and styling inline. Clicking a post or a link inside it should open a new tab, leaving the restored posts in place.
4. Check that the banner disappears after restoring and that Escape leaves restored posts in place. On a fresh banner, dismiss with ✕ and with Escape. Check Default, Dim, and Lights out themes.
5. Scroll normally; check that it does not trigger recovery. Click Home on the Home feed; the banner should appear. Click the current timeline tab, See new posts, or Show 30 posts (the count may vary); the feed should refresh without a banner, including intermediate loading renders.
6. After a manual refresh settles, wait for another automatic refresh. Check that recovery resumes with the manually refreshed feed's first five posts. Switch For you / Following or navigate to a post; the old banner should clear.
7. Reload the page and verify that no banner is restored from the previous page. Check a narrow window, keyboard access, long post text, and media-only posts.
