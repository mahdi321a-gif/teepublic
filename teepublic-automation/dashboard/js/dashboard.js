/* Web dashboard — plain HTML/CSS/JS, any modern browser.
   Designs: IndexedDB in THIS browser. Metadata/settings: localStorage.
   Publishing: talks to the companion extension via window.postMessage bridge.
   The Gemini key never leaves this page except to Google. */
(function () {
  "use strict";
  var CONFIG = window.TPA_CONFIG, LIB = window.TPA_LIB, DB = window.TPA_DB;
  var KEYS = CONFIG.storageKeys;
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- local storage layer (abstracted) ---------- */
  var store = {
    get: function (key, fallback) {
      try { var v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    }
  };

  var designs = store.get(KEYS.designs, []);
  var settings = Object.assign({
    geminiKey: "", geminiModel: CONFIG.defaultGeminiModel, bannedWords: "",
    geminiImageModel: CONFIG.defaultGeminiImageModel,
    openaiKey: "", openaiImageModel: CONFIG.defaultOpenAiImageModel,
    grokKey: "", grokImageModel: CONFIG.defaultGrokImageModel, genProvider: "gemini",
    listingProvider: "gemini",
    openaiChatModel: CONFIG.defaultOpenAiChatModel, grokChatModel: CONFIG.defaultGrokChatModel,
    autoRemoveBg: false, bgTolerance: 32, bgResize: true,
    defaultTags: CONFIG.defaultTags, descriptionTemplate: CONFIG.defaultDescriptionTemplate,
    niche: "", mode: "review", delaySeconds: CONFIG.defaultDelaySeconds,
    dailyCapWarn: CONFIG.defaultDailyCapWarn, uploadUrl: CONFIG.defaultUploadUrl,
    includeFlagged: false,
    maxRetries: CONFIG.defaultMaxRetries,
    searchUrlTemplate: CONFIG.defaultSearchUrlTemplate,
    defaultProducts: null, defaultColor: "auto", activeProfileId: ""
  }, store.get(KEYS.settings, {}));
  var research = LIB.dedupeResearch(store.get(KEYS.research, []));
  var nicheIdeas = [];
  var profiles = (store.get(KEYS.profiles, []) || []).map(LIB.normalizeProfile);
  function saveResearch() { store.set(KEYS.research, research); }
  function saveProfiles() { store.set(KEYS.profiles, profiles); }
  var extStatus = null;          // last status from extension
  var connected = false;
  var thumbUrls = {};

  function saveDesigns() { store.set(KEYS.designs, designs); }
  function saveSettings() { store.set(KEYS.settings, settings); }
  function esc(s) { return LIB.escapeHtml(s); }

  /* ---------- bridge client ---------- */
  var bridgeSeq = 0, bridgePending = {};
  window.addEventListener("message", function (ev) {
    if (ev.source !== window) return;
    var d = ev.data;
    if (!d || d.ns !== CONFIG.bridgeNamespace || d.v !== CONFIG.bridgeVersion) return;
    if (d.type === "response" && bridgePending[d.id]) {
      var p = bridgePending[d.id];
      delete bridgePending[d.id];
      if (d.ok) p.resolve(d.result); else p.reject(new Error(d.error || "Extension error"));
    }
  });
  function bridgeCall(type, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var id = "req-" + (++bridgeSeq) + "-" + Date.now();
      var timer = setTimeout(function () {
        delete bridgePending[id];
        reject(new Error("Extension did not answer (not installed, or this domain is not in the extension manifest)"));
      }, timeoutMs || 8000);
      bridgePending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      window.postMessage({ ns: CONFIG.bridgeNamespace, v: CONFIG.bridgeVersion, id: id, type: type, payload: payload || {} }, window.location.origin);
    });
  }

  async function pingExtension() {
    try {
      var r = await bridgeCall("ping", {}, 4000);
      connected = true;
      extStatus = r;
    } catch (e) {
      connected = false;
      extStatus = null;
    }
    renderConnection();
    renderStats();
    return connected;
  }
  function renderConnection() {
    var pill = $("connPill"), pillText = $("connPillText");
    if (pill && pillText) {
      pill.className = "side-status " + (connected ? "ok" : "bad");
      pillText.textContent = connected ? "Extension connected" : "Extension not detected";
    }
    var b = $("connBanner");
    if (connected) {
      b.className = "conn ok";
      b.innerHTML = "🟢 Extension connected (v" + esc(extStatus && extStatus.version || "?") + ") — ready to publish." +
        '<span class="sub">Queue in extension: ' + esc(extStatus && extStatus.queue && extStatus.queue.state || "idle") +
        " · Published today: " + esc(extStatus && extStatus.stats && extStatus.stats.publishedToday || 0) + "</span>";
    } else {
      b.className = "conn bad";
      b.innerHTML = "🔴 Extension not detected — you can still prepare designs here." +
        '<span class="sub">To publish: install the companion extension in THIS browser (the one logged into TeePublic), then reload this page. ' +
        "If you deployed this dashboard on your own domain, add that domain to the extension manifest matches (see README) and reload the extension.</span>";
    }
  }

  /* ---------- rendering ---------- */
  function renderStats() {
    $("statPublished").textContent = extStatus && extStatus.stats ? (extStatus.stats.publishedToday || 0) : 0;
    $("statQueue").textContent = extStatus && extStatus.queue ? extStatus.queue.state : (connected ? "idle" : "no ext");
    $("statReady").textContent = designs.filter(function (d) { return d.status === "ready" || d.status === "draft"; }).length;
  }
  function renderLog() {
    var log = extStatus && extStatus.queue && extStatus.queue.log || [];
    $("logList").innerHTML = log.slice(-40).reverse().map(function (e) {
      return "<li>" + esc(e.t) + " — " + esc(e.msg) + "</li>";
    }).join("") || '<li class="hint">No extension logs yet. Start a queue and progress will appear here.</li>';
  }
  async function thumbFor(d) {
    if (thumbUrls[d.id]) return thumbUrls[d.id];
    try {
      var blob = await DB.getBlob(d.id);
      if (blob) { thumbUrls[d.id] = URL.createObjectURL(blob); return thumbUrls[d.id]; }
    } catch (e) {}
    return "";
  }
  async function renderDesigns() {
    $("designsEmpty").style.display = designs.length ? "none" : "block";
    var html = "";
    for (var i = 0; i < designs.length; i++) {
      var d = designs[i];
      var flags = d.trademarkFlags || [];
      var problems = LIB.validateDesign(d);
      html += '<article class="design" data-id="' + d.id + '">' +
        '<div><img class="thumb" alt="" src="' + esc(await thumbFor(d)) + '">' +
        '<div class="fname">' + esc(d.filename) + (d.width ? " · " + d.width + "×" + d.height : "") + "</div>" +
        '<p><span class="badge ' + esc(d.status) + '">' + esc(d.status) + "</span>" +
        (d.bgRemoved ? ' <span class="badge bg">🧹 BG removed</span>' : "") +
        (d.matureFromAi ? ' <span class="badge mature-ai">🤖 mature: AI-set — double-check</span>' : "") +
        (d.attempts ? ' <span class="badge attempt">↻ attempts: ' + (d.attempts + (d.status === "error" ? 1 : 0)) + "</span>" : "") + "</p>" +
        (d.warning ? '<div class="flag">⚠ ' + esc(d.warning) + "</div>" : "") +
        (d.error ? '<div class="flag">❌ ' + esc(d.error) + "</div>" : "") +
        "</div><div>" +
        '<label class="check"><input type="checkbox" class="design-select" data-id="' + d.id + '"> Select for AI</label>' +
        (flags.length ? '<div class="flag">⚠ Trademark helper flagged: <strong>' + esc(flags.join(", ")) + "</strong> — skipped by default.</div>" : "") +
        (problems.length ? '<div class="flag">Missing: ' + esc(problems.join(", ")) + "</div>" : "") +
        '<label>Title <span class="count">' + (d.title || "").length + "/" + CONFIG.limits.titleMaxChars + '</span></label>' +
        '<input type="text" data-field="title" value="' + esc(d.title) + '">' +
        '<div class="row2"><div><label>Main tag <span class="count">' + (d.mainTag || "").length + "/" + CONFIG.limits.mainTagMaxChars + '</span></label>' +
        '<input type="text" data-field="mainTag" maxlength="' + CONFIG.limits.mainTagMaxChars + '" value="' + esc(d.mainTag) + '"></div>' +
        '<div><label>Secondary tags (comma separated, max ' + CONFIG.limits.maxSecondaryTags + ')</label>' +
        '<input type="text" data-field="tags" value="' + esc(LIB.splitTags(d.tags).join(", ")) + '"></div></div>' +
        '<label>Description <span class="count">' + (d.description || "").length + "/" + CONFIG.limits.descriptionMaxChars + '</span></label>' +
        '<textarea data-field="description" rows="2" maxlength="' + CONFIG.limits.descriptionMaxChars + '">' + esc(d.description) + "</textarea>" +
        '<div class="row2"><div><label>Mature content?</label><select data-field="mature">' +
        '<option value="no"' + (!d.mature ? " selected" : "") + '>No</option><option value="yes"' + (d.mature ? " selected" : "") + ">Yes</option></select></div>" +
        '<div><label>Design made for…</label><select data-field="colorMode">' +
        '<option value="any"' + (d.colorMode === "any" ? " selected" : "") + ">Any shirt color</option>" +
        '<option value="dark"' + (d.colorMode === "dark" ? " selected" : "") + ">Dark shirts (default Black)</option>" +
        '<option value="light"' + (d.colorMode === "light" ? " selected" : "") + ">Light shirts (default White)</option></select></div></div>" +
        '<div class="products"><label>Products on TeePublic (best effort)</label><div class="product-grid">' +
        LIB.PRODUCTS.map(function (prod) {
          var on = LIB.normalizeProducts(d.products)[prod.key];
          return '<label class="check"><input type="checkbox" data-product="' + prod.key + '"' + (on ? " checked" : "") + "> " + esc(prod.label) + "</label>";
        }).join("") + "</div>" +
        '<label>Default color</label><select data-field="defaultColor">' +
        LIB.DEFAULT_COLORS.map(function (c) {
          var label = c === "auto" ? "Auto (by design color mode)" : c;
          return '<option value="' + esc(c) + '"' + (LIB.normalizeDefaultColor(d.defaultColor) === c ? " selected" : "") + ">" + esc(label) + "</option>";
        }).join("") + "</select></div>" +
        '<div class="btnrow"><button class="btn btn-ai" data-action="ai">🤖 AI</button>' +
        (d.status === "error" ? '<button class="btn" data-action="retry">↻ Retry this design</button>' : "") +
        '<button class="btn" data-action="toggle-ready">' + (d.status === "ready" ? "Back to draft" : "✓ Mark ready") + "</button>" +
        '<button class="btn btn-danger" data-action="remove">Remove</button></div>' +
        '<div class="bg-controls">' +
        '<label>🧹 Background removal — tolerance <span class="count">' + (d.bgTolerance == null ? settings.bgTolerance : d.bgTolerance) + '</span> (solid backgrounds work best)</label>' +
        '<input type="range" min="5" max="90" step="1" data-bg-field="tolerance" value="' + (d.bgTolerance == null ? settings.bgTolerance : d.bgTolerance) + '">' +
        '<div class="btnrow"><button class="btn" data-action="remove-bg">🧹 Remove BG</button>' +
        (d.hasOriginal ? '<button class="btn btn-ghost" data-action="restore-original">↩ Restore original</button>' : "") +
        "</div>" +
        (d.bgNote ? '<p class="bg-note">' + esc(d.bgNote) + "</p>" : "") +
        "</div>" +
        "</div></article>";
    }
    $("designsList").innerHTML = html;
    renderStats();
  }
  function refreshFlags(d) {
    d.trademarkFlags = LIB.trademarkScan(d, settings.bannedWords);
    return d;
  }

  /* ---------- add designs ---------- */
  function imageSize(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(url); };
      img.onerror = function () { resolve({ w: 0, h: 0 }); URL.revokeObjectURL(url); };
      img.src = url;
    });
  }
  async function addFiles(files) {
    var warnings = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (!/^image\/(png|jpeg)$/.test(file.type)) { warnings.push(file.name + ": skipped (PNG/JPG only)"); continue; }
      var size = await imageSize(file);
      var warn = "";
      if (file.type !== "image/png") warn = "JPG — transparent PNG is recommended for TeePublic.";
      if (size.w && size.w < 1500) warn = (warn + " Only " + size.w + "px wide — TeePublic needs ~1500px+ (5000×5500 for all products).").trim();
      var meta = LIB.metadataFromFilename(file.name, settings);
      var d = refreshFlags(Object.assign({
        id: LIB.uid(), filename: file.name, width: size.w, height: size.h,
        status: "draft", warning: warn, error: "", addedAt: new Date().toISOString()
      }, meta, { mature: false, colorMode: "any", attempts: 0,
        products: LIB.normalizeProducts(settings.defaultProducts), defaultColor: settings.defaultColor || "auto" }));
      await DB.putBlob(d.id, file);
      designs.push(d);
      if (settings.autoRemoveBg) {
        try {
          await removeBgForDesign(d, { tolerance: settings.bgTolerance, resize: settings.bgResize, quiet: true });
        } catch (e) {
          d.bgNote = "⚠ Auto BG removal failed: " + e.message + " (original kept)";
        }
      }
    }
    saveDesigns();
    $("addWarnings").innerHTML = warnings.map(function (w) { return "<p>⚠ " + esc(w) + "</p>"; }).join("");
    await renderDesigns();
  }


  /* ---------- background removal for uploaded designs (v1.2) ---------- */
  function invalidateThumb(d) {
    if (thumbUrls[d.id]) { URL.revokeObjectURL(thumbUrls[d.id]); delete thumbUrls[d.id]; }
  }
  /* Shared canvas pipeline: optional corner flood-fill BG removal, then
     optional trim + pad/resize to export size (5000x5500 default). */
  async function processImageBlob(blob, opts) {
    opts = opts || {};
    var bmp = await loadBitmap(blob);
    var w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
    if (!w || !h) throw new Error("Could not read image dimensions");
    var src = document.createElement("canvas");
    src.width = w; src.height = h;
    var sctx = src.getContext("2d", { willReadFrequently: true });
    sctx.drawImage(bmp, 0, 0);
    var bounds = { x: 0, y: 0, width: w, height: h };
    var removed = 0;
    if (opts.removeBg) {
      var im = sctx.getImageData(0, 0, w, h);
      var res = LIB.applyBackgroundRemovalToPixels(im.data, w, h, opts.tolerance);
      removed = res.removed;
      sctx.putImageData(im, 0, 0);
      if (opts.resize) bounds = res.bounds || bounds;
    }
    if (!opts.resize) {
      return { blob: await canvasToBlob(src), width: w, height: h, removed: removed };
    }
    var target = LIB.EXPORT_SIZES[opts.exportSize] || LIB.EXPORT_SIZES["5000x5500"];
    var fit = LIB.exportFit(bounds.width, bounds.height, target.width, target.height);
    var out = document.createElement("canvas");
    out.width = target.width; out.height = target.height;
    var octx = out.getContext("2d");
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(src, bounds.x, bounds.y, bounds.width, bounds.height, fit.x, fit.y, fit.width, fit.height);
    return { blob: await canvasToBlob(out), width: target.width, height: target.height, removed: removed };
  }
  async function removeBgForDesign(d, opts) {
    opts = opts || {};
    var tolerance = opts.tolerance == null ? (d.bgTolerance == null ? settings.bgTolerance : d.bgTolerance) : opts.tolerance;
    var resize = opts.resize == null ? settings.bgResize : opts.resize;
    var blob = await DB.getBlob(d.id);
    if (!blob) throw new Error("File missing in this browser's storage — re-add the design.");
    // keep the untouched original once, so Restore always works
    if (!d.hasOriginal) {
      var existing = await DB.getBlob(d.id + "__orig");
      if (!existing) await DB.putBlob(d.id + "__orig", blob);
      d.hasOriginal = true;
      d.originalFilename = d.filename;
      d.originalWidth = d.width; d.originalHeight = d.height;
    }
    var processed = await processImageBlob(blob, { removeBg: true, tolerance: tolerance, resize: resize, exportSize: "5000x5500" });
    await DB.putBlob(d.id, processed.blob);
    d.width = processed.width; d.height = processed.height;
    d.bgRemoved = true;
    d.bgTolerance = tolerance;
    if (/\.jpe?g$/i.test(d.filename)) d.filename = d.filename.replace(/\.jpe?g$/i, ".png");
    if (d.warning && /JPG/.test(d.warning)) d.warning = d.warning.replace(/JPG — transparent PNG is recommended for TeePublic\.?\s*/, "").trim();
    d.bgNote = "🧹 BG removed (tolerance " + tolerance + (resize ? ", trimmed + 5000×5500" : ", same size") +
      ") at " + new Date().toLocaleTimeString() + ". Checkerboard = transparent. ↩ Restore original brings the untouched file back.";
    invalidateThumb(d);
    saveDesigns();
    if (!opts.quiet) {
      $("bgStatus").textContent = "🧹 " + d.filename + ": background removed" + (resize ? ", exported 5000×5500 transparent PNG." : ".");
      await renderDesigns();
    }
    return d;
  }
  async function restoreOriginal(d) {
    var orig = await DB.getBlob(d.id + "__orig");
    if (!orig) { $("bgStatus").textContent = "❌ No original stored for " + d.filename + "."; return; }
    await DB.putBlob(d.id, orig);
    await DB.deleteBlob(d.id + "__orig");
    d.hasOriginal = false;
    d.bgRemoved = false;
    if (d.originalFilename) d.filename = d.originalFilename;
    if (d.originalWidth) { d.width = d.originalWidth; d.height = d.originalHeight; }
    d.bgNote = "↩ Original restored at " + new Date().toLocaleTimeString() + ".";
    invalidateThumb(d);
    saveDesigns();
    $("bgStatus").textContent = "↩ " + d.filename + ": original restored.";
    await renderDesigns();
  }
  async function removeBgAll() {
    var targets = designs.filter(function (d) { return ["published", "queued", "uploading"].indexOf(d.status) < 0; });
    var skipped = designs.length - targets.length;
    if (!targets.length) { $("bgStatus").textContent = "No designs to process — add some in step 1 first."; return; }
    var done = 0, failed = [];
    for (var i = 0; i < targets.length; i++) {
      $("bgStatus").textContent = "🧹 Removing background " + (i + 1) + "/" + targets.length + " — " + targets[i].filename + "…";
      try {
        await removeBgForDesign(targets[i], { tolerance: settings.bgTolerance, resize: settings.bgResize, quiet: true });
        done++;
      } catch (e) { failed.push(targets[i].filename + ": " + e.message); }
    }
    saveDesigns();
    await renderDesigns();
    $("bgStatus").textContent = "🧹 BG removal done: " + done + "/" + targets.length + " design(s)" +
      (skipped ? ", " + skipped + " skipped (already queued/published)" : "") +
      (failed.length ? ". Failed: " + failed.join(" · ") : ". Originals kept — restore per design anytime.");
  }

  /* ---------- metadata generation ---------- */
  function applyMeta(d, meta) {
    var c = LIB.clampDesign(Object.assign({}, d, meta));
    d.title = c.title; d.mainTag = c.mainTag; d.tags = c.tags; d.description = c.description;
    // AI mature auto-detect: only when AI actually returned it; manual
    // override in the card still wins afterwards.
    if (meta && meta.mature !== undefined) { d.mature = !!meta.mature; d.matureFromAi = true; }
    refreshFlags(d);
  }
  function blobToBase64(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf), bin = "", chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      return btoa(bin);
    });
  }
  function syncListingKeysFromInputs() {
    settings.geminiKey = $("geminiKey").value.trim();
    settings.geminiModel = $("geminiModel").value.trim() || CONFIG.defaultGeminiModel;
    settings.openaiKey = $("openaiKey").value.trim();
    settings.openaiChatModel = $("openaiChatModel").value.trim() || CONFIG.defaultOpenAiChatModel;
    settings.grokKey = $("grokKey").value.trim();
    settings.grokChatModel = $("grokChatModel").value.trim() || CONFIG.defaultGrokChatModel;
    settings.listingProvider = $("listingProvider").value || "gemini";
    saveSettings();
  }
  function listingKeyFor(provider) {
    return provider === "openai" ? settings.openaiKey : provider === "grok" ? settings.grokKey : settings.geminiKey;
  }
  function listingProviderName(provider) {
    return provider === "openai" ? "OpenAI" : provider === "grok" ? "Grok" : "Gemini";
  }
  async function aiGenerateGemini(d) {
    if (!settings.geminiKey) throw new Error("Add your Gemini API key in Settings (step 4) first.");
    var blob = await DB.getBlob(d.id);
    var parts = [{ text: LIB.buildGeminiPrompt(d.filename, settings.niche, !!blob) }];
    if (blob && blob.size < 4 * 1024 * 1024) {
      parts.push({ inline_data: { mime_type: blob.type || "image/png", data: await blobToBase64(blob) } });
    }
    var url = CONFIG.geminiEndpoint + encodeURIComponent(settings.geminiModel || CONFIG.defaultGeminiModel) +
      ":generateContent?key=" + encodeURIComponent(settings.geminiKey);
    var res = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: parts }], generationConfig: { temperature: 0.7 } })
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(LIB.providerApiError("Gemini", res.status, data));
    var text = data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts.map(function (p) { return p.text || ""; }).join("");
    return LIB.parseGeminiJSON(text);
  }
  /* OpenAI / Grok chat listing — same BYOK keys as image generation.
     Image input best-effort; on HTTP 400 retry once text-only. */
  async function aiGenerateChat(provider, d) {
    var name = listingProviderName(provider);
    var key = listingKeyFor(provider);
    if (!key) throw new Error("Add your " + name + " API key in Settings (step 4) first.");
    var model = provider === "grok" ? (settings.grokChatModel || CONFIG.defaultGrokChatModel)
      : (settings.openaiChatModel || CONFIG.defaultOpenAiChatModel);
    var endpoint = provider === "grok" ? CONFIG.grokChatEndpoint : CONFIG.openAiChatEndpoint;
    var blob = await DB.getBlob(d.id);
    var imageDataUrl = null;
    if (blob && blob.size < 4 * 1024 * 1024) {
      imageDataUrl = "data:" + (blob.type || "image/png") + ";base64," + await blobToBase64(blob);
    }
    function call(withImage) {
      return providerFetch(name, endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify(LIB.buildChatListingRequest(provider,
          LIB.buildGeminiPrompt(d.filename, settings.niche, withImage),
          { model: model, imageDataUrl: withImage ? imageDataUrl : null }))
      });
    }
    var r = await call(!!imageDataUrl);
    if (!r.res.ok && r.res.status === 400 && imageDataUrl) {
      $("aiStatus").textContent = name + " rejected the image input — retrying text-only…";
      r = await call(false);
    }
    if (!r.res.ok) throw new Error(LIB.providerApiError(name, r.res.status, r.data));
    return LIB.parseChatListingResponse(r.data);
  }
  async function aiGenerate(d, provider) {
    provider = provider || settings.listingProvider || "gemini";
    if (provider === "openai" || provider === "grok") return aiGenerateChat(provider, d);
    return aiGenerateGemini(d);
  }
  async function aiForList(list, statusEl) {
    var el = statusEl || $("aiStatus");
    if (!list.length) { el.textContent = "Nothing selected."; return 0; }
    var provider = settings.listingProvider || "gemini";
    var done = 0, lastError = "";
    for (var i = 0; i < list.length; i++) {
      el.textContent = "🤖 " + listingProviderName(provider) + " listing " + (i + 1) + "/" + list.length + " — " + list[i].filename + "…";
      try { applyMeta(list[i], await aiGenerate(list[i], provider)); done++; }
      catch (e) { lastError = e.message; el.textContent = "❌ " + list[i].filename + ": " + e.message; }
      saveDesigns();
    }
    if (done) el.textContent = "✅ AI listing done for " + done + "/" + list.length + " design(s) via " + listingProviderName(provider) + ". Review before publishing.";
    await renderDesigns();
    if (!done && lastError) throw new Error(lastError);
    return done;
  }

  /* ---------- CSV / backup ---------- */
  function download(name, text, type) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type || "text/plain" }));
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  /* ---------- queue via extension ---------- */
  function readQueueSettings() {
    settings.mode = document.querySelector('input[name="mode"]:checked').value;
    settings.delaySeconds = Math.max(CONFIG.minDelaySeconds, parseInt($("delayInput").value, 10) || CONFIG.defaultDelaySeconds);
    settings.dailyCapWarn = Math.max(1, parseInt($("dailyCapInput").value, 10) || CONFIG.defaultDailyCapWarn);
    settings.uploadUrl = $("uploadUrlInput").value.trim() || CONFIG.defaultUploadUrl;
    settings.includeFlagged = $("includeFlagged").checked;
    settings.maxRetries = Math.max(0, Math.min(3, parseInt($("maxRetriesInput").value, 10) || 0));
    saveSettings();
    return settings;
  }
  async function startQueue(opts) {
    opts = opts || {};
    readQueueSettings();
    if (!await pingExtension()) {
      $("queueStatus").textContent = "❌ Extension not detected. Install it in this browser, reload this page, then Start again. Your designs stay saved here.";
      return { sent: 0, flaggedSkipped: 0, error: "Extension not detected" };
    }
    // valid drafts become ready
    designs.forEach(function (d) {
      refreshFlags(d);
      if (d.status === "draft" && !LIB.validateDesign(d).length) d.status = "ready";
    });
    var selection = LIB.selectReadyForListing(designs, { includeFlagged: settings.includeFlagged });
    var toSend = opts.onlyIds ? selection.ready.filter(function (d) { return opts.onlyIds.indexOf(d.id) >= 0; }) : selection.ready;
    var flaggedSkipped = selection.flaggedSkipped.length;
    if (!toSend.length) {
      $("queueStatus").textContent = "Nothing ready to publish" + (flaggedSkipped ? " (" + flaggedSkipped + " trademark-flagged design(s) skipped — tick 'include flagged' to send them)." : ". Add designs and fill title/tags/description first.");
      saveDesigns(); await renderDesigns();
      return { sent: 0, flaggedSkipped: flaggedSkipped, error: "Nothing ready to publish" };
    }
    if (flaggedSkipped) $("queueStatus").textContent = "⚠ " + flaggedSkipped + " trademark-flagged design(s) will be SKIPPED (not sent).";
    if (settings.mode === "auto" && !confirm("Auto-publish " + toSend.length + " design(s) without review? First time, Review mode with 1 design is strongly recommended.")) {
      return { sent: 0, flaggedSkipped: flaggedSkipped, error: "Cancelled by user" };
    }

    var bar = $("sendProgress"), fill = $("sendProgressBar");
    bar.style.display = "block";
    for (var i = 0; i < toSend.length; i++) {
      var d = toSend[i];
      $("queueStatus").textContent = "Sending design " + (i + 1) + "/" + toSend.length + " to extension — " + d.filename;
      fill.style.width = Math.round((i / toSend.length) * 100) + "%";
      var blob = await DB.getBlob(d.id);
      if (!blob) { d.status = "error"; d.error = "File missing in this browser's storage — re-add the design."; continue; }
      var dataUrl = "data:" + (blob.type || "image/png") + ";base64," + await blobToBase64(blob);
      try {
        await bridgeCall("sendDesign", {
          design: {
            id: d.id, filename: d.filename, title: d.title, mainTag: d.mainTag, tags: d.tags,
            description: d.description, mature: !!d.mature, colorMode: d.colorMode,
            products: LIB.normalizeProducts(d.products), defaultColor: LIB.normalizeDefaultColor(d.defaultColor),
            attempts: d.attempts || 0,
            trademarkFlags: d.trademarkFlags || [], status: "ready"
          },
          dataUrl: dataUrl
        }, 60000);
        d.status = "queued"; d.error = "";
      } catch (e) {
        d.status = "error"; d.error = "Send to extension failed: " + e.message;
      }
      saveDesigns();
    }
    fill.style.width = "100%";
    var sentCount = toSend.filter(function (d) { return d.status === "queued"; }).length;
    var startError = "";
    try {
      var activeProfile = profiles.find(function (pr) { return pr.id === settings.activeProfileId; });
      await bridgeCall("startQueue", {
        mode: settings.mode, delaySeconds: settings.delaySeconds,
        dailyCapWarn: settings.dailyCapWarn, uploadUrl: settings.uploadUrl,
        includeFlagged: settings.includeFlagged, maxRetries: settings.maxRetries,
        profileId: activeProfile ? activeProfile.id : "",
        profileName: activeProfile ? activeProfile.storeName : ""
      }, 15000);
      $("queueStatus").textContent = "▶ Queue started in the extension (" + settings.mode + " mode, " + sentCount + " design(s) sent" +
        (flaggedSkipped ? ", " + flaggedSkipped + " trademark-flagged skipped" : "") +
        "). Switch to the TeePublic tab it opened; keep it open." +
        (settings.mode === "review" ? " Review mode stops before Publish — you publish." : "");
    } catch (e) {
      startError = e.message;
      $("queueStatus").textContent = "❌ Could not start queue: " + e.message;
    }
    setTimeout(function () { bar.style.display = "none"; fill.style.width = "0"; }, 1500);
    await renderDesigns();
    pollStatus();
    return { sent: sentCount, flaggedSkipped: flaggedSkipped, mode: settings.mode, error: startError || undefined };
  }
  async function queueAction(type) {
    if (!await pingExtension()) { $("queueStatus").textContent = "❌ Extension not detected."; return; }
    try {
      await bridgeCall(type, {}, 10000);
      $("queueStatus").textContent = "Sent: " + type;
    } catch (e) { $("queueStatus").textContent = "❌ " + e.message; }
    pollStatus();
  }
  async function pollStatus() {
    if (!connected) return;
    try {
      var r = await bridgeCall("getStatus", {}, 6000);
      extStatus = r;
      // merge extension statuses back into local designs
      var changed = false;
      (r.designs || []).forEach(function (ed) {
        var local = designs.find(function (d) { return d.id === ed.id; });
        if (local && (local.status !== ed.status || (ed.attempts || 0) !== (local.attempts || 0))) {
          local.status = ed.status; local.error = ed.error || ""; local.attempts = ed.attempts || 0; changed = true;
        }
      });
      if (changed) { saveDesigns(); if (!document.activeElement || !document.activeElement.closest("#designsList")) renderDesigns(); }
      if (r.stats && r.stats.profileCounts) {
        var mergedProfiles = LIB.mergeProfileCounts(profiles, r.stats.profileCounts);
        if (JSON.stringify(mergedProfiles) !== JSON.stringify(profiles)) { profiles = mergedProfiles; saveProfiles(); renderProfiles(); }
      }
      if (r.researchCount != null && r.researchCount > 0) importResearch(true);
      renderConnection(); renderStats(); renderLog();
    } catch (e) { connected = false; renderConnection(); }
  }

  /* ---------- Design Generator (Gemini / OpenAI / Grok, BYOK) ---------- */
  var genResults = [];
  var genReference = null;   // {name, mimeType, base64, file}
  var genCancel = false;
  var genBusy = false;
  var PROVIDER_NOTES = {
    gemini: "💳 Gemini image: PAID, no free tier (~3–5¢/image at 1K). Billing must be enabled on your Google project. Uses your Gemini key from Settings. Best text spelling.",
    openai: "💳 OpenAI image: PAID per image, price varies by quality (low = cheapest). Uses your OpenAI key from Settings. Tries transparent background first; if the model rejects it, retries opaque and background removal cleans it.",
    grok: "💳 Grok (xAI) image: PAID, ~4–8¢/image. Uses your xAI key from Settings."
  };
  var QUALITY_OPTIONS = {
    gemini: [["1K", "1K (cheaper)"], ["2K", "2K (bigger, pricier)"]],
    openai: [["auto", "Auto quality"], ["low", "Low (cheapest)"], ["medium", "Medium"], ["high", "High (priciest)"]],
    grok: [["1k", "1K resolution"], ["2k", "2K resolution"]]
  };
  function syncGenKeysFromInputs() {
    settings.geminiKey = $("geminiKey").value.trim();
    settings.geminiImageModel = $("geminiImageModel").value.trim() || CONFIG.defaultGeminiImageModel;
    settings.openaiKey = $("openaiKey").value.trim();
    settings.openaiImageModel = $("openaiImageModel").value.trim() || CONFIG.defaultOpenAiImageModel;
    settings.grokKey = $("grokKey").value.trim();
    settings.grokImageModel = $("grokImageModel").value.trim() || CONFIG.defaultGrokImageModel;
    saveSettings();
  }
  function updateGenProviderUI() {
    var provider = $("genProvider").value;
    $("genProviderNote").textContent = PROVIDER_NOTES[provider] || "";
    var sel = $("genQuality");
    var prev = sel.value;
    sel.innerHTML = (QUALITY_OPTIONS[provider] || []).map(function (o) {
      return '<option value="' + o[0] + '">' + o[1] + "</option>";
    }).join("");
    if (prev && (QUALITY_OPTIONS[provider] || []).some(function (o) { return o[0] === prev; })) sel.value = prev;
    $("genQualityLabel").textContent = provider === "openai" ? "Quality" : "Resolution";
  }
  function base64ToBlob(base64, mimeType) {
    var bin = atob(base64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mimeType || "image/png" });
  }
  function networkError(provider, e) {
    return new Error(provider + " call failed from the browser (" + e.message + "). This can be network or CORS blocking the direct call — check your connection, key and model name in Settings, then retry.");
  }
  async function providerFetch(provider, url, options) {
    var res;
    try { res = await fetch(url, options); }
    catch (e) { throw networkError(provider, e); }
    var data = await res.json().catch(function () { return {}; });
    return { res: res, data: data };
  }
  async function generateWithGemini(prompt, opts) {
    if (!settings.geminiKey) throw new Error("Add your Gemini API key in Settings (step 4) first.");
    var model = settings.geminiImageModel || CONFIG.defaultGeminiImageModel;
    var url = CONFIG.geminiEndpoint + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(settings.geminiKey);
    function call(noImageConfig) {
      return providerFetch("Gemini", url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(LIB.buildGeminiImageRequest(prompt, {
          aspect: opts.aspect, imageSize: opts.quality, noImageConfig: noImageConfig,
          reference: genReference ? { mimeType: genReference.mimeType, data: genReference.base64 } : null
        }))
      });
    }
    var r = await call(false);
    if (!r.res.ok && r.res.status === 400) {
      // API may reject imageConfig fields — retry once without them
      $("genStatus").textContent = "Gemini rejected image options, retrying without them…";
      r = await call(true);
    }
    if (!r.res.ok) throw new Error(LIB.geminiImageError(r.res.status, r.data));
    var img = LIB.parseGeminiImageResponse(r.data);
    return base64ToBlob(img.base64, img.mimeType);
  }
  async function generateWithOpenAI(prompt, opts) {
    if (!settings.openaiKey) throw new Error("Add your OpenAI API key in Settings (step 4) first.");
    var model = settings.openaiImageModel || CONFIG.defaultOpenAiImageModel;
    var headers = { Authorization: "Bearer " + settings.openaiKey };
    if (genReference) {
      var form = new FormData();
      form.append("model", model);
      form.append("prompt", prompt);
      form.append("image", genReference.file, genReference.name || "reference.png");
      form.append("size", LIB.openAiSize(opts.aspect));
      var er = await providerFetch("OpenAI", CONFIG.openAiEditsEndpoint, { method: "POST", headers: headers, body: form });
      if (!er.res.ok) throw new Error(LIB.providerImageError("OpenAI (reference edit)", er.res.status, er.data));
      var eimg = LIB.parseB64ImageResponse(er.data, "OpenAI");
      if (eimg.base64) return base64ToBlob(eimg.base64, eimg.mimeType);
      return fetchImageUrl("OpenAI", eimg.url);
    }
    function call(transparent) {
      return providerFetch("OpenAI", CONFIG.openAiImagesEndpoint, {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, headers),
        body: JSON.stringify(LIB.buildOpenAiImageRequest(prompt, {
          model: model, aspect: opts.aspect, quality: opts.quality, transparent: transparent
        }))
      });
    }
    var r = await call(true);
    if (!r.res.ok && LIB.isTransparentBackgroundError(r.res.status, r.data)) {
      $("genStatus").textContent = "OpenAI model rejected transparent background — retrying opaque (background removal will clean it)…";
      r = await call(false);
    }
    if (!r.res.ok) throw new Error(LIB.providerImageError("OpenAI", r.res.status, r.data));
    var img = LIB.parseB64ImageResponse(r.data, "OpenAI");
    if (img.base64) return base64ToBlob(img.base64, img.mimeType);
    return fetchImageUrl("OpenAI", img.url);
  }
  async function fetchImageUrl(provider, url) {
    var res;
    try { res = await fetch(url); }
    catch (e) { throw networkError(provider, e); }
    if (!res.ok) throw new Error(provider + " image URL fetch failed (" + res.status + ") — URLs expire fast, generate again.");
    return res.blob();
  }
  async function generateWithGrok(prompt, opts) {
    if (!settings.grokKey) throw new Error("Add your Grok (xAI) API key in Settings (step 4) first.");
    var model = settings.grokImageModel || CONFIG.defaultGrokImageModel;
    var body = genReference
      ? LIB.buildGrokEditRequest(prompt, { model: model, aspect: opts.aspect, resolution: opts.quality, referenceMime: genReference.mimeType, referenceData: genReference.base64 })
      : LIB.buildGrokImageRequest(prompt, { model: model, aspect: opts.aspect, resolution: opts.quality });
    var url = genReference ? CONFIG.grokEditsEndpoint : CONFIG.grokImagesEndpoint;
    var r = await providerFetch("Grok", url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + settings.grokKey },
      body: JSON.stringify(body)
    });
    if (!r.res.ok) throw new Error(LIB.providerImageError(genReference ? "Grok (reference edit)" : "Grok", r.res.status, r.data));
    var img = LIB.parseB64ImageResponse(r.data, "Grok");
    if (img.base64) return base64ToBlob(img.base64, img.mimeType);
    return fetchImageUrl("Grok", img.url); // ephemeral URL: fetch immediately
  }
  function generateOne(provider, prompt, opts) {
    if (provider === "openai") return generateWithOpenAI(prompt, opts);
    if (provider === "grok") return generateWithGrok(prompt, opts);
    return generateWithGemini(prompt, opts);
  }
  /* ----- post-processing: BG removal + trim + export size ----- */
  function loadBitmap(blob) {
    if (window.createImageBitmap) return createImageBitmap(blob);
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Could not decode generated image")); };
      img.src = url;
    });
  }
  function canvasToBlob(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error("PNG export failed")); }, "image/png");
    });
  }
  async function processGenerated(blob, opts) {
    return processImageBlob(blob, {
      removeBg: opts.removeBg, tolerance: opts.tolerance,
      resize: true, exportSize: opts.exportSize
    });
  }
  async function refreshGenResult(r) {
    var processed = await processGenerated(r.originalBlob, r);
    r.processedBlob = processed.blob;
    r.width = processed.width; r.height = processed.height;
    if (r.previewUrl) URL.revokeObjectURL(r.previewUrl);
    r.previewUrl = URL.createObjectURL(processed.blob);
  }
  function renderGenResults() {
    $("genResults").innerHTML = genResults.map(function (r) {
      return '<article class="gen-result" data-gen-id="' + r.id + '">' +
        '<img alt="generated design" src="' + esc(r.previewUrl) + '">' +
        '<p class="gen-meta">' + esc(r.filename) + " · " + esc(r.provider) + " · " + r.width + "×" + r.height +
        (r.added ? " · ✅ in queue" : "") + "</p>" +
        '<label class="check"><input type="checkbox" data-gen-field="removeBg"' + (r.removeBg ? " checked" : "") + "> Remove BG</label>" +
        '<label class="check">Tolerance <span class="count">' + r.tolerance + '</span></label>' +
        '<input type="range" min="5" max="90" step="1" value="' + r.tolerance + '" data-gen-field="tolerance">' +
        '<div class="btnrow">' +
        '<button class="btn btn-primary" data-gen-action="add">➕ Add to queue</button>' +
        '<button class="btn" data-gen-action="download">⬇ PNG</button>' +
        '<button class="btn" data-gen-action="regen">🔄 Regenerate</button>' +
        '<button class="btn btn-danger" data-gen-action="remove">✕</button>' +
        "</div></article>";
    }).join("");
  }
  function readGenOpts() {
    return {
      idea: $("genIdea").value.trim(),
      exactText: $("genExactText").value.trim(),
      style: $("genStyle").value,
      customStyle: $("genCustomStyle").value.trim(),
      provider: $("genProvider").value,
      colorMode: $("genColorMode").value,
      aspect: $("genAspect").value,
      quality: $("genQuality").value,
      exportSize: $("genExportSize").value,
      removeBg: $("genRemoveBg").checked,
      tolerance: parseInt($("genBgTolerance").value, 10) || 32,
      count: Math.min(8, Math.max(1, parseInt($("genCount").value, 10) || 1))
    };
  }
  async function makeGenResult(opts, index) {
    var prompt = LIB.buildDesignPrompt({
      idea: opts.idea, exactText: opts.exactText, style: opts.style, customStyle: opts.customStyle,
      colorMode: opts.colorMode, variationIndex: index, hasReference: !!genReference
    });
    var blob = await generateOne(opts.provider, prompt, opts);
    var r = {
      id: LIB.uid(), originalBlob: blob, processedBlob: null, previewUrl: "",
      prompt: prompt, provider: opts.provider, index: index,
      idea: opts.idea, exactText: opts.exactText, colorMode: opts.colorMode,
      removeBg: opts.removeBg, tolerance: opts.tolerance, exportSize: opts.exportSize,
      filename: LIB.generatedFilename(opts.idea, opts.exactText, index),
      added: false, width: 0, height: 0, opts: opts
    };
    await refreshGenResult(r);
    return r;
  }
  async function runGeneration() {
    if (genBusy) return [];
    syncGenKeysFromInputs();
    var opts = readGenOpts();
    if (!opts.idea && !genReference) { $("genStatus").textContent = "✏️ Write a niche / idea first (or add a reference image)."; return []; }
    genBusy = true; genCancel = false;
    $("btnGenerate").disabled = true;
    $("btnGenCancel").style.display = "";
    var bar = $("genProgress"), fill = $("genProgressBar");
    bar.style.display = "block";
    var done = 0, errors = [], fresh = [];
    for (var i = 0; i < opts.count; i++) {
      if (genCancel) { $("genStatus").textContent = "⏹ Cancelled after " + done + " design(s)."; break; }
      $("genStatus").textContent = "🎨 Generating " + (i + 1) + "/" + opts.count + " with " + opts.provider + "… (paid per image, can take 10–60s each)";
      fill.style.width = Math.round((i / opts.count) * 100) + "%";
      try {
        var r = await makeGenResult(opts, i);
        fresh.push(r);
        genResults.unshift(r);
        renderGenResults();
        done++;
      } catch (e) {
        errors.push(e.message);
        $("genStatus").textContent = "❌ Variation " + (i + 1) + ": " + e.message;
        if (/API key|billing|invalid|quota/i.test(e.message)) break; // same error would repeat
      }
    }
    fill.style.width = "100%";
    if (!genCancel) {
      $("genStatus").textContent = done
        ? "✅ Generated " + done + " design(s). Check text spelling, preview on black/white, then ➕ Add to queue."
        : "❌ Nothing generated. " + (errors[0] || "");
    }
    setTimeout(function () { bar.style.display = "none"; fill.style.width = "0"; }, 1200);
    $("btnGenerate").disabled = false;
    $("btnGenCancel").style.display = "none";
    genBusy = false;
    if (!fresh.length && errors.length) throw new Error(errors[0]);
    return fresh;
  }

  /* ---------- one-click pipeline (v1.2) ----------
     Generate -> Remove BG -> Queue -> AI listing -> trademark check ->
     send to extension + start (publish mode respected; Review never
     auto-publishes; flagged designs skipped + reported). */
  var pipelineBusy = false;
  async function runPipeline() {
    if (pipelineBusy || genBusy) return;
    syncGenKeysFromInputs();
    syncListingKeysFromInputs();
    syncDefaultsFromInputs();
    readQueueSettings();
    var opts = readGenOpts();
    var designKey = opts.provider === "openai" ? settings.openaiKey
      : opts.provider === "grok" ? settings.grokKey : settings.geminiKey;
    // Preflight BEFORE spending money on generation
    if (!opts.idea && !genReference) { $("genStatus").textContent = "✏️ Pipeline: write a niche / idea first (or add a reference image)."; return; }
    if (!designKey) { $("genStatus").textContent = "❌ Pipeline stopped: add your " + listingProviderName(opts.provider) + " API key in Settings (step 4) first — nothing generated, nothing charged."; return; }
    if (!listingKeyFor(settings.listingProvider)) {
      $("genStatus").textContent = "❌ Pipeline stopped: AI listing needs your " + listingProviderName(settings.listingProvider) +
        " API key (Settings, step 4), or change the listing provider in step 2. Nothing generated, nothing charged.";
      return;
    }
    if (!await pingExtension()) {
      $("genStatus").textContent = "❌ Pipeline stopped: extension not detected in this browser — install it, reload, then run the pipeline. Nothing generated, nothing charged.";
      return;
    }
    pipelineBusy = true;
    $("btnPipeline").disabled = true;
    $("btnGenerate").disabled = true;
    var ctx = { generated: [], queued: [] };
    try {
      await LIB.runPipelineStages([
        { name: "generate", label: "🎨 Generating designs", run: async function () {
            ctx.generated = await runGeneration();
            if (!ctx.generated.length) throw new Error("No designs were generated");
            return ctx.generated.length;
        } },
        { name: "removeBg", label: "🧹 Removing backgrounds", run: async function () {
            for (var i = 0; i < ctx.generated.length; i++) {
              var r = ctx.generated[i];
              r.removeBg = true;
              await refreshGenResult(r);
            }
            renderGenResults();
            return ctx.generated.length;
        } },
        { name: "queue", label: "➕ Adding to queue", run: async function () {
            for (var i = 0; i < ctx.generated.length; i++) {
              ctx.queued.push(await addGenResultToQueue(ctx.generated[i], { skipAi: true, skipScroll: true }));
            }
            return ctx.queued.length;
        } },
        { name: "listing", label: "🤖 AI listing (title/tags/description)", run: async function () {
            var done = await aiForList(ctx.queued.slice(), $("genStatus"));
            if (!done) throw new Error("AI listing failed for every design");
            return done;
        } },
        { name: "trademark", label: "🛡 Trademark check", run: async function () {
            var flagged = [];
            ctx.queued.forEach(function (d) {
              refreshFlags(d);
              if ((d.trademarkFlags || []).length && !settings.includeFlagged) flagged.push(d.filename + " (" + d.trademarkFlags.join(", ") + ")");
              else if (!LIB.validateDesign(d).length) d.status = "ready";
            });
            saveDesigns();
            await renderDesigns();
            ctx.flagged = flagged;
            if (flagged.length === ctx.queued.length) {
              throw new Error("All " + flagged.length + " design(s) are trademark-flagged and were NOT sent: " + flagged.join(" · ") +
                ". Edit them in step 2 or tick 'include flagged' in step 3.");
            }
            return flagged.length;
        } },
        { name: "send", label: "🚀 Sending to TeePublic", run: async function () {
            var summary = await startQueue();
            if (!summary || !summary.sent) throw new Error((summary && summary.error) || "Nothing was sent to the extension");
            ctx.summary = summary;
            return summary.sent;
        } }
      ], ctx, function (ev) {
        if (ev.state === "running") $("genStatus").textContent = "🚀 Pipeline " + (ev.index + 1) + "/" + ev.total + ": " + ev.label + "…";
      });
      $("genStatus").textContent = "✅ Pipeline done: " + ctx.summary.sent + " design(s) sent to TeePublic in " + ctx.summary.mode + " mode" +
        (ctx.flagged && ctx.flagged.length ? "; " + ctx.flagged.length + " trademark-flagged skipped (" + ctx.flagged.join(" · ") + ")" : "") +
        (ctx.summary.mode === "review" ? ". Review mode: check the TeePublic tab and click Publish yourself." : ". Watch the TeePublic tab.");
    } catch (e) {
      $("genStatus").textContent = "❌ Pipeline stopped at stage '" + (e.pipelineStage || "?") + "': " + e.message +
        " Designs already in the queue stay saved — fix the problem and use 🚀 List all ready on TeePublic (step 3).";
    }
    $("btnPipeline").disabled = false;
    $("btnGenerate").disabled = false;
    pipelineBusy = false;
  }
  function syncDefaultsFromInputs() {
    settings.defaultTags = $("defaultTags").value;
    settings.descriptionTemplate = $("descTemplate").value;
    settings.niche = $("nicheInput").value;
    saveSettings();
  }

  async function addGenResultToQueue(r, opts) {
    opts = opts || {};
    settings.defaultTags = $("defaultTags").value;
    settings.descriptionTemplate = $("descTemplate").value;
    settings.niche = $("nicheInput").value;
    saveSettings();
    var meta = LIB.metadataFromFilename(r.filename, settings);
    var d = refreshFlags(Object.assign({
      id: LIB.uid(), filename: r.filename, width: r.width, height: r.height,
      status: "draft", error: "", addedAt: new Date().toISOString(),
      warning: r.exactText ? "AI-generated — check the text spelling (\"" + r.exactText + "\") before publishing." : "AI-generated — check the artwork before publishing."
    }, meta, { mature: false, colorMode: r.colorMode, attempts: 0,
      products: LIB.normalizeProducts(settings.defaultProducts), defaultColor: settings.defaultColor || "auto" }));
    await DB.putBlob(d.id, r.processedBlob);
    designs.push(d);
    r.added = true;
    saveDesigns();
    renderGenResults();
    await renderDesigns();
    if (!opts.skipAi && $("genAiMeta").checked && listingKeyFor(settings.listingProvider || "gemini")) {
      $("genStatus").textContent = "🤖 Running AI title/tags for " + r.filename + "…";
      try {
        applyMeta(d, await aiGenerate(d));
        saveDesigns();
        await renderDesigns();
        $("genStatus").textContent = "✅ Added to queue with AI title/tags — review in step 2.";
      } catch (e) {
        $("genStatus").textContent = "✅ Added to queue (filename title/tags). AI metadata failed: " + e.message;
      }
    } else if (!opts.skipAi) {
      $("genStatus").textContent = "✅ Added to queue — review title/tags in step 2, then publish in step 3.";
    }
    if (!opts.skipScroll) {
      var step2 = $("designsList");
      if (step2 && step2.scrollIntoView) step2.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    return d;
  }
  function downloadBlob(name, blob) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function initGenerator() {
    $("genProvider").value = settings.genProvider || "gemini";
    updateGenProviderUI();
    $("genProvider").addEventListener("change", function () {
      settings.genProvider = $("genProvider").value;
      saveSettings();
      updateGenProviderUI();
    });
    $("genStyle").addEventListener("change", function () {
      $("genCustomStyleWrap").style.display = $("genStyle").value === "custom" ? "" : "none";
    });
    $("genBgTolerance").addEventListener("input", function () {
      $("genBgToleranceVal").textContent = $("genBgTolerance").value;
    });
    document.querySelectorAll(".gen-preview-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        $("genResults").className = "gen-results preview-" + b.getAttribute("data-preview");
      });
    });
    $("btnGenRef").addEventListener("click", function () { $("genRefInput").click(); });
    $("genRefInput").addEventListener("change", async function () {
      var file = $("genRefInput").files[0];
      if (!file) return;
      genReference = { name: file.name, mimeType: file.type || "image/png", file: file, base64: await blobToBase64(file) };
      $("genRefName").textContent = "🖼 " + file.name + " (inspiration only — original variation)";
      $("btnGenRefClear").style.display = "";
      $("genRefInput").value = "";
    });
    $("btnGenRefClear").addEventListener("click", function () {
      genReference = null;
      $("genRefName").textContent = "";
      $("btnGenRefClear").style.display = "none";
    });
    $("btnGenerate").addEventListener("click", function () { runGeneration().catch(function () {}); });
    $("btnPipeline").addEventListener("click", function () { runPipeline(); });
    $("btnGenCancel").addEventListener("click", function () { genCancel = true; });
    $("genResults").addEventListener("click", async function (e) {
      var btn = e.target.closest("[data-gen-action]");
      if (!btn) return;
      var card = btn.closest(".gen-result");
      var r = genResults.find(function (x) { return x.id === card.getAttribute("data-gen-id"); });
      if (!r) return;
      var action = btn.getAttribute("data-gen-action");
      if (action === "add") { syncListingKeysFromInputs(); addGenResultToQueue(r); }
      else if (action === "download") downloadBlob(r.filename, r.processedBlob);
      else if (action === "remove") {
        genResults = genResults.filter(function (x) { return x.id !== r.id; });
        if (r.previewUrl) URL.revokeObjectURL(r.previewUrl);
        renderGenResults();
      } else if (action === "regen") {
        if (genBusy) return;
        syncGenKeysFromInputs();
        genBusy = true;
        $("genStatus").textContent = "🔄 Regenerating " + r.filename + "…";
        try {
          var fresh = await makeGenResult(r.opts, r.index + genResults.length + 1);
          fresh.filename = r.filename;
          genResults[genResults.indexOf(r)] = fresh;
          renderGenResults();
          $("genStatus").textContent = "✅ Regenerated " + r.filename + ".";
        } catch (err) {
          $("genStatus").textContent = "❌ Regenerate failed: " + err.message;
        }
        genBusy = false;
      }
    });
    $("genResults").addEventListener("change", async function (e) {
      var field = e.target.getAttribute("data-gen-field");
      if (!field) return;
      var card = e.target.closest(".gen-result");
      var r = genResults.find(function (x) { return x.id === card.getAttribute("data-gen-id"); });
      if (!r) return;
      if (field === "removeBg") r.removeBg = e.target.checked;
      if (field === "tolerance") r.tolerance = parseInt(e.target.value, 10) || 32;
      try { await refreshGenResult(r); renderGenResults(); }
      catch (err) { $("genStatus").textContent = "❌ Reprocess failed: " + err.message; }
    });
  }


  /* ---------- v1.3: ZIP download, research, profiles ---------- */
  async function downloadZip(filename, files) {
    var bytes = LIB.buildZip(files);
    downloadBlob(filename, new Blob([bytes], { type: "application/zip" }));
  }
  async function blobBytes(blob) { return new Uint8Array(await blob.arrayBuffer()); }
  async function downloadQueueZip() {
    if (!designs.length) { $("queueStatus").textContent = "No designs in the queue to zip."; return; }
    var files = [], missing = 0;
    for (var i = 0; i < designs.length; i++) {
      var d = designs[i];
      var blob = await DB.getBlob(d.id);
      if (!blob) { missing++; continue; }
      var base = LIB.sanitizeZipFilename((d.title || d.filename || "design").replace(/\.[a-z0-9]+$/i, ""));
      files.push({ name: base + ".png", data: await blobBytes(blob) });
    }
    files.push({ name: "metadata.csv", data: LIB.designsToCSV(designs) });
    await downloadZip("teepublic-designs.zip", files);
    $("queueStatus").textContent = "⬇ ZIP downloaded: " + (files.length - 1) + " design(s) + metadata.csv" + (missing ? " (" + missing + " missing file(s) skipped)" : "") + ".";
  }
  async function downloadGeneratedZip() {
    if (!genResults.length) { $("genStatus").textContent = "No generated designs yet — generate some first."; return; }
    var files = [];
    for (var i = 0; i < genResults.length; i++) {
      files.push({ name: genResults[i].filename, data: await blobBytes(genResults[i].processedBlob) });
    }
    await downloadZip("generated-designs.zip", files);
    $("genStatus").textContent = "⬇ ZIP downloaded: " + files.length + " generated design(s).";
  }
  function renderResearch() {
    $("researchCount").textContent = research.length + " collected design(s)";
    $("researchList").innerHTML = research.slice(-60).reverse().map(function (r) {
      return '<div class="research-item"><a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title) + "</a>" +
        '<span class="meta">' + esc(r.keyword || "") + (r.tags.length ? " · " + esc(r.tags.join(", ")) : "") + "</span>" +
        '<span class="spacer"></span><button class="btn btn-ghost" data-research-remove="' + esc(r.url) + '">✕</button></div>';
    }).join("") || '<p class="hint">Nothing collected yet. Open TeePublic search, click 🔎 Collect in the extension panel, come back here.</p>';
    $("nicheIdeas").innerHTML = nicheIdeas.map(function (idea, i) {
      return '<article class="idea-card"><h4>💡 ' + esc(idea.niche || "Idea " + (i + 1)) + "</h4>" +
        (idea.angle ? "<p>" + esc(idea.angle) + "</p>" : "") +
        '<p class="prompt">' + esc(idea.designPrompt) + "</p>" +
        (idea.exactText ? "<p>Text: <strong>" + esc(idea.exactText) + "</strong></p>" : "") +
        (idea.mainTag ? "<p>Main tag: <strong>" + esc(idea.mainTag) + "</strong></p>" : "") +
        '<div class="btnrow"><button class="btn btn-primary" data-idea-send="' + i + '">🎨 Send to Design Generator</button>' +
        '<button class="btn" data-idea-copy="' + i + '">📋 Copy prompt</button></div></article>';
    }).join("");
  }
  var importingResearch = false;
  async function importResearch(quiet) {
    if (importingResearch || !connected) return 0;
    importingResearch = true;
    try {
      var r = await bridgeCall("getResearch", {}, 10000);
      var before = research.length;
      research = LIB.dedupeResearch(research.concat(r.items || []));
      saveResearch();
      renderResearch();
      var added = research.length - before;
      if (!quiet || added) {
        $("researchStatus").textContent = "🔎 Research: " + research.length + " design(s) collected" +
          (added ? " (" + added + " new imported from extension)" : "") + ". Titles only — no sales data.";
      }
      return added;
    } catch (e) {
      if (!quiet) $("researchStatus").textContent = "❌ Import failed: " + e.message;
      return 0;
    } finally { importingResearch = false; }
  }
  async function aiText(provider, prompt) {
    provider = provider || settings.listingProvider || "gemini";
    var name = listingProviderName(provider);
    var key = listingKeyFor(provider);
    if (!key) throw new Error("Add your " + name + " API key in Settings (step 4) first.");
    if (provider === "gemini") {
      var url = CONFIG.geminiEndpoint + encodeURIComponent(settings.geminiModel || CONFIG.defaultGeminiModel) +
        ":generateContent?key=" + encodeURIComponent(key);
      var gr = await providerFetch("Gemini", url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.8 } })
      });
      if (!gr.res.ok) throw new Error(LIB.providerApiError("Gemini", gr.res.status, gr.data));
      var text = gr.data.candidates && gr.data.candidates[0] && gr.data.candidates[0].content &&
        gr.data.candidates[0].content.parts && gr.data.candidates[0].content.parts.map(function (x) { return x.text || ""; }).join("");
      if (!text) throw new Error("Gemini returned an empty response");
      return text;
    }
    var model = provider === "grok" ? (settings.grokChatModel || CONFIG.defaultGrokChatModel)
      : (settings.openaiChatModel || CONFIG.defaultOpenAiChatModel);
    var endpoint = provider === "grok" ? CONFIG.grokChatEndpoint : CONFIG.openAiChatEndpoint;
    var r = await providerFetch(name, endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        model: model, temperature: 0.8, response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You analyse print-on-demand niche titles. Reply with strict JSON only." },
          { role: "user", content: prompt }
        ]
      })
    });
    if (!r.res.ok) throw new Error(LIB.providerApiError(name, r.res.status, r.data));
    var msg = r.data.choices && r.data.choices[0] && r.data.choices[0].message;
    var content = msg && msg.content;
    var out = typeof content === "string" ? content
      : (Array.isArray(content) ? content.map(function (x) { return (x && x.text) || ""; }).join("") : "");
    if (!out) throw new Error(name + " returned an empty response");
    return out;
  }
  async function runAiNiches() {
    syncListingKeysFromInputs();
    if (!research.length) { $("researchStatus").textContent = "Collect some designs first (Open TeePublic search → 🔎 Collect in the extension panel)."; return; }
    var provider = settings.listingProvider || "gemini";
    $("researchStatus").textContent = "🤖 " + listingProviderName(provider) + " analysing " + Math.min(research.length, 100) + " collected title(s)…";
    try {
      var text = await aiText(provider, LIB.buildNichePrompt(research, $("researchKeyword").value.trim()));
      nicheIdeas = LIB.parseNicheAnalysis(text);
      renderResearch();
      $("researchStatus").textContent = "✅ " + nicheIdeas.length + " original idea(s) from collected titles. Ideas, not sales facts — check trademarks/originality before publishing.";
    } catch (e) {
      $("researchStatus").textContent = "❌ AI niche analysis failed: " + e.message;
    }
  }
  function renderDefaultProducts() {
    var defaults = LIB.normalizeProducts(settings.defaultProducts);
    $("defaultProducts").innerHTML = LIB.PRODUCTS.map(function (prod) {
      return '<label class="check"><input type="checkbox" data-default-product="' + prod.key + '"' +
        (defaults[prod.key] ? " checked" : "") + "> " + esc(prod.label) + "</label>";
    }).join("");
    $("defaultColor").value = settings.defaultColor || "auto";
  }
  function readDefaultProducts() {
    var out = {};
    document.querySelectorAll("[data-default-product]").forEach(function (c) {
      out[c.getAttribute("data-default-product")] = c.checked;
    });
    settings.defaultProducts = LIB.normalizeProducts(out);
    settings.defaultColor = $("defaultColor").value || "auto";
    saveSettings();
    return settings;
  }
  function renderProfiles() {
    var cap = settings.dailyCapWarn || CONFIG.defaultDailyCapWarn;
    $("activeProfile").innerHTML = '<option value="">— none —</option>' + profiles.map(function (pr) {
      return '<option value="' + esc(pr.id) + '"' + (settings.activeProfileId === pr.id ? " selected" : "") + ">" +
        esc(pr.storeName) + " (" + esc(pr.status) + ")</option>";
    }).join("");
    $("profilesList").innerHTML = profiles.map(function (pr) {
      var st = LIB.profileCapStatus(pr, cap);
      return '<div class="research-item"><strong>' + esc(pr.storeName) + "</strong>" +
        '<span class="badge ' + (pr.status === "active" ? "published" : "error") + '">' + esc(pr.status) + "</span>" +
        '<span class="meta">published today: ' + st.count + "/" + st.cap +
        (st.overCap ? " ⚠ cap warning reached" : "") +
        (pr.notes ? " · " + esc(pr.notes) : "") + "</span>" +
        '<span class="spacer"></span>' +
        '<button class="btn btn-ghost" data-profile-toggle="' + esc(pr.id) + '">' + (pr.status === "active" ? "Close" : "Activate") + "</button>" +
        '<button class="btn btn-ghost" data-profile-remove="' + esc(pr.id) + '">✕</button></div>';
    }).join("") || '<p class="hint">No profiles yet — add your store name above (never a password).</p>';
  }

  /* ---------- wire UI ---------- */
  function init() {
    document.title = CONFIG.brand;
    $("brandTitle").textContent = CONFIG.brand;
    $("brandTagline").textContent = CONFIG.tagline;
    if ($("versionLabel")) $("versionLabel").textContent = "v" + CONFIG.version;
    $("defaultTags").value = settings.defaultTags;
    $("descTemplate").value = settings.descriptionTemplate;
    $("nicheInput").value = settings.niche;
    $("delayInput").value = settings.delaySeconds;
    $("dailyCapInput").value = settings.dailyCapWarn;
    $("uploadUrlInput").value = settings.uploadUrl;
    $("includeFlagged").checked = !!settings.includeFlagged;
    $("geminiKey").value = settings.geminiKey;
    $("geminiModel").value = settings.geminiModel;
    $("geminiImageModel").value = settings.geminiImageModel;
    $("openaiKey").value = settings.openaiKey;
    $("openaiImageModel").value = settings.openaiImageModel;
    $("grokKey").value = settings.grokKey;
    $("grokImageModel").value = settings.grokImageModel;
    $("openaiChatModel").value = settings.openaiChatModel;
    $("grokChatModel").value = settings.grokChatModel;
    $("listingProvider").value = settings.listingProvider || "gemini";
    $("autoRemoveBg").checked = !!settings.autoRemoveBg;
    $("bgResize").checked = settings.bgResize !== false;
    $("bgTolerance").value = settings.bgTolerance;
    $("bgToleranceVal").textContent = settings.bgTolerance;
    $("bannedWords").value = settings.bannedWords;
    $("maxRetriesInput").value = settings.maxRetries == null ? CONFIG.defaultMaxRetries : settings.maxRetries;
    $("searchUrlTemplate").value = settings.searchUrlTemplate || CONFIG.defaultSearchUrlTemplate;
    var modeEl = document.querySelector('input[name="mode"][value="' + settings.mode + '"]');
    if (modeEl) modeEl.checked = true;

    var dz = $("dropzone"), fi = $("fileInput");
    dz.addEventListener("click", function () { fi.click(); });
    fi.addEventListener("change", function () { addFiles(Array.prototype.slice.call(fi.files)); fi.value = ""; });
    ["dragenter", "dragover"].forEach(function (t) {
      dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.add("drag"); });
    });
    ["dragleave", "drop"].forEach(function (t) {
      dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.remove("drag"); });
    });
    dz.addEventListener("drop", function (e) {
      addFiles(Array.prototype.slice.call(e.dataTransfer.files || []));
    });
    $("autoRemoveBg").addEventListener("change", function () {
      settings.autoRemoveBg = $("autoRemoveBg").checked; saveSettings();
      $("bgStatus").textContent = settings.autoRemoveBg
        ? "🧹 Auto-remove BG ON: new uploads get background removal (originals kept for restore)."
        : "Auto-remove BG off. Use 🧹 Remove BG per design or Remove BG — all designs.";
    });
    $("bgResize").addEventListener("change", function () {
      settings.bgResize = $("bgResize").checked; saveSettings();
    });
    $("bgTolerance").addEventListener("input", function () {
      settings.bgTolerance = parseInt($("bgTolerance").value, 10) || 32;
      $("bgToleranceVal").textContent = settings.bgTolerance;
      saveSettings();
    });
    $("btnRemoveBgAll").addEventListener("click", function () { removeBgAll(); });
    $("listingProvider").addEventListener("change", function () {
      settings.listingProvider = $("listingProvider").value; saveSettings();
      $("listingProviderNote").textContent = "AI listing via " + listingProviderName(settings.listingProvider) +
        " — same API key as the Design Generator (Settings, step 4). The AI looks at the design image where the provider supports it.";
    });

    function syncDefaults() {
      settings.defaultTags = $("defaultTags").value;
      settings.descriptionTemplate = $("descTemplate").value;
      settings.niche = $("nicheInput").value;
      saveSettings();
    }
    ["defaultTags", "descTemplate", "nicheInput"].forEach(function (id) {
      $(id).addEventListener("change", syncDefaults);
    });

    $("btnGenFilename").addEventListener("click", async function () {
      syncDefaults();
      designs.forEach(function (d) { applyMeta(d, LIB.metadataFromFilename(d.filename, settings)); });
      saveDesigns(); await renderDesigns();
      $("aiStatus").textContent = "✏️ Titles/tags/descriptions generated from filenames for " + designs.length + " design(s).";
    });
    $("btnApplyDefaults").addEventListener("click", async function () {
      syncDefaults();
      designs.forEach(function (d) {
        d.tags = LIB.dedupeTags(LIB.splitTags(d.tags).concat(LIB.splitTags(settings.defaultTags)), d.mainTag);
        if (!d.description) d.description = settings.descriptionTemplate.replace(/\{title\}/g, d.title);
        refreshFlags(d);
      });
      saveDesigns(); await renderDesigns();
    });
    $("btnGenAiAll").addEventListener("click", function () {
      syncDefaults(); syncListingKeysFromInputs();
      aiForList(designs.slice()).catch(function () {});
    });
    $("btnGenAiSelected").addEventListener("click", function () {
      syncDefaults(); syncListingKeysFromInputs();
      var ids = Array.prototype.slice.call(document.querySelectorAll(".design-select:checked"))
        .map(function (c) { return c.getAttribute("data-id"); });
      aiForList(designs.filter(function (d) { return ids.indexOf(d.id) >= 0; })).catch(function () {});
    });
    $("selectAll").addEventListener("change", function () {
      document.querySelectorAll(".design-select").forEach(function (c) { c.checked = $("selectAll").checked; });
    });

    $("designsList").addEventListener("change", async function (e) {
      var card = e.target.closest(".design");
      if (!card) return;
      var d = designs.find(function (x) { return x.id === card.getAttribute("data-id"); });
      if (!d) return;
      var productKey = e.target.getAttribute("data-product");
      if (productKey) {
        d.products = LIB.normalizeProducts(d.products);
        d.products[productKey] = e.target.checked;
        saveDesigns();
        return;
      }
      if (e.target.getAttribute("data-bg-field") === "tolerance") {
        d.bgTolerance = parseInt(e.target.value, 10) || 32;
        saveDesigns();
        await renderDesigns();
        return;
      }
      var field = e.target.getAttribute("data-field");
      if (field) {
        if (field === "tags") d.tags = LIB.dedupeTags(e.target.value, d.mainTag);
        else if (field === "mature") { d.mature = e.target.value === "yes"; d.matureFromAi = false; }
        else d[field] = e.target.value;
        var c = LIB.clampDesign(d);
        d.title = c.title; d.mainTag = c.mainTag; d.tags = c.tags; d.description = c.description;
        d.products = c.products; d.defaultColor = c.defaultColor;
        refreshFlags(d);
        saveDesigns();
        await renderDesigns();
      }
    });
    $("designsList").addEventListener("click", async function (e) {
      var btn = e.target.closest("[data-action]");
      if (!btn) return;
      var card = btn.closest(".design");
      var d = designs.find(function (x) { return x.id === card.getAttribute("data-id"); });
      if (!d) return;
      var action = btn.getAttribute("data-action");
      if (action === "remove") {
        designs = designs.filter(function (x) { return x.id !== d.id; });
        await DB.deleteBlob(d.id);
        await DB.deleteBlob(d.id + "__orig");
        invalidateThumb(d);
        saveDesigns(); await renderDesigns();
      } else if (action === "remove-bg") {
        btn.disabled = true;
        $("bgStatus").textContent = "🧹 Removing background — " + d.filename + "…";
        try { await removeBgForDesign(d, {}); }
        catch (err) { $("bgStatus").textContent = "❌ BG removal failed for " + d.filename + ": " + err.message; await renderDesigns(); }
      } else if (action === "restore-original") {
        await restoreOriginal(d);
      } else if (action === "toggle-ready") {
        d.status = d.status === "ready" ? "draft" : "ready";
        saveDesigns(); await renderDesigns();
      } else if (action === "retry") {
        d.status = "ready"; d.attempts = 0; d.error = "";
        refreshFlags(d);
        saveDesigns(); await renderDesigns();
        $("queueStatus").textContent = "↻ Re-sending " + d.filename + " to TeePublic…";
        startQueue({ onlyIds: [d.id] });
      } else if (action === "ai") {
        syncDefaults(); syncListingKeysFromInputs();
        aiForList([d]).catch(function () {});
      }
    });

    $("btnCsvTemplate").addEventListener("click", function () {
      download("teepublic-listings-template.csv",
        "filename,title,description,main_tag,tags\n" +
        'funny-cat.png,"Funny Cat Astronaut","A funny cat in space, great gift for cat lovers.",funny cat,"cat|astronaut|space|funny|gift"\n', "text/csv");
    });
    $("btnCsvImport").addEventListener("click", function () { $("csvInput").click(); });
    $("csvInput").addEventListener("change", async function () {
      var file = $("csvInput").files[0];
      if (!file) return;
      var rows = LIB.parseDesignsCSV(await file.text());
      var matched = 0;
      rows.forEach(function (r) {
        var d = designs.find(function (x) { return x.filename.toLowerCase() === r.filename.toLowerCase(); });
        if (!d) return;
        if (r.title) d.title = r.title;
        if (r.description) d.description = r.description;
        if (r.mainTag) d.mainTag = r.mainTag;
        if (r.tags.length) d.tags = r.tags;
        d.mature = r.mature;
        if (["dark", "light", "any"].indexOf(r.colorMode) >= 0) d.colorMode = r.colorMode;
        var c = LIB.clampDesign(d);
        d.title = c.title; d.mainTag = c.mainTag; d.tags = c.tags; d.description = c.description;
        refreshFlags(d);
        matched++;
      });
      saveDesigns(); await renderDesigns();
      $("aiStatus").textContent = "⬆ CSV imported: " + matched + "/" + rows.length + " row(s) matched a design by filename.";
      $("csvInput").value = "";
    });
    $("btnCsvExport").addEventListener("click", function () {
      download("teepublic-queue.csv", LIB.designsToCSV(designs), "text/csv");
    });

    $("btnStart").addEventListener("click", function () { startQueue(); });
    $("btnListAll").addEventListener("click", function () { startQueue(); });
    $("btnPause").addEventListener("click", function () { queueAction("pauseQueue"); });
    $("btnResume").addEventListener("click", function () { queueAction("resumeQueue"); });
    $("btnStop").addEventListener("click", function () { queueAction("stopQueue"); });

    $("btnClearDone").addEventListener("click", async function () {
      var keep = [];
      for (var i = 0; i < designs.length; i++) {
        if (["published", "skipped", "error"].indexOf(designs[i].status) >= 0) {
          await DB.deleteBlob(designs[i].id);
          await DB.deleteBlob(designs[i].id + "__orig");
        }
        else keep.push(designs[i]);
      }
      designs = keep;
      saveDesigns(); await renderDesigns();
    });
    $("btnBackupExport").addEventListener("click", function () {
      var safeSettings = Object.assign({}, settings); delete safeSettings.geminiKey; delete safeSettings.openaiKey; delete safeSettings.grokKey;
      download("teepublic-automation-backup.json",
        JSON.stringify({ brand: CONFIG.brand, version: CONFIG.version, designs: designs, settings: safeSettings }, null, 2),
        "application/json");
    });
    $("btnBackupImport").addEventListener("click", function () { $("backupInput").click(); });
    $("backupInput").addEventListener("change", async function () {
      var file = $("backupInput").files[0];
      if (!file) return;
      try {
        var data = JSON.parse(await file.text());
        if (Array.isArray(data.designs)) {
          data.designs.forEach(function (rd) {
            var existing = designs.find(function (d) { return d.id === rd.id || d.filename === rd.filename; });
            if (existing) Object.assign(existing, rd, { id: existing.id });
            else designs.push(Object.assign({ status: "draft", warning: "Metadata restored — re-add the image file if the thumbnail is empty." }, rd));
          });
        }
        if (data.settings) { settings = Object.assign(settings, data.settings); saveSettings(); }
        designs.forEach(refreshFlags);
        saveDesigns();
        $("settingsStatus").textContent = "✅ Backup restored (metadata only — design files are not in the backup). Reloading…";
        setTimeout(function () { location.reload(); }, 900);
      } catch (e) {
        $("settingsStatus").textContent = "❌ Restore failed: " + e.message;
      }
      $("backupInput").value = "";
    });

    $("btnSaveSettings").addEventListener("click", function () {
      settings.geminiKey = $("geminiKey").value.trim();
      settings.geminiModel = $("geminiModel").value.trim() || CONFIG.defaultGeminiModel;
      syncGenKeysFromInputs();
      settings.bannedWords = $("bannedWords").value;
      settings.searchUrlTemplate = $("searchUrlTemplate").value.trim() || CONFIG.defaultSearchUrlTemplate;
      syncListingKeysFromInputs();
      syncDefaults();
      readQueueSettings();
      designs.forEach(refreshFlags);
      saveDesigns();
      renderDesigns();
      $("settingsStatus").textContent = "✅ Settings saved in this browser.";
    });


    /* v1.3 wiring: research, products defaults, ZIP, profiles */
    renderDefaultProducts();
    renderResearch();
    renderProfiles();
    $("btnOpenSearch").addEventListener("click", function () {
      settings.searchUrlTemplate = $("searchUrlTemplate").value.trim() || CONFIG.defaultSearchUrlTemplate;
      saveSettings();
      var kw = $("researchKeyword").value.trim();
      window.open(LIB.searchUrl(settings.searchUrlTemplate, kw), "_blank");
      $("researchStatus").textContent = "🔎 TeePublic search opened" + (kw ? ' for "' + kw + '"' : "") +
        ". On that page click 🔎 Collect designs in the extension panel, then come back here.";
    });
    $("btnImportResearch").addEventListener("click", async function () {
      if (!await pingExtension()) { $("researchStatus").textContent = "❌ Extension not detected in this browser — install it, reload, collect on TeePublic, then import."; return; }
      importResearch(false);
    });
    $("btnAiNiches").addEventListener("click", function () { runAiNiches(); });
    $("btnResearchCsv").addEventListener("click", function () {
      download("teepublic-research.csv", LIB.researchToCSV(research), "text/csv");
    });
    $("btnResearchClear").addEventListener("click", async function () {
      research = []; nicheIdeas = []; saveResearch(); renderResearch();
      if (connected) { try { await bridgeCall("clearResearch", {}, 8000); } catch (e) {} }
      $("researchStatus").textContent = "🧹 Research cleared (dashboard + extension).";
    });
    $("researchList").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-research-remove]");
      if (!btn) return;
      research = research.filter(function (r) { return r.url !== btn.getAttribute("data-research-remove"); });
      saveResearch(); renderResearch();
    });
    $("nicheIdeas").addEventListener("click", async function (e) {
      var send = e.target.closest("[data-idea-send]");
      var copy = e.target.closest("[data-idea-copy]");
      if (send) {
        var idea = nicheIdeas[parseInt(send.getAttribute("data-idea-send"), 10)];
        if (!idea) return;
        $("genIdea").value = idea.designPrompt || idea.niche;
        $("genExactText").value = idea.exactText || "";
        $("nicheInput").value = idea.mainTag || idea.niche || "";
        settings.niche = $("nicheInput").value; saveSettings();
        $("researchStatus").textContent = "🎨 Idea sent to the Design Generator — check the prompt, choose provider, Generate (or the 🚀 pipeline).";
        $("genIdea").scrollIntoView({ behavior: "smooth", block: "center" });
      } else if (copy) {
        var idea2 = nicheIdeas[parseInt(copy.getAttribute("data-idea-copy"), 10)];
        if (!idea2) return;
        try { await navigator.clipboard.writeText(idea2.designPrompt); $("researchStatus").textContent = "📋 Prompt copied."; }
        catch (err) { $("researchStatus").textContent = "Copy failed — select the prompt text manually."; }
      }
    });
    $("defaultProducts").addEventListener("change", function () { readDefaultProducts(); });
    $("defaultColor").addEventListener("change", function () { readDefaultProducts(); });
    $("btnApplyProducts").addEventListener("click", async function () {
      readDefaultProducts();
      designs.forEach(function (d) {
        d.products = LIB.normalizeProducts(settings.defaultProducts);
        d.defaultColor = settings.defaultColor;
      });
      saveDesigns(); await renderDesigns();
      $("aiStatus").textContent = "✅ Default products + color applied to " + designs.length + " design(s).";
    });
    $("btnDownloadQueueZip").addEventListener("click", function () { downloadQueueZip(); });
    $("btnDownloadGenZip").addEventListener("click", function () { downloadGeneratedZip(); });
    $("btnAddProfile").addEventListener("click", function () {
      var name = $("profileName").value.trim();
      if (!name) { $("profileStatusMsg").textContent = "✏️ Write the store name first (never a password)."; return; }
      var profile = LIB.normalizeProfile({ storeName: name, status: $("profileStatus").value, notes: $("profileNotes").value });
      profiles.push(profile);
      if (!settings.activeProfileId) settings.activeProfileId = profile.id;
      saveProfiles(); saveSettings(); renderProfiles();
      $("profileName").value = ""; $("profileNotes").value = "";
      $("profileStatusMsg").textContent = "✅ Profile added: " + profile.storeName + " (no password stored).";
    });
    $("activeProfile").addEventListener("change", function () {
      settings.activeProfileId = $("activeProfile").value;
      saveSettings(); renderProfiles();
    });
    $("btnProfilesCsv").addEventListener("click", function () {
      download("teepublic-profiles.csv", LIB.profilesToCSV(profiles), "text/csv");
    });
    $("profilesList").addEventListener("click", function (e) {
      var toggle = e.target.closest("[data-profile-toggle]");
      var remove = e.target.closest("[data-profile-remove]");
      if (toggle) {
        var pr = profiles.find(function (x) { return x.id === toggle.getAttribute("data-profile-toggle"); });
        if (pr) pr.status = pr.status === "active" ? "closed" : "active";
      } else if (remove) {
        var id = remove.getAttribute("data-profile-remove");
        profiles = profiles.filter(function (x) { return x.id !== id; });
        if (settings.activeProfileId === id) settings.activeProfileId = "";
        saveSettings();
      } else return;
      saveProfiles(); renderProfiles();
    });

    initGenerator();
    renderDesigns();
    renderLog();
    pingExtension().then(function () { pollStatus(); });
    setInterval(pollStatus, 3000);
    setInterval(function () { if (!connected) pingExtension(); }, 10000);
  }
  document.addEventListener("DOMContentLoaded", init);
})();
