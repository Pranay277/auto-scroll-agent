"use strict";

(() => {
  if (window.__autoScrollAgent) {
    return;
  }

  const LOG_PREFIX = "[Auto Scroll Agent:content]";
  const SPEEDS = {
    slow: { pixelsPerStep: 2, intervalMs: 24 },
    medium: { pixelsPerStep: 6, intervalMs: 18 },
    fast: { pixelsPerStep: 14, intervalMs: 12 }
  };
  const BOTTOM_GRACE_TICKS = 45;
  const MIN_SCROLL_DISTANCE = 8;
  const VIDEO_END_EPSILON_SECONDS = 1.5;
  const IGNORED_FRAME_URL_PATTERNS = [
    /brightcove/i,
    /brightcovePlayer\.html/i,
    /players\.brightcove\.net/i,
    /youtube\.com\/embed/i,
    /player\.vimeo\.com/i
  ];

  let timerId = null;
  let activeTarget = null;
  let activeSpeed = "medium";
  let lastScrollTop = 0;
  let stuckTicks = 0;
  let mutationObserver = null;
  let lastKnownScrollHeight = 0;
  let activeVideo = null;
  let activeVideoFinishHandler = null;

  function log(...args) {
    console.log(LOG_PREFIX, ...args);
  }

  function warn(...args) {
    console.warn(LOG_PREFIX, ...args);
  }

  function isElement(value) {
    return value && value.nodeType === Node.ELEMENT_NODE;
  }

  function isIgnoredFrame() {
    return IGNORED_FRAME_URL_PATTERNS.some((pattern) => pattern.test(location.href))
      || /brightcove|video player/i.test(document.title || "");
  }

  function visibleArea(element) {
    if (element === document.scrollingElement || element === document.documentElement || element === document.body) {
      return window.innerWidth * window.innerHeight;
    }

    const rect = element.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) {
      return 0;
    }

    const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    return visibleWidth * visibleHeight;
  }

  function canElementScroll(element) {
    if (!isElement(element)) {
      return false;
    }

    const distance = element.scrollHeight - element.clientHeight;
    if (distance < MIN_SCROLL_DISTANCE) {
      return false;
    }

    const style = getComputedStyle(element);
    const overflowY = style.overflowY;
    const overflow = style.overflow;
    const allowsScroll = /(auto|scroll|overlay)/.test(`${overflowY} ${overflow}`);
    const isDocumentScroller = element === document.scrollingElement || element === document.documentElement || element === document.body;

    return isDocumentScroller || allowsScroll;
  }

  function getElementLabel(element) {
    if (element === document.scrollingElement || element === document.documentElement || element === document.body) {
      return "document";
    }

    const tag = element.tagName ? element.tagName.toLowerCase() : "element";
    const id = element.id ? `#${element.id}` : "";
    const className = typeof element.className === "string"
      ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).map((name) => `.${name}`).join("")
      : "";
    return `${tag}${id}${className}`;
  }

  function walkDom(root, visit) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.currentNode;

    while (node) {
      visit(node);

      if (node.shadowRoot) {
        walkDom(node.shadowRoot, visit);
      }

      node = walker.nextNode();
    }
  }

  function getCandidates() {
    const candidates = [];
    const addCandidate = (element) => {
      if (!canElementScroll(element)) {
        return;
      }

      const scrollDistance = element.scrollHeight - element.clientHeight;
      const remaining = scrollDistance - element.scrollTop;
      const area = visibleArea(element);
      if (area <= 0 && element !== document.scrollingElement) {
        return;
      }

      candidates.push({
        element,
        label: getElementLabel(element),
        scrollDistance,
        remaining,
        visibleArea: area,
        score: scrollDistance * Math.max(1, Math.sqrt(area))
      });
    };

    addCandidate(document.scrollingElement || document.documentElement);
    addCandidate(document.documentElement);
    addCandidate(document.body);

    try {
      walkDom(document, addCandidate);
    } catch (error) {
      warn("DOM walk failed", error);
    }

    return candidates
      .filter((candidate, index, all) => all.findIndex((item) => item.element === candidate.element) === index)
      .sort((a, b) => b.score - a.score);
  }

  function chooseTarget() {
    if (isIgnoredFrame()) {
      return null;
    }

    return getCandidates()[0] || null;
  }

  function getVideoCandidates() {
    return Array.from(document.querySelectorAll("video"))
      .filter((video) => Number.isFinite(video.duration) && video.duration > 1)
      .map((video) => {
        const area = visibleArea(video);
        const remaining = Math.max(0, video.duration - video.currentTime);

        return {
          element: video,
          area,
          duration: video.duration,
          currentTime: video.currentTime,
          remaining,
          ended: video.ended || remaining <= VIDEO_END_EPSILON_SECONDS
        };
      })
      .filter((item) => item.area > 0 || isIgnoredFrame())
      .sort((a, b) => b.area - a.area);
  }

  function getBestVideo() {
    return getVideoCandidates()[0] || null;
  }

  function assessVideo() {
    const candidate = getBestVideo();
    const result = {
      ready: true,
      url: location.href,
      title: document.title,
      hasVideo: Boolean(candidate),
      isVideoFrame: isIgnoredFrame(),
      frameDepth: getFrameDepth()
    };

    if (!candidate) {
      return {
        ...result,
        canWatch: false,
        duration: 0,
        currentTime: 0,
        remaining: 0,
        paused: true,
        ended: false,
        visibleArea: 0
      };
    }

    return {
      ...result,
      canWatch: !candidate.ended,
      duration: candidate.duration,
      currentTime: candidate.currentTime,
      remaining: candidate.remaining,
      paused: candidate.element.paused,
      ended: candidate.ended,
      visibleArea: candidate.area
    };
  }

  function clearVideoFinishHandler() {
    if (activeVideo && activeVideoFinishHandler) {
      activeVideo.removeEventListener("ended", activeVideoFinishHandler);
      activeVideo.removeEventListener("timeupdate", activeVideoFinishHandler);
    }

    activeVideo = null;
    activeVideoFinishHandler = null;
  }

  async function startVideo(speed = "medium") {
    const candidate = getBestVideo();

    if (!candidate) {
      return {
        started: false,
        error: "No playable video was found in this frame.",
        url: location.href
      };
    }

    const video = candidate.element;
    video.scrollIntoView({ block: "center", inline: "nearest" });
    clearVideoFinishHandler();

    activeVideo = video;
    activeVideoFinishHandler = () => {
      const remaining = Number.isFinite(video.duration)
        ? Math.max(0, video.duration - video.currentTime)
        : Number.POSITIVE_INFINITY;

      if (!video.ended && remaining > VIDEO_END_EPSILON_SECONDS) {
        return;
      }

      clearVideoFinishHandler();
      chrome.runtime.sendMessage({
        type: "ASA_VIDEO_FINISHED",
        speed
      }).catch((error) => warn("Could not send video finished message", error));
    };

    video.addEventListener("ended", activeVideoFinishHandler);
    video.addEventListener("timeupdate", activeVideoFinishHandler);

    try {
      video.muted = false;
      await video.play();
    } catch (error) {
      try {
        video.muted = true;
        await video.play();
      } catch (mutedError) {
        clearVideoFinishHandler();
        return {
          started: false,
          error: mutedError.message || error.message || "The browser blocked video playback.",
          url: location.href,
          title: document.title
        };
      }
    }

    return {
      started: true,
      muted: video.muted,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      url: location.href,
      title: document.title
    };
  }

  function stop(reason, options = {}) {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }

    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }

    const label = activeTarget ? getElementLabel(activeTarget) : "unknown target";
    activeTarget = null;
    stuckTicks = 0;

    log("Stopped", { reason, label });

    if (options.notify) {
      chrome.runtime.sendMessage({
        type: "ASA_FINISHED",
        reason
      }).catch((error) => warn("Could not send finish notification", error));
    }

    return { stopped: true, reason, label };
  }

  function requestAdvanceToNextSection() {
    const speed = activeSpeed;
    stop("Finished scrolling. Trying to advance to the next section.");

    chrome.runtime.sendMessage({
      type: "ASA_ADVANCE_NEXT_SECTION",
      speed
    }).then((response) => {
      if (!response?.ok) {
        warn("Next section advance failed", response);
        chrome.runtime.sendMessage({
          type: "ASA_FINISHED",
          reason: response?.error || "Finished scrolling, but the next section could not be selected."
        }).catch((notifyError) => warn("Could not send finish notification", notifyError));
      }
    }).catch((error) => {
      warn("Could not request next section advance", error);
      chrome.runtime.sendMessage({
        type: "ASA_FINISHED",
        reason: "Finished scrolling. The bottom was reached."
      }).catch((notifyError) => warn("Could not send finish notification", notifyError));
    });
  }

  function observeDynamicContent(element) {
    if (mutationObserver) {
      mutationObserver.disconnect();
    }

    mutationObserver = new MutationObserver(() => {
      if (!activeTarget) {
        return;
      }

      const nextHeight = activeTarget.scrollHeight;
      if (nextHeight > lastKnownScrollHeight) {
        log("Dynamic content increased scroll height", {
          previous: lastKnownScrollHeight,
          next: nextHeight
        });
        lastKnownScrollHeight = nextHeight;
        stuckTicks = 0;
      }
    });

    mutationObserver.observe(element === document.scrollingElement ? document.body : element, {
      childList: true,
      subtree: true,
      attributes: true
    });
  }

  function tick() {
    if (!activeTarget) {
      return;
    }

    const before = activeTarget.scrollTop;
    const maxScrollTop = activeTarget.scrollHeight - activeTarget.clientHeight;
    const speed = SPEEDS[activeSpeed] || SPEEDS.medium;

    activeTarget.scrollTop = Math.min(maxScrollTop, before + speed.pixelsPerStep);

    const after = activeTarget.scrollTop;
    const moved = after > before;
    const atBottom = Math.ceil(after + activeTarget.clientHeight) >= activeTarget.scrollHeight;

    if (moved) {
      lastScrollTop = after;
      stuckTicks = 0;
      return;
    }

    if (atBottom || after === lastScrollTop) {
      stuckTicks += 1;
    } else {
      stuckTicks = 0;
    }

    if (stuckTicks >= BOTTOM_GRACE_TICKS) {
      requestAdvanceToNextSection();
    }
  }

  function start(speed = "medium") {
    const selectedSpeed = SPEEDS[speed] ? speed : "medium";
    const candidate = chooseTarget();

    if (!candidate) {
      return {
        started: false,
        error: "No scrollable content was found in this frame."
      };
    }

    stop("Restarting controller.");

    activeTarget = candidate.element;
    activeSpeed = selectedSpeed;
    lastScrollTop = activeTarget.scrollTop;
    lastKnownScrollHeight = activeTarget.scrollHeight;
    observeDynamicContent(activeTarget);

    const speedConfig = SPEEDS[selectedSpeed];
    timerId = window.setInterval(tick, speedConfig.intervalMs);

    log("Started", {
      speed: selectedSpeed,
      label: candidate.label,
      scrollHeight: activeTarget.scrollHeight,
      clientHeight: activeTarget.clientHeight,
      scrollTop: activeTarget.scrollTop,
      url: location.href
    });

    return {
      started: true,
      speed: selectedSpeed,
      label: candidate.label,
      scrollHeight: activeTarget.scrollHeight,
      clientHeight: activeTarget.clientHeight,
      scrollTop: activeTarget.scrollTop,
      url: location.href
    };
  }

  function assess() {
    const candidate = chooseTarget();
    const result = {
      ready: true,
      url: location.href,
      title: document.title,
      canScroll: Boolean(candidate),
      frameDepth: getFrameDepth()
    };

    if (!candidate) {
      return {
        ...result,
        label: "none",
        score: 0,
        scrollDistance: 0,
        remaining: 0,
        visibleArea: 0
      };
    }

    return {
      ...result,
      label: candidate.label,
      score: candidate.score,
      scrollDistance: candidate.scrollDistance,
      remaining: candidate.remaining,
      visibleArea: candidate.visibleArea,
      scrollTop: candidate.element.scrollTop,
      scrollHeight: candidate.element.scrollHeight,
      clientHeight: candidate.element.clientHeight
    };
  }

  function getFrameDepth() {
    let depth = 0;
    let current = window;
    while (current !== current.parent) {
      depth += 1;
      current = current.parent;
      if (depth > 25) {
        break;
      }
    }
    return depth;
  }

  function status() {
    return {
      ready: true,
      running: timerId !== null,
      speed: activeSpeed,
      target: activeTarget ? getElementLabel(activeTarget) : null,
      url: location.href
    };
  }

  window.__autoScrollAgent = {
    assess,
    assessVideo,
    start,
    startVideo,
    stop,
    status
  };

  log("Controller loaded", { url: location.href, frameDepth: getFrameDepth() });
})();
