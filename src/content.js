const CONTENT_LOG_PREFIX = "[LN]";
const ROUTE_CHECK_INTERVAL_MS = 800;
const GENERATION_TIMEOUT_MS = 4000;
const COPY_FEEDBACK_RESET_MS = 1200;
const GENERATE_NOTE_MESSAGE = "GENERATE_CONNECTION_NOTE";

const PROFILE_PATH_RE = /^\/in\/[^/]+\/?$/i;
const PROFILE_URL_RE = /^https:\/\/(www\.)?linkedin\.com\/in\//i;

const UI_IDS = {
  chip: "cooper-note-chip",
  panel: "cooper-note-panel",
  draft: "cooper-draft",
  generateButton: "cooper-generate",
  copyButton: "cooper-copy"
};

const PANEL_STATE = {
  idle: "idle",
  loading: "loading",
  ready: "ready",
  error: "error"
};

const PANEL_COPY_LABELS = {
  default: "Copy",
  success: "Copied",
  error: "Copy failed"
};

const PANEL_MESSAGES = {
  loading: "Generating a connection note...",
  extractionError: "Couldn't read enough visible profile info to write a note yet. Try scrolling a bit and generating again.",
  generationError: "Couldn't generate a note right now. Try again."
};

function logDebug(label, ...args) {
  console.debug(`${CONTENT_LOG_PREFIX}[${label}]`, ...args);
}

function logInfo(label, ...args) {
  console.log(`${CONTENT_LOG_PREFIX}[${label}]`, ...args);
}

function logWarn(label, ...args) {
  console.warn(`${CONTENT_LOG_PREFIX}[${label}]`, ...args);
}

function logError(label, ...args) {
  console.error(`${CONTENT_LOG_PREFIX}[${label}]`, ...args);
}

function isProfileRoute(url = location.href, pathname = location.pathname) {
  return PROFILE_URL_RE.test(url) && PROFILE_PATH_RE.test(pathname);
}

function getSkipReason() {
  if (window.top !== window) return "iframe";
  if (!PROFILE_URL_RE.test(location.href)) return "non-profile";
  return "subpath";
}

function canGenerateFromProfile(profile) {
  if (typeof window.hasGenerationContext === "function") {
    return window.hasGenerationContext(profile);
  }

  return Boolean(
    profile?.headline ||
    profile?.heroText ||
    profile?.aboutText ||
    profile?.currentExperienceText
  );
}

function buildGenerationPayload(profile = {}) {
  return {
    name: profile.name || "",
    firstName: profile.firstName || "",
    headline: profile.headline || "",
    heroText: profile.heroText || "",
    aboutText: profile.aboutText || "",
    currentExperienceText: profile.currentExperienceText || "",
    educationText: profile.educationText || ""
  };
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const fallbackTextarea = document.createElement("textarea");
      fallbackTextarea.value = text;
      fallbackTextarea.style.position = "fixed";
      fallbackTextarea.style.opacity = "0";
      document.body.appendChild(fallbackTextarea);
      fallbackTextarea.select();
      document.execCommand("copy");
      document.body.removeChild(fallbackTextarea);
      return true;
    } catch {
      return false;
    }
  }
}

async function extractProfileForGeneration() {
  let profile = await window.extractProfileSmart();

  if (!canGenerateFromProfile(profile) && typeof window.ensureProfileSectionsReady === "function") {
    try {
      await window.ensureProfileSectionsReady();
    } catch (error) {
      logWarn("extract", "section ensure failed", error);
    }

    profile = await window.extractProfileSmart();
  }

  return canGenerateFromProfile(profile) ? profile : null;
}

async function requestGeneratedNote(payload) {
  return Promise.race([
    chrome.runtime.sendMessage({
      type: GENERATE_NOTE_MESSAGE,
      payload
    }),
    new Promise((resolve) => setTimeout(() => resolve({ error: "TIMEOUT" }), GENERATION_TIMEOUT_MS))
  ]);
}

function createChipButton() {
  const chip = document.createElement("button");
  chip.id = UI_IDS.chip;
  chip.type = "button";
  chip.textContent = "Note";
  chip.setAttribute("aria-expanded", "false");
  return chip;
}

function createPanelElement() {
  const panel = document.createElement("section");
  panel.id = UI_IDS.panel;
  panel.hidden = true;
  panel.dataset.state = PANEL_STATE.idle;
  panel.innerHTML = `
    <div class="cooper-note-panel__header">
      <strong>Connection note</strong>
    </div>

    <textarea
      id="${UI_IDS.draft}"
      readonly
      aria-label="Generated connection note"
      placeholder="Generate a note for this profile."
    ></textarea>

    <div id="cooper-note-actions">
      <button class="cooper-btn primary" id="${UI_IDS.generateButton}" type="button">Generate</button>
      <button class="cooper-btn" id="${UI_IDS.copyButton}" type="button" disabled>${PANEL_COPY_LABELS.default}</button>
    </div>
  `;

  return panel;
}

function removeMountedUi() {
  document.getElementById(UI_IDS.chip)?.remove();
  document.getElementById(UI_IDS.panel)?.remove();
}

function createNotePanelController() {
  removeMountedUi();

  const chip = createChipButton();
  const panel = createPanelElement();
  document.body.appendChild(chip);
  document.body.appendChild(panel);

  const draftEl = panel.querySelector(`#${UI_IDS.draft}`);
  const generateButton = panel.querySelector(`#${UI_IDS.generateButton}`);
  const copyButton = panel.querySelector(`#${UI_IDS.copyButton}`);

  let currentNote = "";
  let isGenerating = false;
  let hasQueuedGeneration = false;

  function setPanelState(state, text = "") {
    panel.dataset.state = state;
    draftEl.value = text;
    currentNote = state === PANEL_STATE.ready ? text : "";
    generateButton.disabled = state === PANEL_STATE.loading;
    generateButton.textContent = state === PANEL_STATE.loading ? "Generating..." : "Generate";
    copyButton.disabled = !currentNote;
  }

  function reset() {
    setPanelState(PANEL_STATE.idle);
    copyButton.textContent = PANEL_COPY_LABELS.default;
  }

  async function generate() {
    if (isGenerating) {
      hasQueuedGeneration = true;
      return;
    }

    isGenerating = true;
    setPanelState(PANEL_STATE.loading, PANEL_MESSAGES.loading);

    try {
      const profile = await extractProfileForGeneration();
      if (!profile) {
        setPanelState(PANEL_STATE.error, PANEL_MESSAGES.extractionError);
        return;
      }

      const payload = buildGenerationPayload(profile);
      logInfo("payload", payload);

      const response = await requestGeneratedNote(payload);
      if (response?.note) {
        setPanelState(PANEL_STATE.ready, response.note);
        return;
      }

      setPanelState(PANEL_STATE.error, response?.message || PANEL_MESSAGES.generationError);
    } catch (error) {
      logError("generate", error);
      setPanelState(PANEL_STATE.error, PANEL_MESSAGES.generationError);
    } finally {
      isGenerating = false;

      if (hasQueuedGeneration) {
        hasQueuedGeneration = false;
        setTimeout(() => generate(), 0);
      }
    }
  }

  async function handleCopy() {
    const note = currentNote.trim();
    if (!note) return;

    copyButton.disabled = true;
    const copied = await copyTextToClipboard(note);
    copyButton.textContent = copied ? PANEL_COPY_LABELS.success : PANEL_COPY_LABELS.error;

    setTimeout(() => {
      copyButton.textContent = PANEL_COPY_LABELS.default;
      copyButton.disabled = !currentNote;
    }, COPY_FEEDBACK_RESET_MS);
  }

  function togglePanel() {
    const shouldOpen = panel.hidden;
    panel.hidden = !shouldOpen;
    chip.setAttribute("aria-expanded", String(shouldOpen));
    chip.classList.toggle("is-open", shouldOpen);

    if (shouldOpen && !currentNote && !isGenerating) {
      generate();
    }
  }

  chip.addEventListener("click", togglePanel);
  generateButton.addEventListener("click", generate);
  copyButton.addEventListener("click", handleCopy);

  reset();

  return {
    destroy() {
      chip.remove();
      panel.remove();
    },
    generate,
    isOpen() {
      return !panel.hidden;
    },
    reset
  };
}

if (window.top !== window || !isProfileRoute()) {
  logDebug("skip", getSkipReason(), location.href);
} else {
  (function bootContentScript() {
    let panelController = null;
    let isBooting = false;
    let mountedPathname = "";
    let lastSkippedPathname = "";

    function teardown() {
      panelController?.destroy();
      panelController = null;
      removeMountedUi();
    }

    async function mountPanel() {
      if (isBooting) return;

      if (panelController) {
        if (mountedPathname !== location.pathname) {
          panelController.reset();
          mountedPathname = location.pathname;

          if (panelController.isOpen()) {
            await panelController.generate();
          }
        }

        return;
      }

      isBooting = true;

      try {
        logInfo("boot", location.href);
        panelController = createNotePanelController();
        mountedPathname = location.pathname;
      } catch (error) {
        logError("init", error);
      } finally {
        isBooting = false;
      }
    }

    async function ensureForCurrentRoute() {
      if (!isProfileRoute()) {
        if (panelController || document.getElementById(UI_IDS.chip)) {
          teardown();
        }

        mountedPathname = "";
        if (lastSkippedPathname !== location.pathname) {
          logDebug("skip", "subpath", location.pathname);
          lastSkippedPathname = location.pathname;
        }
        return;
      }

      lastSkippedPathname = "";
      await mountPanel();
    }

    ensureForCurrentRoute();
    setInterval(ensureForCurrentRoute, ROUTE_CHECK_INTERVAL_MS);
  })();
}
