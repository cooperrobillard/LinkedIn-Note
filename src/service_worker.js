const LOG_PREFIX = "[LN]";
const OPENAI_API_BASE = "https://api.openai.com/v1";
const OPENAI_MODEL = "gpt-4o-mini";
const DEFAULT_INTRO = "Hi, I'd like to connect.";
const MAX_NOTE_LENGTH = 220;
const MAX_RESPONSE_TOKENS = 90;
const RATE_LIMIT_WINDOW_MS = 250;
const RATE_LIMIT_RETRY_MS = 400;

const STORAGE_DEFAULTS = {
  apiKey: "",
  defaultIntro: ""
};

let lastRequestAt = 0;

console.log(`${LOG_PREFIX} service worker loaded`);

function logInfo(label, ...args) {
  console.log(`${LOG_PREFIX}[${label}]`, ...args);
}

function logError(label, ...args) {
  console.error(`${LOG_PREFIX}[${label}]`, ...args);
}

function cleanText(value = "") {
  return String(value || "")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanBlockText(value = "") {
  const seen = new Set();
  const lines = String(value || "")
    .replace(/\u00A0/g, " ")
    .split(/\n+/)
    .map((line) => cleanText(line))
    .filter(Boolean)
    .filter((line) => {
      const key = line.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  return lines.join("\n");
}

function blockLines(value = "") {
  return cleanBlockText(value)
    .split(/\n+/)
    .map((line) => cleanText(line))
    .filter(Boolean);
}

function normalizeIntro(intro = "") {
  const fallbackIntro = DEFAULT_INTRO.replace(/[.!?]+$/g, "");
  const baseIntro = cleanText(intro || DEFAULT_INTRO).replace(/[.!?]+$/g, "").trim() || fallbackIntro;
  return `${baseIntro}.`;
}

function clampNote(value = "", max = MAX_NOTE_LENGTH) {
  let text = cleanText(value);
  if (!text) return "";
  if (!/[.!?]$/.test(text)) text += ".";
  if (text.length <= max) return text;

  let trimmed = text.slice(0, max);
  const cutIndex = Math.max(trimmed.lastIndexOf(". "), trimmed.lastIndexOf(" "), trimmed.lastIndexOf(", "));
  if (cutIndex > Math.floor(max * 0.7)) trimmed = trimmed.slice(0, cutIndex);
  trimmed = trimmed.replace(/[,:;.!?\s-]+$/g, "").trim();
  return `${trimmed}.`;
}

function stripTrailingPunctuation(value = "") {
  return cleanText(value).replace(/[.!?]+$/g, "").trim();
}

function stripWrappingQuotes(value = "") {
  return value.replace(/^[`"'“”]+|[`"'“”]+$/g, "");
}

function stripLeadingLabel(value = "") {
  return value.replace(/^\s*(connection note|note)\s*:\s*/i, "");
}

function stripLeadingGreeting(value = "") {
  return value.replace(/^\s*(hi|hello|hey)\s+[^,]+,\s*/i, "");
}

function dedupePhrases(value = "") {
  return cleanText(value)
    .replace(/\b(connect)\b.*\b\1\b/gi, "$1")
    .replace(/\s+([,.;!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function normalizeComparisonToken(value = "") {
  return String(value || "")
    .replace(/[\u2018\u2019\u201B\u2032\u00B4`]/g, "'")
    .replace(/[\u201C\u201D]/g, "\"")
    .replace(/['"]/g, "")
    .toLowerCase()
    .trim();
}

function tokenizeForPrefixMatch(value = "") {
  const tokens = [];
  const pattern = /[\p{L}\p{N}'"\u2018\u2019\u201B\u2032\u00B4`]+/gu;

  for (const match of String(value || "").matchAll(pattern)) {
    const raw = match[0] || "";
    const normalized = normalizeComparisonToken(raw);
    if (!normalized) continue;

    const start = match.index ?? 0;
    tokens.push({
      normalized,
      end: start + raw.length
    });
  }

  return tokens;
}

function stripRepeatedIntroPrefix(value = "", intro = "") {
  const introTokens = tokenizeForPrefixMatch(stripTrailingPunctuation(intro));
  if (!introTokens.length) return cleanText(value);

  let remaining = cleanText(value);
  while (remaining) {
    const noteTokens = tokenizeForPrefixMatch(remaining);
    if (noteTokens.length < introTokens.length) break;

    const matchesIntro = introTokens.every((token, index) => noteTokens[index]?.normalized === token.normalized);
    if (!matchesIntro) break;

    const cutoff = noteTokens[introTokens.length - 1].end;
    remaining = remaining
      .slice(cutoff)
      .replace(/^[\s"'“”‘’`.,;:!?()[\]{}\-–—]+/, "")
      .trim();
  }

  return cleanText(remaining);
}

function normalizeGeneratedNote(raw = "", defaultIntro = "") {
  const intro = normalizeIntro(defaultIntro);
  let body = cleanText(stripLeadingGreeting(stripLeadingLabel(stripWrappingQuotes(raw))));
  body = stripRepeatedIntroPrefix(body, intro);

  if (body) body = body.replace(/^[a-z]/, (match) => match.toUpperCase());

  const note = body ? `${intro} ${body}` : intro;
  return clampNote(dedupePhrases(note));
}

function shortField(value = "", max = 160) {
  return cleanText(value).slice(0, max);
}

function shortBlock(value = "", max = 420) {
  const text = cleanBlockText(value);
  if (!text) return "";
  if (text.length <= max) return text;

  let trimmed = text.slice(0, max);
  const cutIndex = Math.max(trimmed.lastIndexOf("\n"), trimmed.lastIndexOf(". "), trimmed.lastIndexOf(" "));
  if (cutIndex > Math.floor(max * 0.6)) trimmed = trimmed.slice(0, cutIndex);
  return `${trimmed.trim()}…`;
}

function looksLikeMetaLine(line = "") {
  return /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|present|\d{4}|\d+\s*(?:yr|yrs?|year|years|mo|mos|month|months|wk|wks|week|weeks)|full[-\s]?time|part[-\s]?time|contract|internship|remote|hybrid)\b/i.test(line);
}

function normalizeMentionCandidate(line = "", max = 100) {
  let text = stripTrailingPunctuation(line)
    .replace(/^[•·\-]\s*/, "")
    .replace(/\s+[|•·]\s+/g, " ")
    .trim();

  if (!text || text.length < 4) return "";

  if (text.length > max) {
    let trimmed = text.slice(0, max);
    const cutIndex = Math.max(trimmed.lastIndexOf(", "), trimmed.lastIndexOf(" "), trimmed.lastIndexOf(" at "));
    if (cutIndex > Math.floor(max * 0.6)) trimmed = trimmed.slice(0, cutIndex);
    text = trimmed.trim();
  }

  return text;
}

function pickBestLine(block = "", { exclude = [] } = {}) {
  const excluded = new Set(exclude.map((value) => cleanText(value).toLowerCase()).filter(Boolean));
  const candidates = blockLines(block)
    .map((line) => normalizeMentionCandidate(line))
    .filter(Boolean)
    .filter((line) => !excluded.has(line.toLowerCase()));

  candidates.sort((left, right) => {
    const leftScore = (looksLikeMetaLine(left) ? 0 : 4) + (left.length >= 10 ? 2 : 0) + (left.length <= 90 ? 1 : 0);
    const rightScore = (looksLikeMetaLine(right) ? 0 : 4) + (right.length >= 10 ? 2 : 0) + (right.length <= 90 ? 1 : 0);
    return rightScore - leftScore;
  });

  return candidates[0] || "";
}

function pickContextSignal(payload = {}) {
  const headline = normalizeMentionCandidate(payload.headline, 110);
  const currentExperience = pickBestLine(payload.currentExperienceText, { exclude: [headline] });
  const about = pickBestLine(payload.aboutText, { exclude: [headline, currentExperience] });
  const hero = pickBestLine(payload.heroText, {
    exclude: [headline, currentExperience, about, payload.name]
  });
  const education = pickBestLine(payload.educationText, {
    exclude: [headline, currentExperience, about, hero]
  });

  if (currentExperience) return { kind: "experience", text: currentExperience };
  if (about) return { kind: "about", text: about };
  if (headline) return { kind: "headline", text: headline };
  if (hero) return { kind: "hero", text: hero };
  if (education) return { kind: "education", text: education };
  return { kind: "", text: "" };
}

function buildFallbackNote(defaultIntro = "", payload = {}) {
  const intro = normalizeIntro(defaultIntro);
  const signal = pickContextSignal(payload);

  if (!signal.text) {
    return clampNote(`${intro} Wanted to connect.`);
  }

  if (signal.kind === "headline") {
    return clampNote(`${intro} I was interested to see your background in ${signal.text} and wanted to connect.`);
  }

  if (/\bon\b/i.test(signal.text) && signal.text.length <= 100) {
    return clampNote(`${intro} Saw your work on ${signal.text} and wanted to connect.`);
  }

  if (/\b(?:at|@)\b/i.test(signal.text)) {
    return clampNote(`${intro} Saw your work as ${signal.text} and wanted to connect.`);
  }

  return clampNote(`${intro} Saw your work around ${signal.text} and wanted to connect.`);
}

function buildPromptMessages({ defaultIntro, payload }) {
  const intro = normalizeIntro(defaultIntro);
  const promptPayload = {
    name: shortField(payload.name, 80),
    firstName: shortField(payload.firstName, 40),
    headline: shortField(payload.headline, 220),
    heroText: shortBlock(payload.heroText, 380),
    aboutText: shortBlock(payload.aboutText, 520),
    currentExperienceText: shortBlock(payload.currentExperienceText, 420),
    educationText: shortBlock(payload.educationText, 220)
  };

  const systemPrompt = [
    "You write short LinkedIn connection notes.",
    `Start with this intro exactly: ${intro}`,
    `Return exactly one note as plain text under ${MAX_NOTE_LENGTH} characters.`,
    "Read the raw visible section text from the profile and infer one natural, specific detail to mention.",
    "Prefer the clearest human detail from current experience text, about text, headline, or hero text.",
    "Do not make rigid assumptions from institutions or organizations. A school, student group, or program is not automatically an employer.",
    "Do not mention random institutions unless the provided text clearly makes them the relevant detail.",
    "Do not invent details that are not clearly supported by the provided text.",
    "Keep it short, natural, conversational, and specific.",
    "Do not sound robotic, stiff, overly formal, or templated.",
    "Do not write filler like 'I noticed your profile' or 'your journey in the field'.",
    "Do not add multiple options, labels, quotes, emojis, hashtags, or meta commentary.",
    "Good body after the intro: \"Your work leading Mindsight caught my eye and I wanted to connect.\"",
    "Good body after the intro: \"I was interested to see your background in product design and wanted to connect.\"",
    "Good body after the intro: \"Saw your work at OpenAI on evals and wanted to connect.\""
  ].join("\n");

  return {
    system: systemPrompt,
    user: JSON.stringify(promptPayload, null, 2)
  };
}

function friendlyErrorMessage(error, status) {
  if (error === "NO_API_KEY") {
    return "Add your API key in Settings to generate notes.";
  }
  if (error === "INSUFFICIENT_QUOTA") {
    return "Your OpenAI billing or quota needs attention before notes can be generated.";
  }
  if (error === "OPENAI_HTTP_ERROR" && status === 401) {
    return "Your API key was rejected. Update it in Settings and try again.";
  }
  if (error === "OPENAI_HTTP_ERROR" && status === 429) {
    return "OpenAI rate limited the request. Try again in a moment.";
  }
  return "Couldn't generate a note right now. Try again.";
}

async function loadSettings() {
  const stored = await chrome.storage.sync.get(STORAGE_DEFAULTS);
  return {
    apiKey: cleanText(stored.apiKey),
    defaultIntro: cleanText(stored.defaultIntro || DEFAULT_INTRO) || DEFAULT_INTRO
  };
}

function normalizeIncomingPayload(payload = {}) {
  return {
    name: cleanText(payload.name),
    firstName: cleanText(payload.firstName),
    headline: cleanText(payload.headline),
    heroText: cleanBlockText(payload.heroText),
    aboutText: cleanBlockText(payload.aboutText),
    currentExperienceText: cleanBlockText(payload.currentExperienceText),
    educationText: cleanBlockText(payload.educationText)
  };
}

async function waitForRequestWindow() {
  const now = Date.now();
  const wait = Math.max(0, RATE_LIMIT_WINDOW_MS - (now - lastRequestAt));
  if (wait > 0) {
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  lastRequestAt = Date.now();
}

async function requestChatCompletion({ apiKey, systemPrompt, userPrompt }) {
  return fetch(`${OPENAI_API_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      n: 1,
      temperature: 0.45,
      top_p: 0.85,
      presence_penalty: 0,
      frequency_penalty: 0.1,
      max_tokens: MAX_RESPONSE_TOKENS
    })
  });
}

async function parseOpenAIError(response) {
  const rawText = await response.text().catch(() => "");
  let parsed = null;

  try {
    parsed = JSON.parse(rawText);
  } catch {}

  const status = response.status;
  const apiMessage = cleanText(parsed?.error?.message || rawText || "");
  const apiCode = cleanText(parsed?.error?.code || parsed?.error?.type || "");
  const isNoQuota = status === 429 && /insufficient_quota/i.test(`${apiMessage} ${apiCode}`);

  return {
    error: isNoQuota ? "INSUFFICIENT_QUOTA" : "OPENAI_HTTP_ERROR",
    status,
    apiMessage
  };
}

async function generateConnectionNote(payload) {
  await waitForRequestWindow();

  const { apiKey, defaultIntro } = await loadSettings();
  if (!apiKey) {
    return {
      error: "NO_API_KEY",
      message: friendlyErrorMessage("NO_API_KEY")
    };
  }

  const fallbackNote = buildFallbackNote(defaultIntro, payload);
  const { system, user } = buildPromptMessages({ defaultIntro, payload });

  let response = await requestChatCompletion({
    apiKey,
    systemPrompt: system,
    userPrompt: user
  });

  if (response.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_RETRY_MS));
    response = await requestChatCompletion({
      apiKey,
      systemPrompt: system,
      userPrompt: user
    });
  }

  if (!response.ok) {
    const errorResult = await parseOpenAIError(response);
    logError("http", errorResult.status, errorResult.apiMessage.slice(0, 240));
    return {
      error: errorResult.error,
      status: errorResult.status,
      message: friendlyErrorMessage(errorResult.error, errorResult.status)
    };
  }

  const data = await response.json();
  const rawNote = data?.choices?.[0]?.message?.content || "";
  const normalizedIntro = normalizeIntro(defaultIntro);
  let note = normalizeGeneratedNote(rawNote, defaultIntro);
  if (!note || note === normalizedIntro) {
    note = fallbackNote;
  }

  logInfo("note", note);
  return { note };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== "GENERATE_CONNECTION_NOTE") return;

  (async () => {
    try {
      const payload = normalizeIncomingPayload(msg.payload);
      logInfo("worker-payload", payload);
      sendResponse(await generateConnectionNote(payload));
    } catch (error) {
      logError("request", error);
      sendResponse({
        error: "REQUEST_FAILED",
        message: friendlyErrorMessage("REQUEST_FAILED")
      });
    }
  })();

  return true;
});
