"use strict";

const LOG_PREFIX = "[Auto Scroll Agent:background]";
const SECTION_RESTART_DELAY_MS = 1200;
const MAX_SECTION_ADVANCES_WITHOUT_SCROLL = 20;

function log(...args) {
  console.log(LOG_PREFIX, ...args);
}

function warn(...args) {
  console.warn(LOG_PREFIX, ...args);
}

function makeResponse(ok, payload = {}) {
  return { ok, ...payload };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.id !== "number") {
    throw new Error("No active browser tab was found.");
  }
  if (!tab.url || /^(chrome|edge|about|devtools):/i.test(tab.url)) {
    throw new Error("Chrome does not allow extensions to control this page.");
  }
  return tab;
}

async function executeInAllFrames(tabId, func, args = []) {
  return chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func,
    args
  });
}

async function injectControllerInAllFrames(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["src/content.js"]
    });
  } catch (error) {
    warn("Could not inject content controller into every frame", error);
  }
}

async function executeInFrame(tabId, frameId, func, args = []) {
  return chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func,
    args
  });
}

function assessFrame() {
  if (!window.__autoScrollAgent) {
    return {
      ready: false,
      reason: "Content controller is not available in this frame.",
      url: location.href
    };
  }
  return window.__autoScrollAgent.assess();
}

function startFrame(speed) {
  if (!window.__autoScrollAgent) {
    return { started: false, error: "Content controller is not available." };
  }
  return window.__autoScrollAgent.start(speed);
}

function stopFrame() {
  if (!window.__autoScrollAgent) {
    return { stopped: false, error: "Content controller is not available." };
  }
  return window.__autoScrollAgent.stop("Stopped by user.");
}

function getFrameStatus() {
  if (!window.__autoScrollAgent) {
    return { running: false, ready: false };
  }
  return window.__autoScrollAgent.status();
}

function assessVideoFrame() {
  if (!window.__autoScrollAgent?.assessVideo) {
    return {
      ready: false,
      reason: "Content video controller is not available in this frame.",
      url: location.href
    };
  }
  return window.__autoScrollAgent.assessVideo();
}

function startVideoFrame(speed) {
  if (!window.__autoScrollAgent?.startVideo) {
    return { started: false, error: "Content video controller is not available." };
  }
  return window.__autoScrollAgent.startVideo(speed);
}

function scoreFrameForAutoScroll(frame) {
  let score = frame.score || 0;
  const searchableText = `${frame.url || ""} ${frame.title || ""} ${frame.label || ""}`.toLowerCase();

  if (/brightcove|youtube\.com\/embed|player\.vimeo\.com|video/.test(searchableText)) {
    score = 0;
  }

  if (/netacad|course|module|lesson|content|chapter/.test(searchableText)) {
    score *= 1.5;
  }

  if ((frame.scrollDistance || 0) < 250 && (frame.frameDepth || 0) > 0) {
    score *= 0.15;
  }

  return score;
}

function advanceCiscoSection() {
  const NUMBER_PATTERN = /\b(\d+(?:\.\d+)+)\.?\s+\S/;

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function isVisible(element) {
    if (!element || !element.getClientRects().length) {
      return false;
    }

    const style = getComputedStyle(element);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function parseNumber(text) {
    const match = normalizeText(text).match(NUMBER_PATTERN);
    return match ? match[1] : null;
  }

  function compareNumbers(left, right) {
    const leftParts = left.split(".").map(Number);
    const rightParts = right.split(".").map(Number);
    const length = Math.max(leftParts.length, rightParts.length);

    for (let index = 0; index < length; index += 1) {
      const diff = (leftParts[index] || 0) - (rightParts[index] || 0);
      if (diff !== 0) {
        return diff;
      }
    }

    return 0;
  }

  function getTopLevelNumber(number) {
    return number.split(".").slice(0, 2).join(".");
  }

  function getClickable(element) {
    return element.closest("a, button, [role='button'], [role='treeitem'], [role='menuitem'], [tabindex]")
      || element;
  }

  function getTextNumberPrefix(text) {
    const match = normalizeText(text).match(/^(\d+(?:\.\d+)+)\.?\b/);
    return match ? match[1] : null;
  }

  function getLeftnessScore(element) {
    const rect = element.getBoundingClientRect();
    const textLength = normalizeText(element.innerText || element.textContent).length;
    const leftBonus = rect.left < window.innerWidth * 0.45 ? 100000 : 0;
    const sizePenalty = Math.max(0, rect.width * rect.height - 200000) / 100;
    return leftBonus - rect.left - Math.abs(textLength - 35) * 12 - sizePenalty;
  }

  function findBestNumberElement(number) {
    const elements = Array.from(document.querySelectorAll("a, button, span, p, li, div, [role='button'], [role='treeitem'], [tabindex], [aria-label]"))
      .filter(isVisible)
      .filter((element) => {
        const text = normalizeText(element.innerText || element.textContent || element.getAttribute("aria-label"));
        return getTextNumberPrefix(text) === number || text.startsWith(`${number} `) || text.startsWith(`${number}. `);
      })
      .sort((a, b) => getLeftnessScore(b) - getLeftnessScore(a));

    if (elements[0]) {
      return elements[0];
    }

    return Array.from(document.querySelectorAll("[aria-label]"))
      .filter(isVisible)
      .filter((element) => normalizeText(element.getAttribute("aria-label")).includes(number))
      .sort((a, b) => getLeftnessScore(b) - getLeftnessScore(a))[0] || null;
  }

  function getNavigationClickTarget(element) {
    const row = element.closest("a, button, [role='button'], [role='treeitem'], [role='menuitem'], li, [tabindex], div")
      || element;
    const button = row.matches("button, a, [role='button'], [role='treeitem'], [role='menuitem']")
      ? row
      : row.querySelector("button, a, [role='button'], [role='treeitem'], [role='menuitem'], [tabindex]");

    return button || row;
  }

  function isActiveElement(element) {
    const state = `${element.getAttribute("aria-current") || ""} ${element.getAttribute("aria-selected") || ""}`.toLowerCase();
    const className = typeof element.className === "string" ? element.className.toLowerCase() : "";

    if (/\b(page|step|true)\b/.test(state) || /\b(active|current|selected)\b/.test(className)) {
      return true;
    }

    const background = getComputedStyle(element).backgroundColor;
    const rgb = background.match(/\d+(\.\d+)?/g);
    if (!rgb || rgb.length < 3) {
      return false;
    }

    const [red, green, blue] = rgb.map(Number);
    return green > red + 20 && green > blue + 20;
  }

  function findCurrentNumberFromHeading() {
    return Array.from(document.querySelectorAll("h1, h2, h3, [class*='title'], [class*='heading']"))
      .filter(isVisible)
      .map((element) => ({
        number: parseNumber(element.innerText || element.textContent),
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize) || 0
      }))
      .filter((item) => item.number)
      .sort((a, b) => b.fontSize - a.fontSize)[0]?.number || null;
  }

  const candidates = Array.from(document.querySelectorAll("a, button, span, p, [role='button'], [role='treeitem'], [role='menuitem'], [tabindex], li, div, [class*='outline'], [class*='course'], [class*='module']"))
    .filter(isVisible)
    .map((element) => ({
      element,
      clickable: getClickable(element),
      number: parseNumber(element.innerText || element.textContent),
      text: normalizeText(element.innerText || element.textContent)
    }))
    .filter((item) => item.number && item.text.length <= 180);

  if (candidates.length === 0) {
    return { advanced: false, reason: "No numbered Cisco outline items were found.", url: location.href };
  }

  const active = candidates.find((item) => isActiveElement(item.element) || isActiveElement(item.clickable));
  const detectedNumber = active?.number || findCurrentNumberFromHeading();
  const currentNumber = detectedNumber ? getTopLevelNumber(detectedNumber) : null;

  if (!currentNumber) {
    return { advanced: false, reason: "Could not identify the current Cisco section.", url: location.href };
  }

  const topLevelNumbers = Array.from(new Set(candidates
    .map((item) => item.number)
    .filter((number) => number.split(".").length === 2)))
    .sort(compareNumbers);
  const nextNumber = topLevelNumbers.find((number) => compareNumbers(number, currentNumber) > 0);

  if (!nextNumber) {
    return {
      advanced: false,
      reason: `No section after ${currentNumber} was found.`,
      currentNumber,
      detectedNumbers: topLevelNumbers.slice(0, 30),
      url: location.href
    };
  }

  const nextElement = findBestNumberElement(nextNumber);
  const clickTarget = nextElement ? getNavigationClickTarget(nextElement) : null;

  if (!clickTarget) {
    return {
      advanced: false,
      reason: `Found ${nextNumber}, but could not find a clickable outline row.`,
      currentNumber,
      nextNumber,
      detectedNumbers: topLevelNumbers.slice(0, 30),
      url: location.href
    };
  }

  clickTarget.scrollIntoView({ block: "center", inline: "nearest" });
  clickTarget.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
  clickTarget.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
  clickTarget.click();

  return {
    advanced: true,
    currentNumber,
    nextNumber,
    nextText: normalizeText(nextElement.innerText || nextElement.textContent || clickTarget.innerText || clickTarget.textContent),
    clickTag: clickTarget.tagName,
    url: location.href
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function findWatchableVideo(tabId) {
  const results = await executeInAllFrames(tabId, assessVideoFrame);
  return results
    .map((item) => ({
      frameId: item.frameId,
      documentId: item.documentId,
      ...item.result
    }))
    .filter((item) => item.ready && item.hasVideo && item.canWatch)
    .sort((a, b) => {
      const videoFrameDiff = Number(Boolean(b.isVideoFrame)) - Number(Boolean(a.isVideoFrame));
      if (videoFrameDiff !== 0) {
        return videoFrameDiff;
      }
      return (b.visibleArea || 0) - (a.visibleArea || 0);
    })[0] || null;
}

async function startVideoIfAvailable(tabId, speed) {
  const video = await findWatchableVideo(tabId);

  if (!video) {
    return { started: false, reason: "No watchable video was found." };
  }

  const [startResult] = await executeInFrame(tabId, video.frameId, startVideoFrame, [speed]);
  if (!startResult.result?.started) {
    return {
      started: false,
      blocked: true,
      video,
      error: startResult.result?.error || "The video could not be started."
    };
  }

  log("Started watching video", { video, started: startResult.result });
  return {
    started: true,
    video,
    startedVideo: startResult.result
  };
}

async function startAutoScroll(speed, advanceAttempts = 0, skipVideo = false) {
  const tab = await getActiveTab();
  log("Start requested", { tabId: tab.id, speed, advanceAttempts, skipVideo });
  await injectControllerInAllFrames(tab.id);

  if (!skipVideo && advanceAttempts === 0) {
    const videoResult = await startVideoIfAvailable(tab.id, speed || "medium");
    if (videoResult.started) {
      return makeResponse(true, {
        message: "Started watching video. Scrolling will continue when the video ends.",
        video: videoResult
      });
    }
    if (videoResult.blocked) {
      warn("Video playback was blocked", videoResult);
    }
  }

  const stopResults = await executeInAllFrames(tab.id, stopFrame);
  log("Stopped existing controllers", stopResults.map((item) => item.result));

  const assessmentResults = await executeInAllFrames(tab.id, assessFrame);
  const candidates = assessmentResults
    .map((item) => ({
      frameId: item.frameId,
      documentId: item.documentId,
      ...item.result
    }))
    .filter((item) => item.ready && item.canScroll && item.score > 0)
    .map((item) => ({
      ...item,
      autoScrollScore: scoreFrameForAutoScroll(item)
    }))
    .filter((item) => item.autoScrollScore > 0)
    .sort((a, b) => b.autoScrollScore - a.autoScrollScore);

  log("Frame assessments", candidates);

  if (candidates.length === 0) {
    const advanceResults = await executeInAllFrames(tab.id, advanceCiscoSection);
    const advanced = advanceResults
      .map((item) => ({
        frameId: item.frameId,
        documentId: item.documentId,
        ...item.result
      }))
      .find((item) => item.advanced);

    if (advanced && advanceAttempts < MAX_SECTION_ADVANCES_WITHOUT_SCROLL) {
      log("No scroll target found, advanced Cisco section instead", advanced);
      await delay(SECTION_RESTART_DELAY_MS);
      return await startAutoScroll(speed, advanceAttempts + 1);
    }

    await notifyFinished("Auto Scroll Agent", "No scrollable content was found on this page.");
    return makeResponse(false, {
      error: "No scrollable content was found on this page.",
      assessments: assessmentResults.map((item) => item.result),
      advanceResults: advanceResults.map((item) => item.result)
    });
  }

  const best = candidates[0];
  const [startResult] = await executeInFrame(tab.id, best.frameId, startFrame, [speed]);

  if (!startResult.result || !startResult.result.started) {
    throw new Error(startResult.result?.error || "The selected frame could not start scrolling.");
  }

  return makeResponse(true, {
    message: `Started scrolling ${best.label}.`,
    target: best,
    started: startResult.result
  });
}

async function stopAutoScroll() {
  const tab = await getActiveTab();
  log("Stop requested", { tabId: tab.id });
  await injectControllerInAllFrames(tab.id);
  const results = await executeInAllFrames(tab.id, stopFrame);
  return makeResponse(true, {
    message: "Stopped scrolling.",
    results: results.map((item) => item.result)
  });
}

async function getStatus() {
  const tab = await getActiveTab();
  await injectControllerInAllFrames(tab.id);
  const results = await executeInAllFrames(tab.id, getFrameStatus);
  return makeResponse(true, {
    frames: results.map((item) => ({
      frameId: item.frameId,
      ...item.result
    }))
  });
}

async function advanceToNextSection(speed) {
  const tab = await getActiveTab();
  log("Next section requested", { tabId: tab.id, speed });
  await injectControllerInAllFrames(tab.id);

  const results = await executeInAllFrames(tab.id, advanceCiscoSection);
  const advanced = results
    .map((item) => ({
      frameId: item.frameId,
      documentId: item.documentId,
      ...item.result
    }))
    .find((item) => item.advanced);

  log("Next section results", results.map((item) => item.result));

  if (!advanced) {
    await notifyFinished("Auto Scroll Agent", "Finished scrolling. No next course section was found.");
    return makeResponse(false, {
      error: "No next course section was found.",
      results: results.map((item) => item.result)
    });
  }

  await delay(SECTION_RESTART_DELAY_MS);
  const restart = await startAutoScroll(speed || "medium");

  return makeResponse(true, {
    message: `Advanced to ${advanced.nextNumber} and restarted scrolling.`,
    advanced,
    restart
  });
}

async function notifyFinished(title, message) {
  try {
    await chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon128.png",
      title,
      message
    });
  } catch (error) {
    warn("Notification failed", error);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const run = async () => {
    try {
      if (message?.type === "ASA_START") {
        return await startAutoScroll(message.speed || "medium");
      }
      if (message?.type === "ASA_STOP") {
        return await stopAutoScroll();
      }
      if (message?.type === "ASA_STATUS") {
        return await getStatus();
      }
      if (message?.type === "ASA_ADVANCE_NEXT_SECTION") {
        return await advanceToNextSection(message.speed || "medium");
      }
      if (message?.type === "ASA_VIDEO_FINISHED") {
        return await startAutoScroll(message.speed || "medium", 0, true);
      }
      if (message?.type === "ASA_FINISHED") {
        const frameUrl = sender.frameId === 0 ? "main page" : "embedded frame";
        await notifyFinished("Auto Scroll Agent", message.reason || `Finished scrolling the ${frameUrl}.`);
        return makeResponse(true);
      }
      return makeResponse(false, { error: "Unknown Auto Scroll Agent message." });
    } catch (error) {
      warn("Request failed", error);
      return makeResponse(false, { error: error.message || String(error) });
    }
  };

  run().then(sendResponse);
  return true;
});
