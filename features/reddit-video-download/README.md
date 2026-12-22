# Reddit video download

Adds a download button to the top-right corner of Reddit-hosted videos on the Saved page (`www.reddit.com/user/<name>/saved/`). It does not appear anywhere else on Reddit. The file is saved to `~/Files/Temp/reddit`, named after the post title.

Chrome does not let extensions save outside its download folder, so `~/Downloads/reddit` is a symlink to that folder. To recreate it:

```bash
mkdir -p ~/Files/Temp/reddit && ln -s ~/Files/Temp/reddit ~/Downloads/reddit
```

It downloads the highest-resolution MP4 listed in the player's `packaged-media-json` attribute, which includes audio, preferring H.264 over VP9. If that is missing or expired, it re-reads the post page. Reddit's `fallback_url` has no audio, so it is only used for silent videos; otherwise the button turns red.

`background.js` is loaded by the shared service worker and starts the download.

## Manual checks

1. Reload Toolkit at `chrome://extensions`, then refresh Reddit.
2. Open Saved and download a video; check that it has sound.
3. Confirm that clicking the button neither opens the post nor pauses the video.
4. Scroll Saved; each video should have exactly one button.
5. Go to Home or a post page; no button should appear.
