/* ============================================================
   BRAND CONFIG — rename the whole tool here in 1 minute.
   Every user-visible brand string lives in this file only.
   (manifest.json name/description must be edited by hand too,
   Chrome does not allow JS in the manifest.)
   ============================================================ */
(function (root) {
  "use strict";
  var CONFIG = {
    brand: "TeePublic Automation",          // <-- rename here
    brandShort: "TPA",                      // panel badge / log prefix
    version: "1.3.1",
    tagline: "Bulk upload designs to TeePublic — 100% local, unlimited, no subscription.",

    // TeePublic upload page. If TeePublic changes the URL, edit here
    // or change it in Settings inside the dashboard.
    defaultUploadUrl: "https://www.teepublic.com/designs/new",
    // Research search page ({q} = keyword). Best-effort; editable in Settings.
    defaultSearchUrlTemplate: "https://www.teepublic.com/t-shirts?query={q}",
    defaultMaxRetries: 2,        // auto-retry pre-publish failures only (0-3)

    // Gemini (BYOK — Med's own key, stored only in chrome.storage.local)
    defaultGeminiModel: "gemini-2.5-flash",
    // Gemini IMAGE model (Design Generator). NOTE: Gemini image models have
    // NO free tier — the key's Google project needs billing enabled.
    defaultGeminiImageModel: "gemini-nano-banana-2.1",
    // OpenAI + Grok (xAI) image models (Design Generator, BYOK, paid per image)
    defaultOpenAiImageModel: "gpt-image-2.6-flare",
    openAiImagesEndpoint: "https://api.openai.com/v1/images/generations",
    openAiEditsEndpoint: "https://api.openai.com/v1/images/edits",
    defaultGrokImageModel: "grok-imagine-image-2.0",
    grokImagesEndpoint: "https://api.x.ai/v1/images/generations",
    grokEditsEndpoint: "https://api.x.ai/v1/images/edits",
    // Listing (title/tags/description) chat models — same BYOK keys as above.
    // Editable in Settings; providers rename models often.
    defaultOpenAiChatModel: "gpt-4o-mini",
    openAiChatEndpoint: "https://api.openai.com/v1/chat/completions",
    defaultGrokChatModel: "grok-4",
    grokChatEndpoint: "https://api.x.ai/v1/chat/completions",
    geminiEndpoint: "https://generativelanguage.googleapis.com/v1beta/models/",

    // Queue defaults
    defaultDelaySeconds: 60,     // pause between designs
    minDelaySeconds: 20,         // never go below this
    delayJitterRatio: 0.3,       // ±30% random jitter
    defaultDailyCapWarn: 25,     // TeePublic ~25/24h apprentice, ~50 artisan

    // TeePublic listing limits (documented by bulk-upload tools)
    limits: {
      mainTagMaxChars: 39,
      maxSecondaryTags: 15,
      descriptionMaxChars: 750,
      titleMaxChars: 120
    },

    // Default listing helpers (editable in the dashboard)
    defaultTags: "funny, gift, retro, vintage, humor",
    defaultDescriptionTemplate:
      "{title}. A fun design for anyone who loves it — great on t-shirts, hoodies, stickers, mugs and more. Perfect gift idea for birthdays, holidays or just because.",

    // Dashboard <-> extension bridge protocol (window.postMessage)
    bridgeNamespace: "tpa-bridge",
    bridgeVersion: 1,
    // Where Med hosts the dashboard (set after Netlify deploy; popup setting overrides)
    defaultDashboardUrl: "",

    storageKeys: {
      designs: "tpa_designs",
      settings: "tpa_settings",
      queue: "tpa_queue",
      stats: "tpa_stats",
      research: "tpa_research",
      profiles: "tpa_profiles"
    }
  };
  root.TPA_CONFIG = CONFIG;
  if (typeof module !== "undefined" && module.exports) module.exports = CONFIG;
})(typeof self !== "undefined" ? self : this);
