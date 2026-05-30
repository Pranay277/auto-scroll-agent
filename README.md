# Auto Scroll Agent

Auto Scroll Agent is a Chrome Manifest V3 extension that automatically scrolls long web pages and embedded learning content. It is built for pages that use nested frames, custom scroll containers, embedded media, and section-based navigation.

The extension detects the best scrollable area on the active page, scrolls it at the selected speed, handles dynamically loaded content, and can continue to the next section when the current section reaches the bottom.

## Features

- Automatically scrolls the most relevant content area on the current page.
- Supports normal document scrolling, custom scroll containers, iframes, and open Shadow DOM.
- Ignores embedded video-player frames when choosing the primary scroll target.
- Detects playable embedded videos and starts playback before continuing the scroll flow.
- Resumes scrolling after a video finishes.
- Attempts to advance from one numbered course section to the next when the current section is complete.
- Provides a popup debug log for quick troubleshooting.
- Includes speed controls for slow, medium, and fast scrolling.

## Project Structure

```text
auto_scroll_Agent/
  manifest.json
  README.md
  icons/
    icon128.png
  src/
    background.js
    content.js
    popup.css
    popup.html
    popup.js
  tests/
    nested-containers.html
    iframe-content.html
```

## Requirements

- Google Chrome or another Chromium-based browser with Manifest V3 support.
- Developer Mode enabled in the browser extensions page.
- A regular web page to test on. Browser-owned pages such as extension settings, internal browser pages, and web store pages cannot be controlled by extensions.

## Installation

1. Open Chrome.
2. Go to `chrome://extensions`.
3. Enable `Developer mode`.
4. Click `Load unpacked`.
5. Select the project folder:

```text
E:\auto_scroll_Agent
```

6. Confirm that `Auto Scroll Agent` appears in the extensions list.
7. Pin the extension to the toolbar for easier access.

## Usage

1. Open the page you want to scroll.
2. Click the `Auto Scroll Agent` extension icon.
3. Select a scroll speed:
   - `Slow` for careful reading.
   - `Medium` for normal progress.
   - `Fast` for quicker movement.
4. Click `Start`.
5. Click `Stop` whenever you want to stop the agent.

If the page contains a supported embedded video, the extension may start the video first. Once the video finishes, scrolling continues automatically.

## Section Navigation

On pages with numbered section navigation, the extension attempts to move to the next section after reaching the bottom of the current one. For example, after completing section `1.4`, it will try to select `1.5` and continue the same workflow.

This works best when the page has visible numbered section labels in a left or side navigation panel.

## Testing Locally

The `tests/` folder contains simple local pages for checking scroll detection behavior.

Open either file in Chrome:

```text
tests/nested-containers.html
tests/iframe-content.html
```

Then start the extension from the toolbar.

## Troubleshooting

If the extension does not start:

- Refresh the page and try again.
- Make sure the page is not a browser-owned page such as `chrome://extensions`.
- Reload the extension from `chrome://extensions`.
- Check the popup debug log for details.

If the wrong area scrolls:

- Stop the agent.
- Refresh the page.
- Start again after the main content has fully loaded.

If videos do not play automatically:

- Click once inside the page and start the agent again.
- Some browsers block autoplay until the page receives user interaction.
- Some embedded players may only allow muted autoplay.

If progress slows in the background:

- Keep the browser open.
- Keep the target tab visible when possible.
- Background tabs may be throttled by the browser, especially during video playback.

## Developer Notes

Useful checks:

```powershell
node --check src\content.js
node --check src\background.js
node --check src\popup.js
```

Debug logs are available in three places:

- Popup log inside the extension popup.
- Page DevTools console for `[Auto Scroll Agent:content]`.
- Extension service worker console for `[Auto Scroll Agent:background]`.

To inspect the service worker console:

1. Open `chrome://extensions`.
2. Find `Auto Scroll Agent`.
3. Click `Service worker`.

## Limitations

- Browser security rules prevent extensions from controlling internal browser pages.
- Cross-origin frames may have limited visibility depending on browser permissions and page behavior.
- Some media players block autoplay or require manual interaction.
- Background tabs can be throttled by the browser.
- Section navigation depends on visible, parseable section labels.

## License

No license has been specified yet.
