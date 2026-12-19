/* Bridge content script: injected ONLY on dashboard origins
   (see manifest matches). Forwards namespaced postMessage requests from
   the dashboard page to the extension background, and posts acks back.
   Security: only accepts messages from this exact window/origin, only
   whitelisted request types, protocol is namespaced + versioned.
   The Gemini key never crosses this bridge — AI stays in the dashboard. */
(function () {
  "use strict";
  if (window.__tpaBridgeLoaded) return;
  window.__tpaBridgeLoaded = true;

  var CONFIG = window.TPA_CONFIG;
  var ALLOWED = ["ping", "sendDesign", "startQueue", "pauseQueue", "resumeQueue", "stopQueue", "getStatus", "getResearch", "clearResearch"];
  var ext = (typeof browser !== "undefined" && browser.runtime) ? browser
    : (typeof chrome !== "undefined" ? chrome : null);
  if (!ext) return;

  function sendToBackground(msg) {
    return new Promise(function (resolve, reject) {
      try {
        var maybe = ext.runtime.sendMessage(msg, function (response) {
          var err = ext.runtime.lastError;
          if (err) reject(new Error(err.message || String(err)));
          else resolve(response);
        });
        if (maybe && typeof maybe.then === "function") maybe.then(resolve, reject);
      } catch (e) { reject(e); }
    });
  }

  window.addEventListener("message", function (ev) {
    // Only the dashboard page itself, same origin, our namespace/version.
    if (ev.source !== window) return;
    if (ev.origin !== window.location.origin) return;
    var d = ev.data;
    if (!d || d.ns !== CONFIG.bridgeNamespace || d.v !== CONFIG.bridgeVersion) return;
    if (!d.id || ALLOWED.indexOf(d.type) < 0) return;

    sendToBackground({ type: "TPA_BRIDGE", reqType: d.type, payload: d.payload || {} })
      .then(function (result) {
        if (result && result.__bridgeError) throw new Error(result.__bridgeError);
        window.postMessage({
          ns: CONFIG.bridgeNamespace, v: CONFIG.bridgeVersion,
          id: d.id, type: "response", ok: true, result: result
        }, window.location.origin);
      })
      .catch(function (e) {
        window.postMessage({
          ns: CONFIG.bridgeNamespace, v: CONFIG.bridgeVersion,
          id: d.id, type: "response", ok: false, error: e.message
        }, window.location.origin);
      });
  });
})();
