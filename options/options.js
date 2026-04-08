const DEFAULT_INTRO = "Hi, I'm Cooper, Boston College ’27, Engineering.";

const SETTINGS_DEFAULTS = {
  apiKey: "",
  defaultIntro: "",
  identityLine: ""
};

const LEGACY_STORAGE_KEYS = [
  "apiBase",
  "model",
  "identityLine",
  "companyInterestTemplate",
  "tone",
  "includeCompany",
  "userGuidance"
];

function resolveStoredIntro(settings = {}) {
  return (settings.defaultIntro || settings.identityLine || DEFAULT_INTRO).trim();
}

function createStatusController(statusEl) {
  let timerId = null;

  return {
    show(message) {
      statusEl.textContent = message;
      clearTimeout(timerId);
      timerId = setTimeout(() => {
        statusEl.textContent = "";
      }, 1500);
    }
  };
}

(async function initOptionsPage() {
  const form = document.getElementById("settings-form");
  const apiKeyInput = document.getElementById("api-key");
  const defaultIntroInput = document.getElementById("default-intro");
  const saveButton = document.getElementById("save-button");
  const statusEl = document.getElementById("status");

  const status = createStatusController(statusEl);
  const storedSettings = await chrome.storage.sync.get(SETTINGS_DEFAULTS);

  defaultIntroInput.placeholder = DEFAULT_INTRO;
  apiKeyInput.value = storedSettings.apiKey || "";
  defaultIntroInput.value = resolveStoredIntro(storedSettings);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    saveButton.disabled = true;

    try {
      await chrome.storage.sync.set({
        apiKey: apiKeyInput.value.trim(),
        defaultIntro: defaultIntroInput.value.trim() || DEFAULT_INTRO
      });

      await chrome.storage.sync.remove(LEGACY_STORAGE_KEYS);
      status.show("Saved");
    } finally {
      saveButton.disabled = false;
    }
  });
})();
