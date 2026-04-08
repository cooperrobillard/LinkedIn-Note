const HEURISTICS_LOG_PREFIX = "[LN]";

const PROFILE_NAME_SELECTORS = [
  "h1.text-heading-xlarge",
  "h1[data-anonymize='person-name']",
  "div.pv-text-details__left-panel h1",
  "[data-view-name='profile-card'] h1",
  "main h1"
];

const HERO_CONTAINER_SELECTORS = [
  "[data-view-name='profile-card']",
  "main section.artdeco-card",
  "section.pv-top-card",
  "main section"
];

const HEADLINE_SELECTORS = [
  ".pv-text-details__left-panel .text-body-medium",
  "[data-view-name='profile-card'] .text-body-medium",
  "header .text-body-medium",
  "header .inline-show-more-text",
  "header [data-anonymize='headline']",
  "main .text-body-medium"
];

const SECTION_TEXT_SELECTORS = [
  ".inline-show-more-text span[aria-hidden='true']",
  ".inline-show-more-text",
  ".pv-shared-text-with-see-more span[aria-hidden='true']",
  ".pv-shared-text-with-see-more",
  "div[dir='ltr'] span[aria-hidden='true']",
  "div[dir='ltr']"
];

const SECTION_CARD_SELECTORS = [
  ":scope .pvs-list__outer-container > ul > li",
  ":scope .pvs-list > li",
  ":scope ul > li.artdeco-list__item",
  ":scope ul > li",
  ":scope .pvs-entity",
  ":scope article"
];

const SECTION_HEADING_PATTERNS = {
  about: /\babout\b/i,
  experience: /\bexperience\b/i,
  education: /\beducation\b/i
};

function logExtraction(scope, payload) {
  console.log(`${HEURISTICS_LOG_PREFIX}[${scope}]`, payload);
}

function cleanText(value = "") {
  return String(value || "")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function getText(node) {
  return cleanText(node ? (node.innerText || node.textContent || "") : "");
}

function query(selector, root = document) {
  try {
    return root.querySelector(selector);
  } catch {
    return null;
  }
}

function queryAll(selector, root = document) {
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

function findFirstTextMatch(selectors, root = document) {
  for (const selector of selectors) {
    const node = query(selector, root);
    if (node && getText(node)) return node;
  }
  return null;
}

function isVisible(node) {
  if (!node) return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function waitForAny(selectors, { timeout = 450, root = document } = {}) {
  const immediateMatch = findFirstTextMatch(selectors, root);
  if (immediateMatch) return Promise.resolve(immediateMatch);

  return new Promise((resolve) => {
    let settled = false;

    const finish = (node) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      resolve(node || null);
    };

    const observer = new MutationObserver(() => {
      const match = findFirstTextMatch(selectors, root);
      if (match) finish(match);
    });

    observer.observe(root, { subtree: true, childList: true });
    setTimeout(() => finish(findFirstTextMatch(selectors, root)), timeout);
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function uniqueLines(lines = []) {
  const seen = new Set();
  const output = [];

  for (const rawLine of lines) {
    const line = cleanText(rawLine);
    if (!line) continue;

    const key = line.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    output.push(line);
  }

  return output;
}

function splitTextLines(nodeOrText) {
  const rawText = typeof nodeOrText === "string"
    ? nodeOrText
    : (nodeOrText?.innerText || nodeOrText?.textContent || "");

  return uniqueLines(String(rawText || "").split(/\n+/));
}

function extractFirstName(fullName = "") {
  const sanitizedName = cleanText(fullName).replace(/[^\p{L}\p{M}\-'. ]/gu, "");
  return (sanitizedName.split(" ")[0] || "")
    .replace(/^[^A-Za-z\p{L}\p{M}]+|[^A-Za-z\p{L}\p{M}]+$/gu, "");
}

function hasLetters(value = "") {
  return /[A-Za-z]/.test(value);
}

function isMalformedFragment(line = "") {
  const text = cleanText(line);
  if (!text) return true;
  if (!hasLetters(text) && !/\d{4}/.test(text)) return true;
  if (/^[^\p{L}\p{N}]+$/u.test(text)) return true;
  if (/^\d+(?:st|nd|rd|th)\+?$/i.test(text)) return true;
  return false;
}

function isUiChromeLine(line = "") {
  const text = cleanText(line).toLowerCase();
  if (!text) return true;
  if (/^(see more|show more|show all|see all|more|less|follow|message|connect|pending|shared by|activity|posts|reposts|articles|open to work|open to|contact info|send message|save to pdf)$/i.test(text)) return true;
  if (/^\d+\+?\s+(connection|connections|follower|followers)$/i.test(text)) return true;
  if (/^(mutual connections?|people also viewed|people you may know)$/i.test(text)) return true;
  return false;
}

function cleanVisibleLines(lines = [], { exclude = [], stripHeroChrome = false } = {}) {
  const excluded = new Set(exclude.map((value) => cleanText(value).toLowerCase()).filter(Boolean));

  return uniqueLines(lines).filter((line) => {
    if (excluded.has(line.toLowerCase())) return false;
    if (isMalformedFragment(line)) return false;
    if (isUiChromeLine(line)) return false;
    if (stripHeroChrome && /\b(open to work|500\+|followers?|connections?|talks about)\b/i.test(line)) return false;
    return true;
  });
}

function joinCleanLines(lines = [], maxLines = 6) {
  return cleanVisibleLines(lines).slice(0, maxLines).join("\n");
}

function truncateForLog(value = "", max = 320) {
  const text = cleanText(value);
  if (!text) return "";
  return text.length <= max ? text : `${text.slice(0, max).trim()}…`;
}

function hasGenerationContext(profile = {}) {
  return Boolean(
    cleanText(profile.headline) ||
    cleanText(profile.heroText) ||
    cleanText(profile.aboutText) ||
    cleanText(profile.currentExperienceText)
  );
}

function getSectionHeadingText(section) {
  return getText(query("h2, h3, .pvs-header__title, .artdeco-card__header, .pvs-header__container h2", section));
}

function findSectionByHeading(pattern, root = document) {
  return queryAll("section", root).find((section) => pattern.test(getSectionHeadingText(section))) || null;
}

function findAboutSection(root = document) {
  return findSectionByHeading(SECTION_HEADING_PATTERNS.about, root);
}

function findExperienceSection(root = document) {
  return findSectionByHeading(SECTION_HEADING_PATTERNS.experience, root);
}

function findEducationSection(root = document) {
  return findSectionByHeading(SECTION_HEADING_PATTERNS.education, root);
}

function findProfileName(root = document) {
  const matchedNode = findFirstTextMatch(PROFILE_NAME_SELECTORS, root);
  if (matchedNode) return getText(matchedNode);

  return queryAll("header h1, main h1, h1", root)
    .map((node) => getText(node))
    .find(Boolean) || "";
}

function findHeroContainer(root = document) {
  const profileNameNode = findFirstTextMatch(PROFILE_NAME_SELECTORS, root);
  if (profileNameNode) {
    const anchoredContainer = profileNameNode.closest("[data-view-name='profile-card']")
      || profileNameNode.closest("section.artdeco-card")
      || profileNameNode.closest("section");

    if (anchoredContainer) return anchoredContainer;
  }

  return findFirstTextMatch(HERO_CONTAINER_SELECTORS, root) || root;
}

function getMetaFallback(root = document) {
  const doc = root?.ownerDocument || document;
  return {
    ogDescription: cleanText(doc.querySelector('meta[name="description"]')?.content || "")
  };
}

function findHeadlineText(root = document) {
  const headlineNode = findFirstTextMatch(HEADLINE_SELECTORS, root);
  if (headlineNode) return cleanText(getText(headlineNode));
  return cleanText(getMetaFallback(root).ogDescription);
}

function extractHeroText(heroContainer, { name = "", headline = "" } = {}) {
  const heroLines = cleanVisibleLines(splitTextLines(heroContainer), {
    exclude: [name],
    stripHeroChrome: true
  }).filter((line) => line !== headline);

  return heroLines.slice(0, 5).join("\n");
}

function extractHeroSection(root = document) {
  const heroContainer = findHeroContainer(root);
  const name = findProfileName(root) || cleanText(document.title.replace(/\s*\|\s*LinkedIn.*$/i, ""));
  const firstName = extractFirstName(name);
  const headline = findHeadlineText(heroContainer);
  const heroText = extractHeroText(heroContainer, { name, headline });

  const heroSection = {
    name,
    firstName,
    headline,
    heroText
  };

  logExtraction("hero", {
    headline: truncateForLog(heroSection.headline, 180),
    heroText: truncateForLog(heroSection.heroText, 260)
  });

  return heroSection;
}

function getSectionBodyLines(section, { excludeHeading = true, maxLines = 6 } = {}) {
  if (!section) return [];

  const preferredTextNode = findFirstTextMatch(SECTION_TEXT_SELECTORS, section);
  const sourceLines = preferredTextNode ? splitTextLines(preferredTextNode) : splitTextLines(section);
  const cleanedLines = cleanVisibleLines(sourceLines, {
    exclude: excludeHeading ? [getSectionHeadingText(section)] : []
  });

  return cleanedLines.slice(0, maxLines);
}

function scoreSectionCard(card) {
  const cardLines = cleanVisibleLines(splitTextLines(card));
  let score = 0;

  if (isVisible(card)) score += 2;
  if (cardLines.length >= 2) score += 3;
  if (cardLines.length >= 4) score += 2;
  if (getText(card).length >= 40) score += 2;
  if (query("a[href*='/company/'], a[href*='/school/'], .inline-show-more-text", card)) score += 1;

  return score;
}

function findBestSectionCard(section) {
  if (!section) return null;

  const candidateCards = SECTION_CARD_SELECTORS
    .flatMap((selector) => queryAll(selector, section))
    .filter((card) => isVisible(card))
    .filter((card) => cleanVisibleLines(splitTextLines(card)).length >= 2)
    .filter((card) => getText(card).length >= 30);

  if (!candidateCards.length) return null;

  const prunedCandidates = candidateCards.filter((candidate) => {
    return !candidateCards.some((other) => (
      other !== candidate &&
      candidate.contains(other) &&
      scoreSectionCard(other) > scoreSectionCard(candidate)
    ));
  });

  return prunedCandidates.sort((left, right) => scoreSectionCard(right) - scoreSectionCard(left))[0] || null;
}

function extractSectionCardText(card, { maxLines = 7 } = {}) {
  return joinCleanLines(cleanVisibleLines(splitTextLines(card)), maxLines);
}

function extractAboutSectionText(section) {
  return joinCleanLines(getSectionBodyLines(section, { maxLines: 6 }), 6);
}

function extractExperienceSection(section) {
  const card = findBestSectionCard(section);
  const currentExperienceText = card ? extractSectionCardText(card, { maxLines: 7 }) : "";

  const experienceSection = {
    sectionFound: Boolean(section),
    cardFound: Boolean(card),
    currentExperienceText
  };

  logExtraction("experience", {
    sectionFound: experienceSection.sectionFound ? "yes" : "no",
    cardFound: experienceSection.cardFound ? "yes" : "no",
    currentExperienceText: truncateForLog(experienceSection.currentExperienceText, 260)
  });

  return experienceSection;
}

function extractEducationSectionText(section) {
  const card = findBestSectionCard(section);
  if (card) return extractSectionCardText(card, { maxLines: 5 });
  return joinCleanLines(getSectionBodyLines(section, { maxLines: 5 }), 5);
}

function buildProfileSections(root = document) {
  const heroSection = extractHeroSection(root);
  const aboutText = extractAboutSectionText(findAboutSection(root));
  const experienceSection = extractExperienceSection(findExperienceSection(root));
  const educationText = extractEducationSectionText(findEducationSection(root));

  const profile = {
    name: heroSection.name,
    firstName: heroSection.firstName,
    headline: heroSection.headline,
    heroText: heroSection.heroText,
    aboutText,
    currentExperienceText: experienceSection.currentExperienceText,
    educationText
  };

  logExtraction("profile", {
    headline: truncateForLog(profile.headline, 180),
    heroText: truncateForLog(profile.heroText, 260),
    aboutText: truncateForLog(profile.aboutText, 260),
    currentExperienceText: truncateForLog(profile.currentExperienceText, 260),
    educationText: truncateForLog(profile.educationText, 220)
  });

  return profile;
}

function findExpandableSectionButton(section) {
  if (!section) return null;

  return queryAll("button", section).find((button) => {
    const buttonText = `${getText(button)} ${cleanText(button.getAttribute("aria-label") || "")}`.toLowerCase();
    return buttonText && /(show|see)\s+(more|all)/i.test(buttonText);
  }) || null;
}

// LinkedIn often mounts the hero card immediately and lazy-renders lower sections.
// This keeps the retry path small: one wait, one short scroll, one local expand click.
async function ensureProfileSectionsReady(root = document) {
  await waitForAny([...PROFILE_NAME_SELECTORS, ...HEADLINE_SELECTORS, "section"], { timeout: 350, root });

  let aboutSection = findAboutSection(root);
  let experienceSection = findExperienceSection(root);

  if (!aboutSection && !experienceSection) {
    window.scrollBy(0, Math.min(window.innerHeight * 0.35, 320));
    await delay(160);
    aboutSection = findAboutSection(root);
    experienceSection = findExperienceSection(root);
  }

  const expandButton = findExpandableSectionButton(aboutSection) || findExpandableSectionButton(experienceSection);
  if (expandButton) {
    expandButton.click();
    await delay(180);
  }

  return Boolean(findProfileName(root) || findHeadlineText(root) || aboutSection || experienceSection);
}

async function extractProfileSmart() {
  return buildProfileSections(document);
}

if (typeof window !== "undefined") {
  window.extractProfileSmart = extractProfileSmart;
  window.ensureProfileSectionsReady = ensureProfileSectionsReady;
  window.hasGenerationContext = hasGenerationContext;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    extractFirstName,
    extractProfileSmart,
    ensureProfileSectionsReady,
    hasGenerationContext,
    waitForAny
  };
}
