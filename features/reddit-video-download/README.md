# Reddit video download

Adds a download button to the top-right corner of Reddit-hosted and RedGifs videos on the Saved page (`www.reddit.com/user/<name>/saved/`). It does not appear anywhere else on Reddit. The file is saved to `Downloads/reddit`, named after the post title.

It downloads the highest-resolution MP4 listed in the player's `packaged-media-json` attribute, which includes audio, preferring H.264 over VP9. If that is missing or expired, it re-reads the post page. Reddit's `fallback_url` has no audio, so it is only used for silent videos; otherwise the button turns red.

RedGifs embeds have no Reddit player, so `background.js` looks up the HD MP4 through the RedGifs API with a temporary anonymous token.

A **Download all** button in the bottom-right corner asks whether Google Drive sync is stopped, then works through the whole Saved list: it downloads one video at a time, waits for the file to finish, pauses 5 seconds, and scrolls to load more until Reddit's feed ends. Clicking it during a run stops after the current video.

- Downloaded post IDs are kept in `chrome.storage.local` (`redditVideoDownload.downloadedPosts`), so later runs continue where the last one stopped. The buttons on individual videos ignore this history.
- A failed video is retried once after a minute, then left with a red button. Three failures in a row stop the run, since that usually means rate limiting. Deleted videos are skipped.
- The tab has to stay visible for more videos to load; a hidden tab waits.

A **Check and Unsave** button above it scrolls through the whole Saved list, checks which videos are downloaded, asks for confirmation, and then unsaves only those, one every 2 seconds. Other posts and videos that are not downloaded stay saved.

- A video counts as downloaded when Chrome's download history has a finished download for it and the file still exists where Chrome saved it. Moved or renamed files, or a cleared history, count as not downloaded.
- It sends the same `UpdatePostSaveState` request as Reddit's own menu. Three rejected requests in a row stop the run.

`background.js` is loaded by the shared service worker and starts the download.

## Manual checks

1. Reload Toolkit at `chrome://extensions`, then refresh Reddit.
2. Open Saved and download a video; check that it has sound.
3. Confirm that clicking the button neither opens the post nor pauses the video.
4. Scroll Saved; each video should have exactly one button.
5. Click **Download all**; it should download slowly, scroll on its own, and disable at the end of the list. Stop it midway, reload, and check that it continues without repeating videos.
6. Download one video, delete another downloaded file, then click **Check and Unsave**; the dialog should count only the file that exists. After confirming, reload and check that only that post is gone.
7. Go to Home or a post page; no button should appear.
