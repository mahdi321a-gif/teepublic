/* Pure logic shared by dashboard, content script, background and Node tests.
   No DOM, no chrome.* APIs in this file. UMD-ish: window/self/module. */
(function (root) {
  "use strict";
  var CONFIG = root.TPA_CONFIG || (typeof require !== "undefined" ? require("./config.js") : null);
  var LIMITS = (CONFIG && CONFIG.limits) || { mainTagMaxChars: 39, maxSecondaryTags: 15, descriptionMaxChars: 750, titleMaxChars: 120 };

  /* ---------- text helpers ---------- */
  function stripDiacritics(s) {
    return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "");
  }
  function normalize(s) {
    return stripDiacritics(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  }
  function titleCase(s) {
    return String(s || "").replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- filename -> metadata (no AI) ---------- */
  var STOP = { png: 1, jpg: 1, jpeg: 1, final: 1, copy: 1, design: 1, transparent: 1, print: 1, ready: 1, file: 1, img: 1, image: 1, new: 1, v1: 1, v2: 1, v3: 1, "4500x5400": 1, "5000x5500": 1, "3000x3000": 1 };
  function wordsFromFilename(filename) {
    var base = String(filename || "").replace(/\.[a-z0-9]+$/i, "");
    base = base.replace(/([a-z])([A-Z])/g, "$1 $2");           // camelCase
    var words = normalize(base).split(" ").filter(function (w) {
      return w && !STOP[w] && !/^\d+$/.test(w) && !/^\d+x\d+$/.test(w);
    });
    return words;
  }
  function metadataFromFilename(filename, defaults) {
    defaults = defaults || {};
    var words = wordsFromFilename(filename);
    if (!words.length) words = ["funny", "design"];
    var title = titleCase(words.join(" ")).slice(0, LIMITS.titleMaxChars);
    var mainTag = words.slice(0, 3).join(" ").slice(0, LIMITS.mainTagMaxChars).trim();
    var tagWords = words.slice();
    // add 2-word phrases from the filename as tags too
    for (var i = 0; i + 1 < words.length && i < 4; i++) tagWords.push(words[i] + " " + words[i + 1]);
    var defaultTags = splitTags(defaults.defaultTags || "");
    var tags = dedupeTags(tagWords.concat(defaultTags), mainTag);
    var template = defaults.descriptionTemplate || "{title}.";
    var description = template.replace(/\{title\}/g, title).slice(0, LIMITS.descriptionMaxChars);
    return { title: title, mainTag: mainTag, tags: tags, description: description };
  }

  /* ---------- tags ---------- */
  function splitTags(input) {
    if (Array.isArray(input)) return input.map(function (t) { return String(t).trim(); }).filter(Boolean);
    return String(input || "").split(/[,;|]/).map(function (t) { return t.trim(); }).filter(Boolean);
  }
  function dedupeTags(tags, mainTag) {
    var seen = {}, out = [];
    var mainNorm = normalize(mainTag || "");
    splitTags(tags).forEach(function (t) {
      var clean = t.replace(/\s+/g, " ").trim().toLowerCase();
      var n = normalize(clean);
      if (!n || seen[n] || n === mainNorm) return;
      seen[n] = 1;
      out.push(clean.slice(0, 50));
    });
    return out.slice(0, LIMITS.maxSecondaryTags);
  }
  var PRODUCTS = [
    { key: "tshirt", label: "T-Shirt", aliases: ["t shirt", "tshirt", "tee", "classic t shirt"] },
    { key: "hoodie", label: "Hoodie", aliases: ["hoodie", "pullover hoodie"] },
    { key: "tank", label: "Tank", aliases: ["tank", "tank top"] },
    { key: "crewneck", label: "Crewneck", aliases: ["crewneck", "crewneck sweatshirt", "sweatshirt"] },
    { key: "longSleeve", label: "Long Sleeve", aliases: ["long sleeve", "long sleeve t shirt"] },
    { key: "baseballTee", label: "Baseball Tee", aliases: ["baseball tee", "baseball t shirt", "raglan"] },
    { key: "kids", label: "Kids", aliases: ["kids", "kids t shirt", "youth"] },
    { key: "kidsHoodie", label: "Kids Hoodie", aliases: ["kids hoodie", "youth hoodie"] },
    { key: "kidsLongSleeve", label: "Kids Long Sleeve", aliases: ["kids long sleeve", "youth long sleeve"] }
  ];
  var DEFAULT_COLORS = ["auto", "Black", "White", "Navy", "Heather Grey", "Red", "Forest"];
  function normalizeProducts(input) {
    var out = {};
    PRODUCTS.forEach(function (p) { out[p.key] = !input || input[p.key] !== false; });
    return out;
  }
  function normalizeDefaultColor(v) {
    if (!v) return "auto";
    var found = DEFAULT_COLORS.filter(function (c) { return normalize(c) === normalize(v); })[0];
    return found || "auto";
  }
  function clampDesign(d) {
    d = d || {};
    var mainTag = String(d.mainTag || "").trim().slice(0, LIMITS.mainTagMaxChars).trim();
    return {
      title: String(d.title || "").trim().slice(0, LIMITS.titleMaxChars),
      mainTag: mainTag,
      tags: dedupeTags(d.tags || [], mainTag),
      description: String(d.description || "").trim().slice(0, LIMITS.descriptionMaxChars),
      mature: d.mature === true || d.mature === "yes",
      colorMode: ["dark", "light", "any"].indexOf(d.colorMode) >= 0 ? d.colorMode : "any",
      products: normalizeProducts(d.products),
      defaultColor: normalizeDefaultColor(d.defaultColor)
    };
  }
  function validateDesign(d) {
    var problems = [];
    if (!String(d.title || "").trim()) problems.push("missing title");
    if (!String(d.mainTag || "").trim()) problems.push("missing main tag");
    if (!splitTags(d.tags || []).length) problems.push("missing tags");
    if (!String(d.description || "").trim()) problems.push("missing description");
    return problems;
  }

  /* ---------- trademark helper (NOT a legal guarantee) ---------- */
  var RISKY_TERMS = [
    // brands / companies
    "nike", "adidas", "puma", "reebok", "gucci", "louis vuitton", "chanel", "prada", "supreme",
    "coca cola", "pepsi", "mcdonald", "starbucks", "apple", "iphone", "samsung", "google",
    "microsoft", "amazon", "netflix", "spotify", "youtube", "tiktok", "instagram", "facebook",
    "lego", "barbie", "hot wheels", "playboy", "rolling stones", "harley davidson", "jeep",
    "ford", "chevrolet", "toyota", "bmw", "mercedes", "ferrari", "porsche", "disney", "pixar",
    // franchises / characters
    "mickey mouse", "minnie mouse", "donald duck", "goofy", "winnie the pooh", "frozen", "elsa",
    "moana", "toy story", "buzz lightyear", "star wars", "darth vader", "yoda", "mandalorian",
    "baby yoda", "grogu", "marvel", "avengers", "spider man", "spiderman", "iron man", "hulk",
    "thor", "captain america", "black panther", "deadpool", "wolverine", "x men", "dc comics",
    "batman", "superman", "wonder woman", "joker", "harley quinn", "harry potter", "hogwarts",
    "hermione", "pokemon", "pikachu", "charizard", "nintendo", "mario", "luigi", "zelda",
    "sonic", "minecraft", "fortnite", "roblox", "among us", "five nights at freddy", "fnaf",
    "hello kitty", "sanrio", "peppa pig", "paw patrol", "bluey", "cocomelon", "spongebob",
    "patrick star", "scooby doo", "tom and jerry", "looney tunes", "bugs bunny", "snoopy",
    "peanuts", "grinch", "dr seuss", "cat in the hat", "sesame street", "elmo", "cookie monster",
    "simpsons", "homer simpson", "rick and morty", "south park", "family guy", "naruto",
    "dragon ball", "goku", "one piece", "luffy", "demon slayer", "attack on titan", "jujutsu kaisen",
    "sailor moon", "studio ghibli", "totoro", "stranger things", "wednesday addams", "addams family",
    "squid game", "game of thrones", "the office", "friends tv", "breaking bad", "peaky blinders",
    "john wick", "james bond", "007", "transformers", "optimus prime", "jurassic park",
    "ghostbusters", "back to the future", "top gun", "rocky", "rambo", "terminator", "alien movie",
    "predator movie", "halloween movie", "michael myers", "freddy krueger", "jason voorhees",
    "chucky", "it clown", "pennywise", "scream movie", "hocus pocus", "nightmare before christmas",
    "jack skellington", "corpse bride", "shrek", "minions", "despicable me", "kung fu panda",
    "how to train your dragon", "the lion king", "simba", "aladdin", "the little mermaid",
    "beauty and the beast", "cinderella", "snow white", "sleeping beauty", "rapunzel", "tangled",
    "encanto", "coco movie", "inside out", "finding nemo", "dory", "cars movie", "lightning mcqueen",
    "incredibles", "ratatouille", "wall e", "up movie", "brave movie", "tinker bell", "peter pan",
    // sports
    "nfl", "nba", "mlb", "nhl", "fifa", "world cup", "olympics", "super bowl", "champions league",
    "premier league", "real madrid", "barcelona fc", "manchester united", "liverpool fc",
    "new york yankees", "dallas cowboys", "los angeles lakers", "golden state warriors",
    "kansas city chiefs", "tom brady", "lebron james", "michael jordan", "air jordan",
    "cristiano ronaldo", "lionel messi", "neymar", "kylian mbappe",
    // music / celebs
    "taylor swift", "beyonce", "rihanna", "drake rapper", "eminem", "kanye", "billie eilish",
    "ariana grande", "justin bieber", "selena gomez", "ed sheeran", "bruno mars", "the weeknd",
    "bts band", "blackpink", "beatles", "queen band", "ac dc", "metallica", "nirvana band",
    "pink floyd", "led zeppelin", "bob marley", "elvis presley", "michael jackson", "madonna",
    "harry styles", "one direction", "coldplay", "imagine dragons", "maroon 5", "dua lipa",
    "olivia rodrigo", "sabrina carpenter", "charli xcx", "travis scott", "kendrick lamar",
    // other risky phrases
    "just do it", "hakuna matata", "may the force", "i am groot", "baby shark", "santa claus",
    "easter bunny", "tooth fairy", "grumpy cat", "doge", "pepe frog", "winnie", "tigger",
    "eeyore", "piglet", "stitch", "lilo and stitch", "angel stitch", "kuromi", "my melody",
    "cinnamoroll", "pompompurin", "keroppi", "badtz maru", "gudetama", "aggretsuko",
    "care bears", "my little pony", "transformers prime", "power rangers", "ninja turtles",
    "teenage mutant", "ghost rider", "venom", "carnage", "thanos", "loki", "doctor strange",
    "scarlet witch", "wanda maximoff", "ant man", "guardians of the galaxy", "rocket raccoon",
    "baby groot", "captain marvel", "black widow", "hawkeye", "falcon", "winter soldier"
  ];
  function trademarkScan(design, customBanned) {
    var hay = " " + normalize([design.title, design.mainTag, splitTags(design.tags).join(" "), design.description].join(" ")) + " ";
    var terms = RISKY_TERMS.concat(splitTags(customBanned || "").map(normalize).filter(Boolean));
    var hits = [];
    terms.forEach(function (term) {
      var n = normalize(term);
      if (n && hay.indexOf(" " + n + " ") >= 0 && hits.indexOf(term) < 0) hits.push(term);
    });
    return hits;
  }

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    var rows = [], row = [], cell = "", inQuotes = false, i, c;
    text = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    for (i = 0; i < text.length; i++) {
      c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
        } else cell += c;
      } else if (c === '"') inQuotes = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ""; }); });
  }
  function csvEscape(v) {
    v = String(v == null ? "" : v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function buildCSV(rows) {
    return rows.map(function (r) { return r.map(csvEscape).join(","); }).join("\n") + "\n";
  }
  function designsToCSV(designs) {
    var rows = [["filename", "title", "description", "main_tag", "tags", "mature", "color_mode", "status"]];
    (designs || []).forEach(function (d) {
      rows.push([d.filename || "", d.title || "", d.description || "", d.mainTag || "",
        splitTags(d.tags).join("|"), d.mature ? "yes" : "no", d.colorMode || "any", d.status || "draft"]);
    });
    return buildCSV(rows);
  }
  function parseDesignsCSV(text) {
    var rows = parseCSV(text);
    if (!rows.length) return [];
    var header = rows[0].map(function (h) { return normalize(h).replace(/ /g, "_"); });
    var idx = {};
    header.forEach(function (h, i) { idx[h] = i; });
    if (idx.filename == null && idx.file == null && idx.title == null) {
      // no header: assume filename,title,description,main_tag,tags
      idx = { filename: 0, title: 1, description: 2, main_tag: 3, tags: 4 };
    } else {
      rows = rows.slice(1);
    }
    function get(r, names) {
      for (var k = 0; k < names.length; k++) if (idx[names[k]] != null) return String(r[idx[names[k]]] || "").trim();
      return "";
    }
    return rows.map(function (r) {
      var tagsRaw = get(r, ["tags", "secondary_tags", "keywords"]);
      return {
        filename: get(r, ["filename", "file", "image"]),
        title: get(r, ["title", "name"]),
        description: get(r, ["description", "desc"]),
        mainTag: get(r, ["main_tag", "maintag", "primary_tag"]),
        tags: tagsRaw ? tagsRaw.split(/[|;]/).map(function (t) { return t.trim(); }).filter(Boolean) : [],
        mature: /^(yes|true|1)$/i.test(get(r, ["mature", "mature_content"])),
        colorMode: (get(r, ["color_mode", "color"]) || "any").toLowerCase()
      };
    }).filter(function (d) { return d.filename || d.title; });
  }

  /* ---------- Gemini response parsing ---------- */
  function parseGeminiJSON(text) {
    if (!text) throw new Error("Empty AI response");
    var s = String(text).trim();
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    var start = s.indexOf("{"), end = s.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("AI did not return JSON");
    var obj = JSON.parse(s.slice(start, end + 1));
    var parsed = clampDesign({
      title: obj.title || obj.name || "",
      mainTag: obj.mainTag || obj.main_tag || obj.primaryTag || "",
      tags: obj.tags || obj.secondaryTags || obj.keywords || [],
      description: obj.description || "",
      mature: obj.mature,
      colorMode: obj.colorMode || obj.color_mode
    });
    // Missing mature -> undefined, so the dashboard keeps the manual value.
    parsed.mature = typeof obj.mature === "boolean" ? obj.mature
      : (obj.mature === "yes" ? true : (obj.mature === "no" ? false : undefined));
    parsed.matureFromAi = parsed.mature !== undefined;
    return parsed;
  }
  function buildGeminiPrompt(filename, niche, hasImage) {
    return [
      "You write TeePublic print-on-demand listings. Return ONLY strict JSON, no markdown, no explanation:",
      '{"title":"...","mainTag":"...","tags":["..."],"description":"...","mature":false}',
      "Rules: title max 80 chars, descriptive, no brand names, no trademarked phrases, no keyword stuffing.",
      "mainTag: the ONE phrase a shopper would search, max 39 chars, lowercase.",
      "tags: 10-15 short lowercase tags (style, subject, audience, occasion), no duplicates, do not repeat mainTag.",
      "description: 2-3 natural sentences, max 600 chars, mention gift occasions, no brand names.",
      "mature: true only if the design clearly contains adult language, sexual content, drugs/alcohol focus or graphic violence; otherwise false.",
      hasImage ? "Look at the attached design image and describe what is actually in it." :
        "The design file is named: " + filename + " — infer the subject from the filename.",
      niche ? "Niche / keyword hint from the seller: " + niche : ""
    ].filter(Boolean).join("\n");
  }

  /* ---------- queue helpers ---------- */
  function jitterDelay(baseSeconds, ratio, rand) {
    ratio = ratio == null ? 0.3 : ratio;
    rand = rand || Math.random;
    var min = (CONFIG && CONFIG.minDelaySeconds) || 20;
    var jittered = baseSeconds * (1 + (rand() * 2 - 1) * ratio);
    return Math.max(min, Math.round(jittered));
  }
  function nextReadyDesign(designs, opts) {
    opts = opts || {};
    for (var i = 0; i < (designs || []).length; i++) {
      var d = designs[i];
      if (d.status !== "ready" && d.status !== "queued") continue;
      if (d.trademarkFlags && d.trademarkFlags.length && !opts.includeFlagged) continue;
      if (validateDesign(d).length) continue;
      return d;
    }
    return null;
  }
  function todayKey(date) {
    var d = date || new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function uid() {
    return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- Design Generator (v1.1) ---------- */
  var STYLE_PRESETS = {
    retro: "retro vintage 1970s style, warm sunset colors, distressed print texture, bold retro lettering",
    funny: "funny typography design, big bold playful letters, simple cartoon illustration, humorous",
    minimalist: "minimalist clean line illustration, lots of negative space, simple shapes, modern",
    cartoon: "cute cartoon illustration, thick outlines, bright flat colors, kawaii style",
    distressed: "distressed grunge texture, worn vintage print look, bold graphic, rough edges",
    watercolor: "soft watercolor painting style, gentle color washes, artistic, hand-painted look",
    lineart: "clean black line art, single-weight outlines, tattoo style, no shading",
    custom: ""
  };
  var VARIATION_TWEAKS = [
    "centered composition",
    "slightly different composition, graphic a bit larger in frame",
    "alternative color accent palette",
    "different arrangement of the elements, more dynamic angle",
    "simpler, bolder shapes with fewer details",
    "more detailed version with small decorative elements around the main graphic",
    "vintage badge / emblem layout",
    "asymmetric playful layout"
  ];
  // colorMode "dark" = design FOR dark shirts -> light artwork on pure BLACK
  // background (so background removal keeps the light artwork).
  // colorMode "light" = design FOR light shirts -> dark artwork on pure WHITE.
  function buildDesignPrompt(opts) {
    opts = opts || {};
    var idea = String(opts.idea || "").trim();
    var exactText = String(opts.exactText || "").trim();
    var styleKey = STYLE_PRESETS.hasOwnProperty(opts.style) ? opts.style : "retro";
    var styleText = styleKey === "custom" ? String(opts.customStyle || "").trim() : STYLE_PRESETS[styleKey];
    var forDark = opts.colorMode === "dark";
    var bg = forDark ? "solid pure black background (#000000)" : "solid pure white background (#FFFFFF)";
    var ink = forDark
      ? "bright light-colored artwork that pops on a black t-shirt, no black elements that would disappear on dark fabric"
      : "dark saturated artwork that reads clearly on a white t-shirt, no white or very pale elements";
    var parts = [];
    if (opts.hasReference) {
      parts.push("Create a completely ORIGINAL t-shirt graphic inspired only by the general theme and style of the reference image. Do NOT copy its artwork, characters, text, logos or composition — make a new, different design on the same theme.");
    }
    parts.push("T-shirt graphic design: " + (idea || "a fun original illustration") + ".");
    if (exactText) {
      parts.push('Include exactly this text, spelled letter for letter exactly as written: "' + exactText + '". Spell it exactly, check every letter. No other words, letters or numbers anywhere in the image.');
    } else {
      parts.push("No text, no words, no letters, no numbers in the image.");
    }
    if (styleText) parts.push("Style: " + styleText + ".");
    parts.push(ink + ".");
    var vi = Math.abs(parseInt(opts.variationIndex, 10) || 0) % VARIATION_TWEAKS.length;
    if (vi > 0 || opts.variationIndex) parts.push("Variation: " + VARIATION_TWEAKS[vi] + ".");
    parts.push("Isolated graphic on a " + bg + ", centered, vector t-shirt graphic, bold clean shapes, high contrast, print-ready. No mockup, no t-shirt, no model, no person wearing it, no watermark, no border, no frame, no background scenery, no shadows, no gradient background — flat solid background color only, graphic not touching the edges.");
    return parts.join(" ");
  }
  /* OpenAI images (BYOK). background:"transparent" is tried first; some
     models reject it -> dashboard retries once without it. */
  function openAiSize(aspect) { return aspect === "portrait" ? "1024x1536" : "1024x1024"; }
  function buildOpenAiImageRequest(prompt, opts) {
    opts = opts || {};
    var body = {
      model: opts.model || (CONFIG && CONFIG.defaultOpenAiImageModel) || "gpt-image-2.6-flare",
      prompt: String(prompt || ""),
      n: 1,
      size: openAiSize(opts.aspect),
      quality: opts.quality || "auto",
      output_format: "png"
    };
    if (opts.transparent !== false) body.background = "transparent";
    return body;
  }
  function parseB64ImageResponse(data, providerName) {
    var item = data && data.data && data.data[0];
    if (item && item.b64_json) return { mimeType: "image/png", base64: item.b64_json };
    if (item && item.url) return { url: item.url };
    throw new Error(providerName + " returned no image. Try rewording the idea (avoid brands/characters).");
  }
  function isTransparentBackgroundError(status, data) {
    if (status !== 400) return false;
    var msg = ((data && data.error && (data.error.message || data.error.code || data.error.param)) || "") + "";
    return /background|transparent/i.test(msg);
  }
  /* Grok / xAI images (BYOK). response_format b64_json; url fallback is
     ephemeral so the dashboard fetches it immediately. */
  function buildGrokImageRequest(prompt, opts) {
    opts = opts || {};
    return {
      model: opts.model || (CONFIG && CONFIG.defaultGrokImageModel) || "grok-imagine-image-2.0",
      prompt: String(prompt || ""),
      n: 1,
      aspect_ratio: opts.aspect === "portrait" ? "3:4" : "1:1",
      resolution: opts.resolution || "1k",
      response_format: "b64_json"
    };
  }
  function buildGrokEditRequest(prompt, opts) {
    opts = opts || {};
    var body = buildGrokImageRequest(prompt, opts);
    body.image = { url: "data:" + (opts.referenceMime || "image/png") + ";base64," + (opts.referenceData || ""), type: "image_url" };
    return body;
  }
  function providerImageError(provider, status, data) {
    var msg = (data && data.error && (data.error.message || data.error)) || "";
    if (typeof msg !== "string") msg = JSON.stringify(msg);
    if (status === 401) return provider + ": invalid API key (401). Check the key in Settings (step 4).";
    if (status === 402 || status === 403) return provider + ": billing/permission problem (" + status + ") — image generation is paid; check billing/credits and that the key may use image models. " + msg;
    if (status === 404) return provider + ": model not found (404) — check the model name in Settings. " + msg;
    if (status === 429) return provider + ": quota / rate limit (429) — wait, check billing/quota, or lower variations. " + msg;
    if (status === 400) return provider + " rejected the request (400): " + (msg || "bad request") + " — check model name, or reword the idea.";
    return provider + " error " + status + (msg ? ": " + msg : "");
  }
  function buildGeminiImageRequest(prompt, opts) {
    opts = opts || {};
    var parts = [{ text: String(prompt || "") }];
    if (opts.reference && opts.reference.data) {
      parts.push({ inline_data: { mime_type: opts.reference.mimeType || "image/png", data: opts.reference.data } });
    }
    var generationConfig = { responseModalities: ["IMAGE"] };
    if (!opts.noImageConfig) {
      generationConfig.imageConfig = {
        aspectRatio: opts.aspect === "portrait" ? "4:5" : "1:1",
        imageSize: opts.imageSize || "1K"
      };
    }
    return { contents: [{ parts: parts }], generationConfig: generationConfig };
  }
  function parseGeminiImageResponse(data) {
    var cand = data && data.candidates && data.candidates[0];
    var parts = cand && cand.content && cand.content.parts || [];
    for (var i = 0; i < parts.length; i++) {
      var inline = parts[i].inlineData || parts[i].inline_data;
      if (inline && inline.data) {
        return { mimeType: inline.mimeType || inline.mime_type || "image/png", base64: inline.data };
      }
    }
    var text = parts.map(function (p) { return p.text || ""; }).join(" ").trim();
    var block = data && data.promptFeedback && data.promptFeedback.blockReason;
    throw new Error("Gemini returned no image" + (block ? " (blocked: " + block + ")" : "") +
      (text ? " — model said: " + text.slice(0, 200) : "") + ". Try rewording the idea (avoid brands/characters).");
  }
  function geminiImageError(status, data) {
    var msg = (data && data.error && data.error.message) || "";
    if (status === 400 && /api key/i.test(msg)) return "Gemini: invalid API key. Check the key in Settings (step 4).";
    if (status === 400) return "Gemini rejected the request (400): " + (msg || "bad request") + " — check the image model name in Settings, or reword the idea.";
    if (status === 401 || status === 403) return "Gemini refused (" + status + "): image models have NO free tier — enable billing on the key's Google Cloud project (aistudio.google.com), " + msg;
    if (status === 404) return "Gemini image model not found (404) — check the model name in Settings. " + msg;
    if (status === 429) return "Gemini quota / rate limit (429) — image generation is paid and quota-limited; wait, check billing/quota, " + msg;
    return "Gemini error " + status + (msg ? ": " + msg : "");
  }
  /* Background removal: flood-fill from the 4 corners, pixels within
     tolerance (per channel) of the corner-median color become transparent.
     Interior same-color areas are preserved (only edge-connected fill).
     data = Uint8ClampedArray RGBA. Returns number of pixels removed. */
  function removeBackgroundPixels(data, width, height, tolerance) {
    var t = tolerance == null ? 32 : tolerance;
    var corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
    var rs = [], gs = [], bs = [];
    corners.forEach(function (c) {
      var i = (c[1] * width + c[0]) * 4;
      rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
    });
    function med(a) { return a.slice().sort(function (x, y) { return x - y; })[1]; }
    var br = med(rs), bgc = med(gs), bb = med(bs);
    function match(i) {
      return Math.abs(data[i] - br) <= t && Math.abs(data[i + 1] - bgc) <= t && Math.abs(data[i + 2] - bb) <= t;
    }
    var seen = new Uint8Array(width * height);
    var stack = new Int32Array(width * height);
    var sp = 0, removed = 0;
    corners.forEach(function (c) { stack[sp++] = c[1] * width + c[0]; });
    while (sp > 0) {
      var p = stack[--sp];
      if (seen[p]) continue;
      seen[p] = 1;
      var i = p * 4;
      if (data[i + 3] !== 0 && !match(i)) continue;
      if (data[i + 3] !== 0) { data[i + 3] = 0; removed++; }
      var x = p % width, y = (p - x) / width;
      if (x + 1 < width) stack[sp++] = p + 1;
      if (x > 0) stack[sp++] = p - 1;
      if (y + 1 < height) stack[sp++] = p + width;
      if (y > 0) stack[sp++] = p - width;
    }
    return removed;
  }
  function trimBounds(data, width, height, alphaThreshold) {
    var th = alphaThreshold == null ? 8 : alphaThreshold;
    var minX = width, minY = height, maxX = -1, maxY = -1;
    for (var y = 0; y < height; y++) {
      for (var x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > th) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }
  var EXPORT_SIZES = {
    "5000x5500": { width: 5000, height: 5500, label: "5000×5500 (TeePublic all products)" },
    "4500x5400": { width: 4500, height: 5400, label: "4500×5400" }
  };
  function exportFit(srcW, srcH, targetW, targetH, marginRatio) {
    var margin = Math.round(Math.min(targetW, targetH) * (marginRatio == null ? 0.04 : marginRatio));
    var availW = targetW - margin * 2, availH = targetH - margin * 2;
    var scale = Math.min(availW / srcW, availH / srcH);
    var w = Math.round(srcW * scale), h = Math.round(srcH * scale);
    return { width: w, height: h, x: Math.round((targetW - w) / 2), y: Math.round((targetH - h) / 2), scale: scale };
  }
  function generatedFilename(idea, exactText, index) {
    var words = normalize(String(exactText || "") + " " + String(idea || "")).split(" ")
      .filter(function (w) { return w && w.length > 1; }).slice(0, 6);
    var slug = words.join("-") || "ai-design";
    return slug + "-v" + ((parseInt(index, 10) || 0) + 1) + ".png";
  }


  /* ---------- v1.2: BG removal for uploads, listing providers, pipeline ---------- */
  /* Pixel-level BG removal shared by generated AND uploaded designs.
     Mutates data (RGBA), returns removed count + trim bounds (or null). */
  function applyBackgroundRemovalToPixels(data, width, height, tolerance) {
    var removed = removeBackgroundPixels(data, width, height, tolerance);
    return { removed: removed, bounds: trimBounds(data, width, height), total: width * height };
  }
  /* Which queue designs may be listed now. Flagged/invalid are reported,
     never silently dropped. */
  function selectReadyForListing(designs, opts) {
    opts = opts || {};
    var ready = [], flaggedSkipped = [], invalid = [];
    (designs || []).forEach(function (d) {
      if (d.status !== "ready" && d.status !== "queued") return;
      if (validateDesign(d).length) { invalid.push(d); return; }
      if (d.trademarkFlags && d.trademarkFlags.length && !opts.includeFlagged) { flaggedSkipped.push(d); return; }
      ready.push(d);
    });
    return { ready: ready, flaggedSkipped: flaggedSkipped, invalid: invalid };
  }
  /* OpenAI / Grok chat listing request (same BYOK keys as image gen).
     Image part is best-effort: dashboard retries text-only on HTTP 400. */
  function buildChatListingRequest(provider, prompt, opts) {
    opts = opts || {};
    var model = opts.model || (provider === "grok"
      ? ((CONFIG && CONFIG.defaultGrokChatModel) || "grok-4")
      : ((CONFIG && CONFIG.defaultOpenAiChatModel) || "gpt-4o-mini"));
    var content = [{ type: "text", text: String(prompt || "") }];
    if (opts.imageDataUrl) content.push({ type: "image_url", image_url: { url: opts.imageDataUrl } });
    return {
      model: model,
      messages: [
        { role: "system", content: "You write TeePublic print-on-demand listings. Reply with strict JSON only." },
        { role: "user", content: content }
      ],
      temperature: 0.7,
      response_format: { type: "json_object" }
    };
  }
  function parseChatListingResponse(data) {
    var msg = data && data.choices && data.choices[0] && data.choices[0].message;
    var content = msg && msg.content;
    var text = "";
    if (typeof content === "string") text = content;
    else if (Array.isArray(content)) text = content.map(function (p) { return (p && p.text) || ""; }).join("");
    if (!text) throw new Error("AI returned an empty listing response");
    return parseGeminiJSON(text);
  }
  function providerApiError(provider, status, data) {
    var msg = (data && data.error && (data.error.message || data.error)) || "";
    if (typeof msg !== "string") msg = JSON.stringify(msg);
    if (status === 401) return provider + ": invalid API key (401). Check the key in Settings (step 4).";
    if (status === 402 || status === 403) return provider + ": billing/permission problem (" + status + ") — check billing/credits and that the key may use this model. " + msg;
    if (status === 404) return provider + ": model not found (404) — check the model name in Settings. " + msg;
    if (status === 429) return provider + ": quota / rate limit (429) — wait or check billing/quota. " + msg;
    if (status === 400) return provider + " rejected the request (400): " + (msg || "bad request") + " — check the model name in Settings.";
    return provider + " error " + status + (msg ? ": " + msg : "");
  }
  /* Sequential pipeline stages with progress; stops at first error and
     reports which stage failed. stages: [{name, label, run(ctx)}] */
  function runPipelineStages(stages, ctx, onProgress) {
    ctx = ctx || {};
    var results = {};
    var chain = Promise.resolve();
    (stages || []).forEach(function (stage, i) {
      chain = chain.then(function () {
        if (onProgress) onProgress({ stage: stage.name, label: stage.label || stage.name, index: i, total: stages.length, state: "running" });
        return Promise.resolve().then(function () { return stage.run(ctx, results); }).then(function (r) {
          results[stage.name] = r;
          if (onProgress) onProgress({ stage: stage.name, label: stage.label || stage.name, index: i, total: stages.length, state: "done", result: r });
        }, function (e) {
          e.pipelineStage = stage.name;
          if (onProgress) onProgress({ stage: stage.name, label: stage.label || stage.name, index: i, total: stages.length, state: "error", error: e });
          throw e;
        });
      });
    });
    return chain.then(function () { return results; });
  }

  /* ---------- v1.3: research, retry, ZIP, profiles ---------- */
  function searchUrl(template, keyword) {
    var t = String(template || (CONFIG && CONFIG.defaultSearchUrlTemplate) || "https://www.teepublic.com/t-shirts?query={q}");
    var q = encodeURIComponent(String(keyword || "").trim());
    return t.indexOf("{q}") >= 0 ? t.replace("{q}", q) : t + q;
  }
  function canonicalResearchUrl(url) {
    try {
      var u = new URL(String(url || ""));
      return u.origin + u.pathname.replace(/\/+$/, "");
    } catch (e) { return String(url || "").split(/[?#]/)[0].replace(/\/+$/, ""); }
  }
  function normalizeResearchItem(item, defaults) {
    defaults = defaults || {};
    item = item || {};
    var url = canonicalResearchUrl(item.url || item.href || "");
    var title = String(item.title || "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!url || !title) return null;
    return {
      id: item.id || ("r" + Math.abs(url.split("").reduce(function (a, c) { return ((a << 5) - a + c.charCodeAt(0)) | 0; }, 0)).toString(36)),
      title: title, url: url,
      keyword: String(item.keyword || defaults.keyword || "").trim(),
      tags: splitTags(item.tags || []).slice(0, 15),
      collectedAt: item.collectedAt || defaults.collectedAt || new Date().toISOString()
    };
  }
  function dedupeResearch(items) {
    var seen = {}, out = [];
    (items || []).forEach(function (raw) {
      var item = normalizeResearchItem(raw);
      if (!item || seen[item.url]) return;
      seen[item.url] = 1; out.push(item);
    });
    return out;
  }
  function researchToCSV(items) {
    var rows = [["title", "url", "keyword", "tags", "collected_at"]];
    dedupeResearch(items).forEach(function (r) {
      rows.push([r.title, r.url, r.keyword, r.tags.join("|"), r.collectedAt]);
    });
    return buildCSV(rows);
  }
  function buildNichePrompt(items, keyword) {
    var titles = dedupeResearch(items).slice(0, 100).map(function (r, i) {
      return (i + 1) + ". " + r.title + (r.tags.length ? " [" + r.tags.join(", ") + "]" : "");
    });
    return [
      "You analyse TeePublic design TITLES collected from search results" + (keyword ? ' for the keyword "' + keyword + '"' : "") + ".",
      "These are titles only — there is NO sales, rank or revenue data. Do not invent sales figures or claim anything sells.",
      "Spot recurring themes, audiences, styles and gaps, then propose ORIGINAL design ideas (never copies of a listed design, no brand/character names).",
      "Return ONLY strict JSON, no markdown:",
      '{"ideas":[{"niche":"...","angle":"...","designPrompt":"...","exactText":"...","mainTag":"..."}]}',
      "Give 6-10 ideas. designPrompt: a ready-to-use image prompt for an original t-shirt graphic. exactText: short text for the design or empty string. mainTag: max 39 chars, lowercase.",
      "Collected titles:",
      titles.join("\n")
    ].join("\n");
  }
  function parseNicheAnalysis(text) {
    if (!text) throw new Error("Empty AI response");
    var s = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    var start = s.indexOf("{"), end = s.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("AI did not return JSON ideas");
    var obj = JSON.parse(s.slice(start, end + 1));
    var ideas = Array.isArray(obj) ? obj : (obj.ideas || obj.niches || []);
    if (!Array.isArray(ideas) || !ideas.length) throw new Error("AI returned no niche ideas");
    return ideas.slice(0, 12).map(function (idea) {
      idea = idea || {};
      return {
        niche: String(idea.niche || idea.theme || "").trim().slice(0, 120),
        angle: String(idea.angle || idea.why || "").trim().slice(0, 300),
        designPrompt: String(idea.designPrompt || idea.prompt || idea.design_prompt || "").trim().slice(0, 600),
        exactText: String(idea.exactText || idea.exact_text || idea.text || "").trim().slice(0, 80),
        mainTag: String(idea.mainTag || idea.main_tag || "").trim().toLowerCase().slice(0, LIMITS.mainTagMaxChars)
      };
    }).filter(function (idea) { return idea.niche || idea.designPrompt; });
  }
  /* Auto-retry: ONLY failures before the Publish/Save click. Anything at or
     after the click must never auto-retry (duplicate-listing risk). */
  var RETRYABLE_STAGES = ["form-not-found", "file-set", "fill", "processing-timeout", "file-missing"];
  function shouldRetryFailure(opts) {
    opts = opts || {};
    if (opts.publishClicked) return false;
    if (RETRYABLE_STAGES.indexOf(opts.stage) < 0) return false;
    var max = opts.maxRetries == null ? 2 : Math.max(0, Math.min(3, opts.maxRetries));
    return (opts.attempt || 0) < max;
  }
  function retryBackoffSeconds(attempt) {
    return [15, 30, 60][Math.min(Math.max(attempt || 0, 0), 2)];
  }
  /* Store-only ZIP writer (no compression, no CDN). files: [{name, data}]
     data = Uint8Array | string. Returns Uint8Array. */
  var CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Int32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c;
      }
    }
    var crc = -1;
    for (var i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
  }
  function sanitizeZipFilename(name, fallback) {
    var clean = stripDiacritics(String(name || "")).replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 100);
    return clean || fallback || "design.png";
  }
  function dedupeZipNames(names) {
    var seen = {};
    return (names || []).map(function (name) {
      var clean = sanitizeZipFilename(name);
      if (!seen[clean.toLowerCase()]) { seen[clean.toLowerCase()] = 1; return clean; }
      var dot = clean.lastIndexOf(".");
      var base = dot > 0 ? clean.slice(0, dot) : clean;
      var ext = dot > 0 ? clean.slice(dot) : "";
      var i = 2, candidate;
      do { candidate = base + "-" + i + ext; i++; } while (seen[candidate.toLowerCase()]);
      seen[candidate.toLowerCase()] = 1;
      return candidate;
    });
  }
  function buildZip(files) {
    var encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
    function toBytes(data) {
      if (typeof data === "string") {
        if (encoder) return encoder.encode(data);
        var bin = unescape(encodeURIComponent(data)), arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return arr;
      }
      return data instanceof Uint8Array ? data : new Uint8Array(data || []);
    }
    var names = dedupeZipNames((files || []).map(function (f) { return f.name; }));
    var chunks = [], central = [], offset = 0;
    (files || []).forEach(function (file, idx) {
      var nameBytes = toBytes(names[idx]);
      var data = toBytes(file.data);
      var crc = crc32(data);
      var local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 filenames
      local.setUint16(8, 0, true);      // store
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, nameBytes.length, true);
      chunks.push(new Uint8Array(local.buffer), nameBytes, data);
      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, data.length, true);
      cen.setUint32(24, data.length, true);
      cen.setUint16(28, nameBytes.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), nameBytes);
      offset += 30 + nameBytes.length + data.length;
    });
    var centralSize = central.reduce(function (a, c) { return a + c.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, (files || []).length, true);
    end.setUint16(10, (files || []).length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    var all = chunks.concat(central, [new Uint8Array(end.buffer)]);
    var total = all.reduce(function (a, c) { return a + c.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }
  /* Account profiles — store name/status/notes ONLY, never passwords. */
  function normalizeProfile(p) {
    p = p || {};
    return {
      id: p.id || uid(),
      storeName: String(p.storeName || "").trim().slice(0, 80),
      status: p.status === "closed" ? "closed" : "active",
      notes: String(p.notes || "").trim().slice(0, 300),
      createdAt: p.createdAt || new Date().toISOString(),
      daily: (p.daily && typeof p.daily === "object") ? p.daily : {}
    };
  }
  function profileCountOn(profile, dateKey) {
    return (profile && profile.daily && profile.daily[dateKey || todayKey()]) || 0;
  }
  function incrementProfileCounter(profiles, profileId, dateKey, amount) {
    var key = dateKey || todayKey();
    return (profiles || []).map(function (p) {
      if (p.id !== profileId) return p;
      var daily = Object.assign({}, p.daily || {});
      daily[key] = (daily[key] || 0) + (amount == null ? 1 : amount);
      return Object.assign({}, p, { daily: daily });
    });
  }
  function mergeProfileCounts(profiles, counts, dateKey) {
    // counts: {profileId:{date,count}} from the extension; take the max so
    // re-polling never double counts.
    var key = dateKey || todayKey();
    return (profiles || []).map(function (p) {
      var c = counts && counts[p.id];
      if (!c || c.date !== key) return p;
      var daily = Object.assign({}, p.daily || {});
      daily[key] = Math.max(daily[key] || 0, c.count || 0);
      return Object.assign({}, p, { daily: daily });
    });
  }
  function profileCapStatus(profile, cap, dateKey) {
    var count = profileCountOn(profile, dateKey);
    return { count: count, cap: cap || 25, overCap: count >= (cap || 25) };
  }
  function profilesToCSV(profiles, dateKey) {
    var key = dateKey || todayKey();
    var rows = [["store_name", "status", "notes", "created_at", "published_" + key]];
    (profiles || []).map(normalizeProfile).forEach(function (p) {
      rows.push([p.storeName, p.status, p.notes, p.createdAt, profileCountOn(p, key)]);
    });
    return buildCSV(rows);
  }


  var api = {
    stripDiacritics: stripDiacritics, normalize: normalize, titleCase: titleCase, escapeHtml: escapeHtml,
    wordsFromFilename: wordsFromFilename, metadataFromFilename: metadataFromFilename,
    splitTags: splitTags, dedupeTags: dedupeTags, clampDesign: clampDesign, validateDesign: validateDesign,
    RISKY_TERMS: RISKY_TERMS, trademarkScan: trademarkScan,
    parseCSV: parseCSV, buildCSV: buildCSV, designsToCSV: designsToCSV, parseDesignsCSV: parseDesignsCSV,
    parseGeminiJSON: parseGeminiJSON, buildGeminiPrompt: buildGeminiPrompt,
    STYLE_PRESETS: STYLE_PRESETS, VARIATION_TWEAKS: VARIATION_TWEAKS, EXPORT_SIZES: EXPORT_SIZES,
    buildDesignPrompt: buildDesignPrompt, openAiSize: openAiSize, buildOpenAiImageRequest: buildOpenAiImageRequest,
    parseB64ImageResponse: parseB64ImageResponse, isTransparentBackgroundError: isTransparentBackgroundError,
    buildGrokImageRequest: buildGrokImageRequest, buildGrokEditRequest: buildGrokEditRequest,
    providerImageError: providerImageError,
    buildGeminiImageRequest: buildGeminiImageRequest, parseGeminiImageResponse: parseGeminiImageResponse,
    geminiImageError: geminiImageError, removeBackgroundPixels: removeBackgroundPixels, trimBounds: trimBounds,
    exportFit: exportFit, generatedFilename: generatedFilename,
    applyBackgroundRemovalToPixels: applyBackgroundRemovalToPixels,
    selectReadyForListing: selectReadyForListing,
    buildChatListingRequest: buildChatListingRequest,
    parseChatListingResponse: parseChatListingResponse,
    providerApiError: providerApiError, runPipelineStages: runPipelineStages,
    PRODUCTS: PRODUCTS, DEFAULT_COLORS: DEFAULT_COLORS,
    normalizeProducts: normalizeProducts, normalizeDefaultColor: normalizeDefaultColor,
    searchUrl: searchUrl, canonicalResearchUrl: canonicalResearchUrl,
    normalizeResearchItem: normalizeResearchItem, dedupeResearch: dedupeResearch,
    researchToCSV: researchToCSV, buildNichePrompt: buildNichePrompt, parseNicheAnalysis: parseNicheAnalysis,
    RETRYABLE_STAGES: RETRYABLE_STAGES, shouldRetryFailure: shouldRetryFailure, retryBackoffSeconds: retryBackoffSeconds,
    crc32: crc32, sanitizeZipFilename: sanitizeZipFilename, dedupeZipNames: dedupeZipNames, buildZip: buildZip,
    normalizeProfile: normalizeProfile, profileCountOn: profileCountOn,
    incrementProfileCounter: incrementProfileCounter, mergeProfileCounts: mergeProfileCounts,
    profileCapStatus: profileCapStatus, profilesToCSV: profilesToCSV,
    jitterDelay: jitterDelay, nextReadyDesign: nextReadyDesign, todayKey: todayKey, uid: uid,
    LIMITS: LIMITS
  };
  root.TPA_LIB = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
