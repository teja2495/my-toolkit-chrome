# X hide ads

Hides promoted posts on X (x.com / twitter.com) timelines, replies, and search results. A timeline cell is hidden when it contains X's `placementTracking` wrapper or a post labeled **Ad** or **Promoted** (outside the post text). Cells are re-checked on every DOM change because X recycles cell nodes, so a reused cell is un-hidden once it holds a normal post.

Detection depends on X's markup and English labels. No storage, network requests, or extra permissions.

## Manual checks

1. Reload Toolkit at `chrome://extensions`, then refresh X.
2. Scroll the For you feed; no posts labeled **Ad** should appear and there should be no blank gaps.
3. Open a post with many replies and check that promoted replies are hidden.
4. Confirm normal posts that merely contain the word "Ad" in their text still show.
