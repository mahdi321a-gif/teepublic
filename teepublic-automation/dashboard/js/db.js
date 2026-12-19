/* IndexedDB blob store for design files (chrome.storage is far too small).
   Works in dashboard + background (extension origin) and in a web page.
   NOTE: content scripts run on the TeePublic origin, so they must ask the
   background for the file bytes instead of reading this DB directly. */
(function (root) {
  "use strict";
  var DB_NAME = "tpa-designs", STORE = "blobs", VERSION = 1;
  var dbPromise = null;
  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var store = t.objectStore(STORE);
        var req = fn(store);
        t.oncomplete = function () { resolve(req && req.result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }
  var api = {
    putBlob: function (id, blob) { return tx("readwrite", function (s) { return s.put(blob, id); }); },
    getBlob: function (id) { return tx("readonly", function (s) { return s.get(id); }); },
    deleteBlob: function (id) { return tx("readwrite", function (s) { return s.delete(id); }); },
    clearAll: function () { return tx("readwrite", function (s) { return s.clear(); }); }
  };
  root.TPA_DB = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
