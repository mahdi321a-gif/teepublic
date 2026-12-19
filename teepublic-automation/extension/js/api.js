/* Cross-browser API shim.
   Works in: Chrome / Edge / Brave / Opera (chrome.*), Firefox (browser.*),
   and as a plain web page later (localStorage fallback, no queue runner).
   Dashboard/content/background code only talks to TPA_API, never chrome.* directly. */
(function (root) {
  "use strict";
  var ext = null;
  if (typeof browser !== "undefined" && browser && browser.storage) ext = browser;        // Firefox
  else if (typeof chrome !== "undefined" && chrome && chrome.storage) ext = chrome;       // Chromium
  var isExtension = !!ext;

  function promisify(fn, thisArg) {
    return function () {
      var args = Array.prototype.slice.call(arguments);
      return new Promise(function (resolve, reject) {
        try {
          var maybePromise = fn.apply(thisArg, args.concat([function (result) {
            var err = ext && ext.runtime && ext.runtime.lastError;
            if (err) reject(new Error(err.message || String(err)));
            else resolve(result);
          }]));
          if (maybePromise && typeof maybePromise.then === "function") maybePromise.then(resolve, reject);
        } catch (e) { reject(e); }
      });
    };
  }

  var storage = {
    get: function (keys) {
      if (isExtension) return promisify(ext.storage.local.get, ext.storage.local)(keys).then(function (r) { return r || {}; });
      // Web-page fallback (future hosted dashboard)
      var out = {};
      (Array.isArray(keys) ? keys : [keys]).forEach(function (k) {
        try { var v = localStorage.getItem(k); if (v != null) out[k] = JSON.parse(v); } catch (e) {}
      });
      return Promise.resolve(out);
    },
    set: function (obj) {
      if (isExtension) return promisify(ext.storage.local.set, ext.storage.local)(obj);
      Object.keys(obj).forEach(function (k) {
        try { localStorage.setItem(k, JSON.stringify(obj[k])); } catch (e) {}
      });
      // notify listeners like storage.onChanged
      listeners.forEach(function (fn) {
        var changes = {};
        Object.keys(obj).forEach(function (k) { changes[k] = { newValue: obj[k] }; });
        try { fn(changes, "local"); } catch (e) {}
      });
      return Promise.resolve();
    },
    onChanged: function (fn) {
      listeners.push(fn);
      if (isExtension && ext.storage.onChanged) ext.storage.onChanged.addListener(fn);
    }
  };
  var listeners = [];

  var api = {
    isExtension: isExtension,
    raw: ext,
    storage: storage,
    runtime: {
      sendMessage: function (msg) {
        if (!isExtension) return Promise.reject(new Error("Not running as an extension"));
        return promisify(ext.runtime.sendMessage, ext.runtime)(msg);
      },
      onMessage: function (fn) {
        if (isExtension && ext.runtime && ext.runtime.onMessage) ext.runtime.onMessage.addListener(fn);
      },
      getURL: function (path) {
        return isExtension && ext.runtime.getURL ? ext.runtime.getURL(path) : path;
      }
    },
    tabs: {
      create: function (opts) {
        if (!isExtension) { window.open(opts.url, "_blank"); return Promise.resolve(null); }
        return promisify(ext.tabs.create, ext.tabs)(opts);
      }
    },
    action: {
      setBadgeText: function (text) {
        if (!isExtension) return;
        var a = ext.action || ext.browserAction;
        if (a && a.setBadgeText) { try { a.setBadgeText({ text: String(text || "") }); } catch (e) {} }
      },
      onClicked: function (fn) {
        if (!isExtension) return;
        var a = ext.action || ext.browserAction;
        if (a && a.onClicked) a.onClicked.addListener(fn);
      }
    }
  };
  root.TPA_API = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
