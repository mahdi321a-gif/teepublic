/* Background: Chromium service worker OR Firefox background page.
   Jobs: open dashboard on icon click, serve design file bytes to the
   content script (IndexedDB lives on the extension origin), badge count,
   recover stuck 'uploading' designs after a browser restart. */
(function () {
  "use strict";
  if (typeof importScripts === "function" && typeof TPA_CONFIG === "undefined") {
    importScripts("js/config.js", "js/lib.js", "js/api.js", "js/db.js");
  }
  var CONFIG = self.TPA_CONFIG, LIB = self.TPA_LIB, API = self.TPA_API, DB = self.TPA_DB;
  var KEYS = CONFIG.storageKeys;

  /* Icon click opens popup.html (manifest action.default_popup). */

  function blobToBase64(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf), bin = "", chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    });
  }

  API.runtime.onMessage(function (msg, sender, sendResponse) {
    if (!msg || msg.type !== "TPA_GET_JOB_FILE") return false;
    (async function () {
      try {
        var stored = await API.storage.get([KEYS.designs]);
        var design = (stored[KEYS.designs] || []).find(function (d) { return d.id === msg.id; });
        if (!design) return sendResponse({ ok: false, error: "design not found" });
        var blob = await DB.getBlob(msg.id);
        if (!blob) return sendResponse({ ok: false, error: "blob missing in IndexedDB" });
        var base64 = await blobToBase64(blob);
        sendResponse({ ok: true, base64: base64, filename: design.filename, mime: blob.type || "image/png" });
      } catch (e) {
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true; // async response
  });

  /* ---------- dashboard bridge (via bridge content script) ---------- */
  async function getState() {
    var r = await API.storage.get([KEYS.designs, KEYS.settings, KEYS.queue, KEYS.stats, KEYS.research]);
    return {
      designs: r[KEYS.designs] || [], settings: r[KEYS.settings] || {},
      queue: r[KEYS.queue] || { state: "idle", phase: "need-upload", log: [] },
      stats: r[KEYS.stats] || {},
      research: r[KEYS.research] || []
    };
  }
  async function saveState(patch) {
    var obj = {};
    Object.keys(patch).forEach(function (k) { obj[KEYS[k]] = patch[k]; });
    await API.storage.set(obj);
  }
  function dataUrlToBlob(dataUrl) {
    var m = /^data:([^;,]+)?(;base64)?,(.*)$/.exec(dataUrl || "");
    if (!m) throw new Error("Bad image data");
    var mime = m[1] || "image/png";
    var bin = atob(m[3]);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  async function handleBridge(reqType, payload) {
    var s = await getState();
    if (reqType === "ping") {
      return { version: CONFIG.version, brand: CONFIG.brand, queue: s.queue, stats: s.stats, researchCount: s.research.length };
    }
    if (reqType === "getStatus") {
      return {
        version: CONFIG.version, queue: s.queue, stats: s.stats,
        designs: s.designs.map(function (d) { return { id: d.id, status: d.status, error: d.error || "", attempts: d.attempts || 0 }; }),
        researchCount: s.research.length
      };
    }
    if (reqType === "getResearch") {
      return { ok: true, items: s.research, count: s.research.length };
    }
    if (reqType === "clearResearch") {
      var clearObj = {}; clearObj[KEYS.research] = [];
      await API.storage.set(clearObj);
      return { ok: true, count: 0 };
    }
    if (reqType === "sendDesign") {
      var incoming = payload.design || {};
      if (!incoming.id || !payload.dataUrl) throw new Error("sendDesign needs design + image");
      var clean = LIB.clampDesign(incoming);
      var design = Object.assign({}, incoming, clean, { status: "ready", error: "" });
      await DB.putBlob(design.id, dataUrlToBlob(payload.dataUrl));
      var designs = s.designs.filter(function (d) { return d.id !== design.id; }).concat([design]);
      await saveState({ designs: designs });
      return { ok: true, id: design.id, count: designs.length };
    }
    if (reqType === "startQueue") {
      var settings = Object.assign({}, s.settings, {
        mode: payload.mode || "review",
        delaySeconds: Math.max(CONFIG.minDelaySeconds, payload.delaySeconds || CONFIG.defaultDelaySeconds),
        dailyCapWarn: payload.dailyCapWarn || CONFIG.defaultDailyCapWarn,
        uploadUrl: payload.uploadUrl || CONFIG.defaultUploadUrl,
        includeFlagged: !!payload.includeFlagged,
        maxRetries: payload.maxRetries == null ? CONFIG.defaultMaxRetries
          : Math.max(0, Math.min(3, parseInt(payload.maxRetries, 10) || 0)),
        profileId: payload.profileId || "",
        profileName: payload.profileName || ""
      });
      var next = LIB.nextReadyDesign(s.designs, { includeFlagged: settings.includeFlagged });
      if (!next) throw new Error("No ready designs in the extension — send designs first.");
      var queue = Object.assign({}, s.queue, {
        state: "running", mode: settings.mode, phase: "need-upload",
        currentId: next.id, nextAt: null, delaySeconds: settings.delaySeconds,
        includeFlagged: settings.includeFlagged, pauseReason: "",
        maxRetries: settings.maxRetries, profileId: settings.profileId,
        profileName: settings.profileName, retryDesignId: null, forceUploadNav: false
      });
      queue.log = (queue.log || []).concat([{
        t: new Date().toLocaleTimeString(),
        msg: "▶ Queue started from dashboard (" + settings.mode + " mode), first: " + next.title
      }]).slice(-200);
      await saveState({ settings: settings, queue: queue });
      await API.tabs.create({ url: settings.uploadUrl });
      return { ok: true, firstDesign: next.title };
    }
    if (reqType === "pauseQueue" || reqType === "resumeQueue" || reqType === "stopQueue") {
      var q = Object.assign({}, s.queue);
      var designs2 = s.designs;
      if (reqType === "pauseQueue") q.state = "paused";
      if (reqType === "resumeQueue") q.state = "running";
      if (reqType === "stopQueue") {
        q.state = "idle"; q.phase = "need-upload"; q.currentId = null; q.nextAt = null;
        designs2 = designs2.map(function (d) {
          return d.status === "uploading" ? Object.assign({}, d, { status: "ready" }) : d;
        });
      }
      q.log = (q.log || []).concat([{
        t: new Date().toLocaleTimeString(), msg: "Queue " + reqType.replace("Queue", "") + " from dashboard."
      }]).slice(-200);
      await saveState({ queue: q, designs: designs2 });
      return { ok: true, state: q.state };
    }
    throw new Error("Unknown bridge request: " + reqType);
  }
  API.runtime.onMessage(function (msg, sender, sendResponse) {
    if (!msg || msg.type !== "TPA_BRIDGE") return false;
    handleBridge(msg.reqType, msg.payload || {})
      .then(function (result) { sendResponse(result); })
      .catch(function (e) { sendResponse({ __bridgeError: e.message }); });
    return true;
  });

  async function refreshBadge() {
    try {
      var r = await API.storage.get([KEYS.designs, KEYS.queue]);
      var designs = r[KEYS.designs] || [];
      var left = designs.filter(function (d) { return d.status === "ready" || d.status === "queued"; }).length;
      API.action.setBadgeText(left ? String(left) : "");
    } catch (e) {}
  }
  API.storage.onChanged(refreshBadge);
  refreshBadge();

  /* Recovery: a design stuck in 'uploading' after restart goes back to
     'ready' with a note, and a running queue is paused (never auto-resume
     publishing after a restart without Med seeing it). */
  (async function recover() {
    try {
      var r = await API.storage.get([KEYS.designs, KEYS.queue]);
      var designs = r[KEYS.designs] || [], queue = r[KEYS.queue] || null, changed = false;
      designs = designs.map(function (d) {
        if (d.status === "uploading") {
          changed = true;
          return Object.assign({}, d, { status: "ready", error: "Recovered after browser restart — was mid-upload, check TeePublic for duplicates before publishing." });
        }
        return d;
      });
      var obj = {};
      if (changed) obj[KEYS.designs] = designs;
      if (queue && queue.state === "running" && queue.phase === "filling") {
        queue = Object.assign({}, queue, { state: "paused", phase: "need-upload", currentId: null,
          pauseReason: "Recovered after browser restart. Check TeePublic, then Resume." });
        obj[KEYS.queue] = queue;
      }
      if (Object.keys(obj).length) await API.storage.set(obj);
    } catch (e) {}
  })();
})();
