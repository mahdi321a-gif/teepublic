/* Content script: runs on teepublic.com, drives the queue in Med's real
   logged-in browser session. State lives in chrome.storage.local so the
   queue survives page navigations and browser restarts. */
(function () {
  "use strict";
  if (window.__tpaLoaded) return;
  window.__tpaLoaded = true;

  var CONFIG = window.TPA_CONFIG, LIB = window.TPA_LIB, API = window.TPA_API, FILL = window.TPA_FILL;
  var KEYS = CONFIG.storageKeys;
  var busy = false;            // a fill/publish async operation is running
  var collapsed = false;
  var lastRendered = "";
  var researchNote = "";

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function nowTime() { return new Date().toLocaleTimeString(); }

  async function getAll() {
    var r = await API.storage.get([KEYS.designs, KEYS.settings, KEYS.queue, KEYS.stats, KEYS.research]);
    return {
      designs: r[KEYS.designs] || [],
      settings: r[KEYS.settings] || {},
      queue: r[KEYS.queue] || { state: "idle", phase: "need-upload", log: [] },
      stats: r[KEYS.stats] || {},
      research: r[KEYS.research] || []
    };
  }
  async function setQueue(patch) {
    var s = await getAll();
    var q = Object.assign({}, s.queue, patch);
    var obj = {}; obj[KEYS.queue] = q;
    await API.storage.set(obj);
    return q;
  }
  async function addLog(msg) {
    var s = await getAll();
    var log = (s.queue.log || []).concat([{ t: nowTime(), msg: String(msg) }]).slice(-200);
    var obj = {}; obj[KEYS.queue] = Object.assign({}, s.queue, { log: log });
    await API.storage.set(obj);
  }
  async function updateDesign(id, patch) {
    var s = await getAll();
    var designs = s.designs.map(function (d) { return d.id === id ? Object.assign({}, d, patch) : d; });
    var obj = {}; obj[KEYS.designs] = designs;
    await API.storage.set(obj);
  }
  async function bumpDaily() {
    var s = await getAll();
    var today = LIB.todayKey();
    var stats = s.stats.date === today ? s.stats : { date: today, publishedToday: 0, profileCounts: s.stats.profileCounts || {} };
    stats.publishedToday = (stats.publishedToday || 0) + 1;
    var profileId = s.queue.profileId || s.settings.profileId || "";
    if (profileId) {
      stats.profileCounts = stats.profileCounts || {};
      var prev = stats.profileCounts[profileId];
      stats.profileCounts[profileId] = {
        date: today,
        count: (prev && prev.date === today ? prev.count : 0) + 1,
        name: s.queue.profileName || s.settings.profileName || ""
      };
    }
    var obj = {}; obj[KEYS.stats] = stats;
    await API.storage.set(obj);
    return stats.publishedToday;
  }
  function uploadUrl(settings) { return settings.uploadUrl || CONFIG.defaultUploadUrl; }

  /* ---------------- panel UI ---------------- */
  function ensurePanel() {
    var panel = document.getElementById("tpa-panel");
    if (panel) return panel;
    panel = document.createElement("div");
    panel.id = "tpa-panel";
    panel.innerHTML =
      '<div class="tpa-head" data-tpa="toggle"><span class="tpa-title"></span>' +
      '<span class="tpa-badge"></span><span aria-hidden="true">▾</span></div>' +
      '<div class="tpa-body"><p class="tpa-status"></p><p class="tpa-sub"></p>' +
      '<p class="tpa-debug"></p><ul class="tpa-log"></ul><div class="tpa-actions"></div></div>';
    document.documentElement.appendChild(panel);
    panel.addEventListener("click", function (ev) {
      var btn = ev.target.closest("[data-tpa]");
      if (!btn) return;
      var action = btn.getAttribute("data-tpa");
      if (action === "toggle" && ev.target.closest(".tpa-head")) {
        collapsed = !collapsed;
        panel.classList.toggle("tpa-collapsed", collapsed);
      } else if (action === "continue-publish") continuePublish();
      else if (action === "skip") skipCurrent();
      else if (action === "pause") setQueue({ state: "paused" }).then(function () { addLog("Queue paused from panel."); });
      else if (action === "resume") setQueue({ state: "running" }).then(function () { addLog("Queue resumed from panel."); tick(); });
      else if (action === "stop") stopQueue();
      else if (action === "copy-debug") copyDebug();
      else if (action === "collect-research") collectResearch();
    });
    return panel;
  }

  async function render() {
    var s = await getAll();
    var q = s.queue;
    var signals = FILL.hasUploadSignals(document);
    var grid = !signals && FILL.isSearchGridPage(document);
    var show = signals || grid || q.state === "running" || q.state === "paused";
    var existing = document.getElementById("tpa-panel");
    if (!show) { if (existing) existing.remove(); lastRendered = ""; return; }
    var panel = ensurePanel();
    var current = s.designs.find(function (d) { return d.id === q.currentId; });
    var remaining = s.designs.filter(function (d) { return d.status === "ready" || d.status === "queued"; }).length;
    var detect = FILL.detectForm(document);
    var debug = "debug: form=" + (signals ? "YES" : "no") +
      " file=" + (detect.fileInput ? "YES" : "no") +
      " title=" + (detect.title ? "YES" : "no") +
      " mainTag=" + (detect.mainTag ? "YES" : "no") +
      " tags=" + (detect.tags ? "YES" : "no") +
      " publishBtn=" + (detect.publishBtn ? "YES" : "no") +
      " state=" + q.state + " phase=" + (q.phase || "-") +
      " mode=" + (q.mode || "-") +
      (current && current.attempts ? " attempt=" + (current.attempts + 1) : "") +
      " research=" + (s.research ? s.research.length : 0);
    var status, sub = "";
    if (q.state === "running" && q.phase === "awaiting-review") {
      status = "✋ Review this design, then Publish";
      sub = "Check title, tags, colors and placement. Click Publish yourself, or press Continue below and I click it.";
    } else if (q.state === "running" && q.phase === "waiting-next") {
      var secs = Math.max(0, Math.ceil(((q.nextAt || 0) - Date.now()) / 1000));
      status = "⏳ Next design in " + secs + "s";
      sub = remaining + " design(s) left in queue. Keep this tab open.";
    } else if (q.state === "running" && !signals) {
      status = FILL.looksLikeLogin(document) ? "🔐 Log in to TeePublic first" : "🧭 Open the upload form";
      sub = "Go to TeePublic → Upload Art. The queue is armed and will continue by itself when the upload form appears.";
    } else if (q.state === "running") {
      status = "▶ Working" + (current ? ": " + current.title : "…");
      sub = remaining + " design(s) left. Keep this tab open.";
    } else if (q.state === "paused") {
      status = "⏸ Queue paused";
      sub = (q.pauseReason || "") + " Press Resume when ready.";
    } else if (grid) {
      status = "🔎 Research: design grid detected";
      sub = researchNote || "Collect the design titles on THIS page (one page, manual click only), then open the dashboard Research card to import + AI niche analysis.";
    } else {
      status = "Ready";
      sub = "Open the dashboard (extension icon) to add designs and start the queue.";
    }
    var actions = [];
    if (q.state === "running" && q.phase === "awaiting-review") {
      actions.push('<button class="tpa-btn tpa-primary" data-tpa="continue-publish">Continue — click Publish</button>');
      actions.push('<button class="tpa-btn" data-tpa="skip">Skip design</button>');
    }
    if (q.state === "running") actions.push('<button class="tpa-btn" data-tpa="pause">Pause</button>');
    if (q.state === "paused") actions.push('<button class="tpa-btn tpa-primary" data-tpa="resume">Resume</button>');
    if (q.state === "running" || q.state === "paused") actions.push('<button class="tpa-btn" data-tpa="stop">Stop</button>');
    if (grid) actions.push('<button class="tpa-btn tpa-primary" data-tpa="collect-research">🔎 Collect designs on this page</button>');
    actions.push('<button class="tpa-btn" data-tpa="copy-debug">Copy debug log</button>');

    var logHtml = (q.log || []).slice(-6).map(function (e) {
      return "<li>" + LIB.escapeHtml(e.t) + " — " + LIB.escapeHtml(e.msg) + "</li>";
    }).join("");
    var html = [status, sub, debug, logHtml, actions.join("")].join("|");
    if (html === lastRendered) return;
    lastRendered = html;
    panel.querySelector(".tpa-title").textContent = CONFIG.brand;
    panel.querySelector(".tpa-badge").textContent = q.state;
    panel.querySelector(".tpa-status").textContent = status;
    panel.querySelector(".tpa-sub").textContent = sub;
    panel.querySelector(".tpa-debug").textContent = debug;
    panel.querySelector(".tpa-log").innerHTML = logHtml;
    panel.querySelector(".tpa-actions").innerHTML = actions.join("");
    panel.classList.toggle("tpa-collapsed", collapsed);
  }

  async function copyDebug() {
    var s = await getAll();
    var payload = JSON.stringify({
      brand: CONFIG.brand, version: CONFIG.version, url: location.href,
      detect: FILL.detectForm(document), queue: { state: s.queue.state, phase: s.queue.phase, mode: s.queue.mode, currentId: s.queue.currentId },
      log: (s.queue.log || []).slice(-30)
    }, null, 2);
    try { await navigator.clipboard.writeText(payload); await addLog("Debug log copied to clipboard."); }
    catch (e) {
      var ta = document.createElement("textarea");
      ta.value = payload; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch (e2) {}
      ta.remove();
      await addLog("Debug log copied (fallback).");
    }
    render();
  }

  async function collectResearch() {
    try {
      var keyword = "";
      try {
        var params = new URLSearchParams(location.search);
        keyword = params.get("query") || params.get("q") || params.get("search") || "";
      } catch (e) {}
      var found = FILL.extractDesignCards(document, { keyword: keyword, url: location.href });
      var s = await getAll();
      var merged = LIB.dedupeResearch((s.research || []).concat(found));
      var added = merged.length - (s.research || []).length;
      var obj = {}; obj[KEYS.research] = merged;
      await API.storage.set(obj);
      researchNote = "🔎 Collected " + found.length + " design(s) on this page (" + added +
        " new, " + merged.length + " total). Open the dashboard Research card — import + AI niche analysis there. Titles only, no sales data.";
      await addLog("🔎 Research: collected " + found.length + " design(s), " + added + " new (" + merged.length + " total).");
    } catch (e) {
      researchNote = "❌ Research collect failed: " + e.message;
    }
    lastRendered = "";
    render();
  }

  /* ---------------- queue engine ---------------- */
  async function stopQueue() {
    var s = await getAll();
    if (s.queue.currentId) {
      var cur = s.designs.find(function (d) { return d.id === s.queue.currentId; });
      if (cur && cur.status === "uploading") await updateDesign(cur.id, { status: "ready" });
    }
    await setQueue({ state: "idle", phase: "need-upload", currentId: null, nextAt: null });
    await addLog("Queue stopped.");
    render();
  }

  async function scheduleNext(shortSeconds) {
    var s = await getAll();
    var next = (s.queue.retryDesignId && s.designs.find(function (d) {
      return d.id === s.queue.retryDesignId && (d.status === "ready" || d.status === "queued");
    })) || LIB.nextReadyDesign(s.designs, { includeFlagged: !!s.queue.includeFlagged });
    if (!next) {
      await setQueue({ state: "done", phase: "need-upload", currentId: null, nextAt: null, retryDesignId: null });
      await addLog("✅ Queue finished — no more ready designs.");
      render();
      return;
    }
    var base = shortSeconds || s.queue.delaySeconds || s.settings.delaySeconds || CONFIG.defaultDelaySeconds;
    var delay = shortSeconds ? shortSeconds : LIB.jitterDelay(base, CONFIG.delayJitterRatio);
    await setQueue({ phase: "waiting-next", currentId: null, nextAt: Date.now() + delay * 1000 });
    await addLog("Waiting " + delay + "s before next design (" + next.title + ").");
    render();
  }

  async function markDone(design, how) {
    await updateDesign(design.id, { status: "published", publishedAt: new Date().toISOString(), error: "", attempts: design.attempts || 0 });
    var count = await bumpDaily();
    var s = await getAll();
    var cap = s.settings.dailyCapWarn || CONFIG.defaultDailyCapWarn;
    await addLog("✅ " + how + ": " + design.title + " (published today: " + count + ")");
    if (count >= cap) {
      await setQueue({ state: "paused", pauseReason: "Daily cap warning reached (" + count + "/" + cap + "). TeePublic limit is ~25/24h (apprentice) or ~50 (artisan)." });
      await addLog("⚠ Paused: daily cap warning " + count + "/" + cap + ".");
      render();
      return;
    }
    await scheduleNext();
  }

  function successSignals(startUrl) {
    var text = LIB.normalize((document.body && document.body.innerText) || "").slice(0, 4000);
    if (/your design is live|design published|successfully published|congratulations/.test(text)) return true;
    var urlChanged = location.href !== startUrl;
    var stillUpload = FILL.hasUploadSignals(document) && !!FILL.findFileInput(document);
    // Published designs land on a product/store page, away from the uploader.
    if (urlChanged && !stillUpload && /\/(t-shirt|hoodie|sticker|mug|design|shop|user)\b/.test(location.pathname)) return true;
    if (urlChanged && !stillUpload && /\/designs\/\d+/.test(location.pathname)) return true;
    return false;
  }

  async function waitForSuccess(design, startUrl, how, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 120000);
    while (Date.now() < deadline) {
      if (successSignals(startUrl)) { await markDone(design, how); return true; }
      var s = await getAll();
      if (s.queue.state !== "running") return false; // paused/stopped by Med
      await sleep(2000);
    }
    await updateDesign(design.id, { status: "error", error: "Publish clicked but success not detected within 2 min — check TeePublic manually before retrying (avoid duplicates)." });
    await setQueue({ state: "paused", phase: "need-upload", currentId: null, pauseReason: "Could not confirm publish of '" + design.title + "'. Check your TeePublic store, then Resume." });
    await addLog("⚠ Publish not confirmed for " + design.title + " — queue paused to avoid duplicates.");
    render();
    return false;
  }

  async function clickPublishFlow(design, mode) {
    var startUrl = location.href;
    if (mode === "save") {
      var saveBtn = FILL.findButton(document, ["Save for Later"]);
      if (!saveBtn) {
        await setQueue({ state: "paused", phase: "awaiting-review", pauseReason: "Save for Later button not found — save or publish by hand, then Resume/Stop." });
        await addLog("⚠ Save for Later button not found.");
        render(); return;
      }
      await setQueue({ phase: "publishing", publishStartUrl: startUrl });
      saveBtn.click();
      await addLog("Clicked Save for Later for " + design.title + "…");
      await waitForSuccess(design, startUrl, "Saved for later");
      return;
    }
    var btn = FILL.findButton(document, ["Publish"]);
    if (!btn) {
      await setQueue({ state: "paused", phase: "awaiting-review", pauseReason: "Publish button not found — publish by hand, then Resume." });
      await addLog("⚠ Publish button not found — check the form, publish by hand.");
      render(); return;
    }
    await setQueue({ phase: "publishing", publishStartUrl: startUrl });
    btn.click();
    await addLog("Clicked Publish for " + design.title + ", waiting for confirmation…");
    await waitForSuccess(design, startUrl, "Published");
  }

  async function continuePublish() {
    if (busy) return;
    var s = await getAll();
    var design = s.designs.find(function (d) { return d.id === s.queue.currentId; });
    if (!design) return;
    busy = true;
    try { await clickPublishFlow(design, "auto"); } finally { busy = false; render(); }
  }

  async function skipCurrent() {
    var s = await getAll();
    if (s.queue.currentId) {
      await updateDesign(s.queue.currentId, { status: "skipped" });
      await addLog("⏭ Skipped design.");
    }
    await setQueue({ phase: "need-upload", currentId: null });
    await scheduleNext(3);
  }

  function base64ToFile(base64, filename, mime) {
    var bin = atob(base64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], filename, { type: mime || "image/png" });
  }

  /* Auto-retry ONLY pre-publish failures. Returns true if a retry was
     scheduled (caller must stop). Never retries after Publish click. */
  async function maybeRetry(design, stage, errorMsg) {
    var s = await getAll();
    var attempt = design.attempts || 0;
    var maxRetries = s.queue.maxRetries == null
      ? (s.settings.maxRetries == null ? CONFIG.defaultMaxRetries : s.settings.maxRetries)
      : s.queue.maxRetries;
    if (!LIB.shouldRetryFailure({ stage: stage, attempt: attempt, maxRetries: maxRetries, publishClicked: false })) return false;
    var backoff = LIB.retryBackoffSeconds(attempt);
    await updateDesign(design.id, {
      status: "ready", attempts: attempt + 1,
      error: "Attempt " + (attempt + 1) + " failed (" + stage + "): " + errorMsg + " — auto-retry " + (attempt + 2) + "/" + (maxRetries + 1) + " in " + backoff + "s."
    });
    await setQueue({ phase: "waiting-next", currentId: null, retryDesignId: design.id, forceUploadNav: true, nextAt: Date.now() + backoff * 1000 });
    await addLog("↻ Retry " + (attempt + 2) + "/" + (maxRetries + 1) + " for " + design.title + " in " + backoff + "s (" + stage + ": " + errorMsg + ").");
    render();
    return true;
  }

  async function startJob() {
    var s = await getAll();
    var design = s.designs.find(function (d) { return d.id === s.queue.currentId; })
      || LIB.nextReadyDesign(s.designs, { includeFlagged: !!s.queue.includeFlagged });
    if (!design) { await scheduleNext(1); return; }
    busy = true;
    try {
      await setQueue({ phase: "filling", currentId: design.id });
      await updateDesign(design.id, { status: "uploading", error: "" });
      await addLog("▶ Uploading: " + design.title + " (" + design.filename + ")");
      render();

      var job;
      try {
        job = await API.runtime.sendMessage({ type: "TPA_GET_JOB_FILE", id: design.id });
      } catch (e) { job = { ok: false, error: e.message }; }
      if (!job || !job.ok) {
        var fileErr = "Design file missing from storage: " + ((job && job.error) || "unknown");
        if (await maybeRetry(design, "file-missing", fileErr)) return;
        await updateDesign(design.id, { status: "error", error: fileErr });
        await addLog("❌ File missing for " + design.title + " — marked error, moving on.");
        await setQueue({ phase: "need-upload", currentId: null, retryDesignId: null });
        await scheduleNext(5);
        return;
      }
      var file = base64ToFile(job.base64, job.filename || design.filename, job.mime);
      var result = await FILL.fillForm(document, design, {
        file: file,
        log: function (m) { addLog(m); }
      });
      if (!result.ok) {
        var stage = /did not appear/.test(result.errors.join(" ")) ? "processing-timeout"
          : (/file input/.test(result.errors.join(" ")) ? "file-set" : "fill");
        if (await maybeRetry(design, stage, result.errors.join("; "))) return;
        await updateDesign(design.id, { status: "error", error: result.errors.join("; ") });
        await setQueue({ state: "paused", phase: "need-upload", currentId: null, retryDesignId: null,
          pauseReason: "Form filling failed for '" + design.title + "' after " + ((design.attempts || 0) + 1) + " attempt(s): " + result.errors.join("; ") + ". Fix it, use ↻ Retry in the dashboard, then Resume." });
        await addLog("❌ Fill failed: " + result.errors.join("; ") + " — queue paused.");
        render();
        return;
      }
      await addLog("Form filled for " + design.title + ".");
      var mode = s.queue.mode || "review";
      if (mode === "review") {
        await setQueue({ phase: "awaiting-review", currentId: design.id, publishStartUrl: location.href });
        await addLog("✋ Review mode: check the form, then Publish (yours or Continue in panel).");
        render();
      } else {
        await clickPublishFlow(design, mode);
      }
    } catch (e) {
      var cur = await getAll();
      var publishClicked = cur.queue.phase === "publishing";
      if (!publishClicked && await maybeRetry(design, "fill", e.message)) {
        // retry scheduled
      } else {
        await addLog("❌ Unexpected error: " + e.message);
        await setQueue({ state: "paused", pauseReason: "Unexpected error: " + e.message + (publishClicked ? " (after Publish click — never auto-retried, check TeePublic for duplicates)" : "") });
      }
    } finally {
      busy = false;
      render();
    }
  }

  async function tick() {
    try {
      var s = await getAll();
      var q = s.queue;
      await render();
      if (busy || q.state !== "running") return;

      if (q.phase === "waiting-next" && Date.now() >= (q.nextAt || 0)) {
        var next = (q.retryDesignId && s.designs.find(function (d) {
          return d.id === q.retryDesignId && (d.status === "ready" || d.status === "queued");
        })) || LIB.nextReadyDesign(s.designs, { includeFlagged: !!q.includeFlagged });
        if (!next) { await scheduleNext(1); return; }
        var forceNav = !!q.forceUploadNav;
        await setQueue({ phase: "need-upload", currentId: next.id, nextAt: null, retryDesignId: null, forceUploadNav: false });
        var target = uploadUrl(s.settings);
        if (forceNav || location.href.split("?")[0] !== target.split("?")[0] || !FILL.hasUploadSignals(document)) {
          await addLog("Opening upload page for " + next.title + "…");
          location.href = target;
          return;
        }
        // already on a fresh upload form
        startJob();
        return;
      }

      if (q.phase === "need-upload" && FILL.hasUploadSignals(document) && FILL.findFileInput(document)) {
        startJob();
        return;
      }

      if (q.phase === "awaiting-review") {
        // Med clicked Publish himself and landed on the product page
        var design = s.designs.find(function (d) { return d.id === q.currentId; });
        if (design && q.publishStartUrl && successSignals(q.publishStartUrl)) {
          busy = true;
          try { await markDone(design, "Published (review)"); } finally { busy = false; }
        }
        return;
      }

      if (q.phase === "publishing") {
        // page navigated/reloaded while waiting for confirmation
        var d2 = s.designs.find(function (d) { return d.id === q.currentId; });
        if (d2 && q.publishStartUrl && successSignals(q.publishStartUrl)) {
          busy = true;
          try { await markDone(d2, "Published"); } finally { busy = false; }
        }
        return;
      }
    } catch (e) { /* never break TeePublic page */ }
  }

  API.storage.onChanged(function () { render(); });
  setInterval(tick, 2000);
  tick();
})();
