(function () {
  "use strict";
  var CONFIG = window.TPA_CONFIG, API = window.TPA_API, KEYS = CONFIG.storageKeys;
  var $ = function (id) { return document.getElementById(id); };
  $("brandTitle").textContent = CONFIG.brand;

  async function refresh() {
    var r = await API.storage.get([KEYS.designs, KEYS.queue, KEYS.stats, KEYS.settings]);
    var designs = r[KEYS.designs] || [], queue = r[KEYS.queue] || {}, stats = r[KEYS.stats] || {};
    var settings = r[KEYS.settings] || {};
    var ready = designs.filter(function (d) { return d.status === "ready" || d.status === "queued"; }).length;
    var published = designs.filter(function (d) { return d.status === "published"; }).length;
    $("statusLine").textContent = "Queue: " + (queue.state || "idle") +
      (queue.phase ? " · " + queue.phase : "") + (queue.mode ? " · " + queue.mode + " mode" : "");
    $("countsLine").textContent = ready + " ready · " + published + " published · " +
      (stats.publishedToday || 0) + " today";
    if (document.activeElement !== $("dashboardUrl")) {
      $("dashboardUrl").value = settings.dashboardUrl || CONFIG.defaultDashboardUrl || "";
    }
  }
  async function setQueue(patch, msg) {
    var r = await API.storage.get([KEYS.queue]);
    var queue = Object.assign({}, r[KEYS.queue] || {}, patch);
    queue.log = (queue.log || []).concat([{ t: new Date().toLocaleTimeString(), msg: msg }]).slice(-200);
    var obj = {}; obj[KEYS.queue] = queue;
    await API.storage.set(obj);
    refresh();
  }
  $("btnPause").addEventListener("click", function () { setQueue({ state: "paused" }, "Queue paused from popup."); });
  $("btnResume").addEventListener("click", function () { setQueue({ state: "running" }, "Queue resumed from popup."); });
  $("btnStop").addEventListener("click", async function () {
    var r = await API.storage.get([KEYS.designs, KEYS.queue]);
    var designs = (r[KEYS.designs] || []).map(function (d) {
      return d.status === "uploading" ? Object.assign({}, d, { status: "ready" }) : d;
    });
    var obj = {}; obj[KEYS.designs] = designs;
    await API.storage.set(obj);
    setQueue({ state: "idle", phase: "need-upload", currentId: null, nextAt: null }, "Queue stopped from popup.");
  });
  $("btnSaveUrl").addEventListener("click", async function () {
    var r = await API.storage.get([KEYS.settings]);
    var settings = Object.assign({}, r[KEYS.settings] || {}, { dashboardUrl: $("dashboardUrl").value.trim() });
    var obj = {}; obj[KEYS.settings] = settings;
    await API.storage.set(obj);
    $("countsLine").textContent = "Dashboard URL saved.";
  });
  $("btnOpenDashboard").addEventListener("click", function () {
    var url = $("dashboardUrl").value.trim();
    if (!url) { $("countsLine").textContent = "Paste your dashboard URL first (your Netlify link)."; return; }
    API.tabs.create({ url: url });
  });
  API.storage.onChanged(refresh);
  refresh();
})();
