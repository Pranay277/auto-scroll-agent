"use strict";

const statusText = document.getElementById("statusText");
const debugLog = document.getElementById("debugLog");
const speedSelect = document.getElementById("speedSelect");
const startButton = document.getElementById("startButton");
const stopButton = document.getElementById("stopButton");

function appendLog(message, data) {
  const time = new Date().toLocaleTimeString();
  const detail = data ? ` ${JSON.stringify(data, null, 2)}` : "";
  debugLog.textContent = `[${time}] ${message}${detail}\n${debugLog.textContent}`.slice(0, 1800);
  console.log("[Auto Scroll Agent:popup]", message, data || "");
}

function setBusy(isBusy) {
  startButton.disabled = isBusy;
  stopButton.disabled = isBusy;
  speedSelect.disabled = isBusy;
}

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || !response.ok) {
    const error = new Error(response?.error || "The extension did not return a successful response.");
    error.response = response;
    throw error;
  }
  return response;
}

startButton.addEventListener("click", async () => {
  setBusy(true);
  statusText.textContent = "Starting...";

  try {
    const response = await send({
      type: "ASA_START",
      speed: speedSelect.value
    });
    statusText.textContent = response.video ? "Watching video" : "Scrolling";
    appendLog(response.message || "Started.", response.video || response.target);
  } catch (error) {
    statusText.textContent = "Could not start";
    appendLog(error.message, error.response);
  } finally {
    setBusy(false);
  }
});

stopButton.addEventListener("click", async () => {
  setBusy(true);
  statusText.textContent = "Stopping...";

  try {
    const response = await send({ type: "ASA_STOP" });
    statusText.textContent = "Stopped";
    appendLog(response.message || "Stopped.");
  } catch (error) {
    statusText.textContent = "Could not stop";
    appendLog(error.message);
  } finally {
    setBusy(false);
  }
});

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const response = await send({ type: "ASA_STATUS" });
    const runningFrame = response.frames.find((frame) => frame.running);
    statusText.textContent = runningFrame ? `Scrolling ${runningFrame.target}` : "Ready";
    appendLog("Status loaded.", { running: Boolean(runningFrame), frameCount: response.frames.length });
  } catch (error) {
    statusText.textContent = "Ready";
    appendLog(error.message);
  }
});
