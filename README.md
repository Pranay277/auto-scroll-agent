# Auto Scroll Agent

Auto Scroll Agent is a Chrome Manifest V3 extension that automatically scrolls long web pages and embedded learning content. It detects the best scrollable area, handles nested frames and custom scroll containers, and can continue to the next section when the current section reaches the bottom.

## Features

- Scrolls the most relevant content area, including custom containers and accessible frames.
- Detects playable embedded videos and resumes scrolling when playback finishes.
- Attempts to advance to the next numbered course section.
- Includes slow, medium, and fast speed controls and a popup debug log.

## Project structure

```text
auto_scroll_Agent/
  manifest.json
  icons/icon128.png
  src/
    background.js
    content.js
    popup.css
    popup.html
    popup.js
  tests/
    iframe-content.html
    nested-containers.html
```

## Install

1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** and click **Load unpacked**.
3. Select the `auto_scroll_Agent` folder from this repository.
4. Pin Auto Scroll Agent to the toolbar if you want quick access.

## Use

1. Open a page you want to read and click the extension icon.
2. Choose a speed and click **Start**. Click **Stop** to end scrolling.
3. On supported pages, the extension can start an embedded video and resume scrolling after it finishes. It can also try to move to the next numbered section when it reaches the bottom.

## Test pages

Load the extension, then open either local test page in Chrome:

- `auto_scroll_Agent/tests/nested-containers.html`
- `auto_scroll_Agent/tests/iframe-content.html`

## Troubleshooting and limits

- Refresh the page and reload the extension from `chrome://extensions` if it does not start.
- Extensions cannot control browser-owned pages such as `chrome://extensions`.
- Browser security can limit access to cross-origin frames. Some players require a user click before playback, and background tabs may be throttled.
- Section navigation depends on visible, readable section labels.

For debugging, check the popup log, the page DevTools console for `[Auto Scroll Agent:content]`, or the extension service worker console for `[Auto Scroll Agent:background]`.

## License

No license has been specified yet.
