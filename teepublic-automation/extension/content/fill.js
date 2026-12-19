/* Heuristic TeePublic upload-form filler.
   We cannot test on Med's logged-in TeePublic from here, so every field is
   found by several strategies (label / placeholder / name / id / aria),
   diacritic-insensitive. Pure DOM: testable in jsdom with a mock form. */
(function (root) {
  "use strict";
  var LIB = root.TPA_LIB || (typeof require !== "undefined" ? require("../js/lib.js") : null);
  var normalize = LIB.normalize;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function isVisible(el) {
    if (!el) return false;
    if (el.type === "hidden") return false;
    var style = el.ownerDocument && el.ownerDocument.defaultView
      ? el.ownerDocument.defaultView.getComputedStyle(el) : null;
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
    return true;
  }
  function elText(el) { return normalize((el && (el.innerText || el.textContent)) || ""); }

  function labelTextFor(doc, el) {
    var parts = [];
    if (el.id) {
      var esc = (typeof CSS !== "undefined" && CSS.escape) ? CSS.escape(el.id) : el.id.replace(/"/g, '\\"');
      var lab = doc.querySelector('label[for="' + esc + '"]');
      if (lab) parts.push(lab.textContent);
    }
    var wrap = el.closest && el.closest("label");
    if (wrap) parts.push(wrap.textContent);
    // walk up a few parents looking for a label/legend-ish text
    var node = el.parentElement, depth = 0;
    while (node && depth < 4) {
      var lab2 = node.querySelector && node.querySelector(":scope > label, :scope > legend");
      if (lab2 && !lab2.contains(el)) { parts.push(lab2.textContent); break; }
      node = node.parentElement; depth++;
    }
    return parts.join(" ");
  }
  function fieldHaystack(doc, el) {
    return normalize([
      el.name || "", el.id || "", el.placeholder || "",
      el.getAttribute && (el.getAttribute("aria-label") || ""),
      el.getAttribute && (el.getAttribute("data-testid") || ""),
      labelTextFor(doc, el)
    ].join(" "));
  }

  var FIELD_KEYWORDS = {
    title: ["design title", "title", "name your design", "design name", "name"],
    description: ["description", "describe", "about this design"],
    mainTag: ["main tag", "primary tag", "parent tag", "main keyword"],
    tags: ["secondary tags", "supporting tags", "other tags", "additional tags", "tags", "keywords"]
  };

  function candidateFields(doc) {
    return Array.prototype.slice.call(doc.querySelectorAll("input, textarea")).filter(function (el) {
      var t = (el.type || "text").toLowerCase();
      return ["hidden", "file", "checkbox", "radio", "submit", "button", "image", "password"].indexOf(t) < 0
        && isVisible(el) && !el.disabled;
    });
  }

  function findField(doc, kind, exclude) {
    var keywords = FIELD_KEYWORDS[kind] || [];
    var best = null, bestScore = 0;
    candidateFields(doc).forEach(function (el) {
      if (exclude && exclude.indexOf(el) >= 0) return;
      var hay = fieldHaystack(doc, el);
      if (!hay) return;
      // the tags field must not be the main-tag field and vice versa
      if (kind === "tags" && /main tag|primary tag|parent tag/.test(hay)) return;
      if (kind === "mainTag" && !/main|primary|parent/.test(hay)) return;
      var score = 0;
      keywords.forEach(function (kw, i) {
        if (hay.indexOf(normalize(kw)) >= 0) score += (keywords.length - i) * 10;
      });
      if (kind === "description" && el.tagName === "TEXTAREA") score += 5;
      if (score > bestScore) { bestScore = score; best = el; }
    });
    return bestScore > 0 ? best : null;
  }

  function findFileInput(doc) {
    var inputs = Array.prototype.slice.call(doc.querySelectorAll('input[type="file"]'));
    if (!inputs.length) return null;
    var scored = inputs.map(function (el) {
      var accept = (el.getAttribute("accept") || "").toLowerCase();
      var hay = fieldHaystack(doc, el);
      var score = 0;
      if (/image|png|jpg/.test(accept)) score += 10;
      if (/artwork|design|upload|image/.test(hay)) score += 5;
      return { el: el, score: score };
    }).sort(function (a, b) { return b.score - a.score; });
    return scored[0].el;
  }

  function findButton(doc, texts) {
    var wanted = texts.map(normalize);
    var els = Array.prototype.slice.call(
      doc.querySelectorAll('button, a, input[type="submit"], input[type="button"], [role="button"]'));
    var exact = null, partial = null;
    els.forEach(function (el) {
      if (!isVisible(el) || el.disabled) return;
      var t = el.tagName === "INPUT" ? normalize(el.value) : elText(el);
      if (!t) return;
      if (wanted.indexOf(t) >= 0 && !exact) exact = el;
      else if (!partial && wanted.some(function (w) { return t.indexOf(w) === 0; })
        && t.indexOf("publish all") < 0) partial = el;
    });
    return exact || partial;
  }

  function setNativeValue(el, value) {
    var proto = el.tagName === "TEXTAREA"
      ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype
      : el.ownerDocument.defaultView.HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, "value");
    if (setter && setter.set) setter.set.call(el, value); else el.value = value;
    ["input", "change"].forEach(function (type) {
      el.dispatchEvent(new el.ownerDocument.defaultView.Event(type, { bubbles: true }));
    });
  }

  function pressKey(el, key) {
    var win = el.ownerDocument.defaultView;
    ["keydown", "keypress", "keyup"].forEach(function (type) {
      var ev;
      try {
        ev = new win.KeyboardEvent(type, { key: key, code: key === "Enter" ? "Enter" : "Comma", bubbles: true, cancelable: true });
      } catch (e) {
        ev = new win.Event(type, { bubbles: true, cancelable: true });
        ev.key = key;
      }
      el.dispatchEvent(ev);
    });
  }

  function setFileInput(doc, input, file) {
    var win = doc.defaultView;
    var dt;
    try { dt = new win.DataTransfer(); } catch (e) { dt = null; }
    if (dt && dt.items && dt.items.add) {
      dt.items.add(file);
      input.files = dt.files;
    } else {
      // fallback (jsdom / older engines): define files directly
      try { Object.defineProperty(input, "files", { value: [file], configurable: true }); }
      catch (e) { input.files = [file]; }
    }
    ["input", "change"].forEach(function (type) {
      input.dispatchEvent(new win.Event(type, { bubbles: true }));
    });
  }

  function clickMature(doc, mature) {
    var wanted = mature ? "yes" : "no";
    var labels = Array.prototype.slice.call(doc.querySelectorAll("label"));
    var clicked = false;
    labels.forEach(function (lab) {
      if (clicked) return;
      var container = lab.closest("fieldset, div, section, li") || lab.parentElement;
      var context = container ? elText(container) : "";
      if (context.indexOf("mature") < 0) return;
      if (elText(lab) === wanted || elText(lab).indexOf(wanted + " ") === 0) {
        lab.click(); clicked = true;
      }
    });
    if (!clicked) {
      var radios = Array.prototype.slice.call(doc.querySelectorAll('input[type="radio"]'));
      radios.forEach(function (r) {
        if (clicked) return;
        var hay = normalize([r.name, r.value, labelTextFor(doc, r)].join(" "));
        if (hay.indexOf("mature") >= 0 && hay.indexOf(wanted) >= 0) { r.click(); clicked = true; }
      });
    }
    return clicked;
  }

  function clickColorByName(doc, colorName) {
    var wanted = normalize(colorName || "");
    if (!wanted || wanted === "auto" || wanted === "any") return { tried: false, ok: false };
    var els = Array.prototype.slice.call(doc.querySelectorAll(
      '[title], [aria-label], [data-color], [data-color-name], button, label'));
    var found = null;
    els.forEach(function (el) {
      if (found || !isVisible(el)) return;
      var attrs = normalize([
        el.getAttribute && el.getAttribute("title"),
        el.getAttribute && el.getAttribute("aria-label"),
        el.getAttribute && el.getAttribute("data-color"),
        el.getAttribute && el.getAttribute("data-color-name")
      ].filter(Boolean).join(" "));
      if (attrs === wanted || attrs.indexOf(wanted + " ") === 0 || attrs.endsWith(" " + wanted)) found = el;
    });
    if (found) { found.click(); return { tried: true, ok: true, color: wanted }; }
    return { tried: true, ok: false, color: wanted };
  }
  function clickDefaultColor(doc, colorMode, defaultColor) {
    // Explicit per-design color wins; otherwise derive from color mode:
    // "dark" = design for dark shirts -> Black, "light" -> White.
    if (defaultColor && normalize(defaultColor) !== "auto") return clickColorByName(doc, defaultColor);
    if (!colorMode || colorMode === "any") return { tried: false, ok: false };
    return clickColorByName(doc, colorMode === "dark" ? "Black" : "White");
  }
  /* Product toggles: only touch real toggle controls (checkbox / switch /
     aria-pressed button) whose nearby label matches the product name.
     Never clicks category tabs. Best effort, never fatal. */
  function toggleState(el) {
    if (el.type === "checkbox") return !!el.checked;
    var aria = el.getAttribute && el.getAttribute("aria-checked");
    if (aria != null) return aria === "true";
    var pressed = el.getAttribute && el.getAttribute("aria-pressed");
    if (pressed != null) return pressed === "true";
    var cls = String(el.className || "");
    if (/(^|\s)(on|active|enabled|selected|checked)(\s|$)/.test(cls)) return true;
    if (/(^|\s)(off|disabled|inactive)(\s|$)/.test(cls)) return false;
    return null;
  }
  function productToggleCandidates(doc) {
    var els = Array.prototype.slice.call(doc.querySelectorAll(
      'input[type="checkbox"], [role="switch"], [role="checkbox"], button[aria-pressed], label'));
    return els.filter(function (el) {
      if (el.tagName === "LABEL") return !!el.querySelector('input[type="checkbox"]');
      return true;
    }).map(function (el) {
      var control = el.tagName === "LABEL" ? el.querySelector('input[type="checkbox"]') : el;
      var text = normalize([
        el.getAttribute && (el.getAttribute("aria-label") || ""),
        control.name || "", control.id || "",
        labelTextFor(doc, control),
        el.tagName === "LABEL" ? el.textContent : ""
      ].join(" "));
      return { el: el, control: control, text: text };
    }).filter(function (c) { return c.text && c.text.length <= 80; });
  }
  function setProductToggles(doc, products, log) {
    log = log || function () {};
    var wanted = LIB.normalizeProducts(products);
    var candidates = productToggleCandidates(doc);
    var found = [], missing = [], changed = [];
    // longest aliases first so "kids hoodie" beats "hoodie", "kids long
    // sleeve" beats "long sleeve", etc.
    var ordered = LIB.PRODUCTS.slice().sort(function (a, b) {
      return Math.max.apply(null, b.aliases.map(function (x) { return x.length; })) -
             Math.max.apply(null, a.aliases.map(function (x) { return x.length; }));
    });
    var used = [];
    ordered.forEach(function (product) {
      var match = null;
      candidates.forEach(function (c) {
        if (match || used.indexOf(c.control) >= 0) return;
        var hit = product.aliases.some(function (alias) {
          return (" " + c.text + " ").indexOf(" " + normalize(alias) + " ") >= 0;
        });
        // a "kids hoodie" control must not satisfy plain "hoodie" etc.
        if (hit && product.key === "hoodie" && /kids|youth/.test(c.text)) hit = false;
        if (hit && product.key === "kids" && /hoodie|long sleeve/.test(c.text)) hit = false;
        if (hit && product.key === "longSleeve" && /kids|youth/.test(c.text)) hit = false;
        if (hit && product.key === "tshirt" && /kids|youth|long sleeve|baseball/.test(c.text)) hit = false;
        if (hit) match = c;
      });
      if (!match) { missing.push(product.label); return; }
      used.push(match.control);
      found.push(product.label);
      var state = toggleState(match.control);
      if (state !== null && state !== wanted[product.key]) {
        match.el.click();
        changed.push(product.label + " -> " + (wanted[product.key] ? "on" : "off"));
      } else if (state === null) {
        log("Product '" + product.label + "' toggle found but state unknown — left as-is.");
      }
    });
    if (changed.length) log("Products set: " + changed.join(", ") + " (best effort).");
    if (missing.length) log("Product toggles not found (left at TeePublic defaults): " + missing.join(", ") + ".");
    return { found: found, missing: missing, changed: changed };
  }
  /* Research: extract design cards from a search/listing grid page.
     Manual click only, current page only — no crawling. */
  function extractDesignCards(doc, opts) {
    opts = opts || {};
    var base = opts.url || (doc.location && doc.location.href) || "";
    var anchors = Array.prototype.slice.call(doc.querySelectorAll("a[href]"));
    var items = [];
    anchors.forEach(function (a) {
      var href = a.href || a.getAttribute("href") || "";
      if (!href || /^(javascript:|mailto:|#)/.test(href)) return;
      var path;
      try { path = new URL(href, base || undefined).pathname; } catch (e) { return; }
      if (/\/(login|sign|cart|checkout|account|upload|designs\/new|sell|help|about)\b/.test(path)) return;
      var img = a.querySelector("img");
      var looksLikeDesign = /\/(t-shirt|hoodie|tank|crewneck|long-sleeve|baseball-tee|kids|sticker|mug|design|art|poster|phone-case|tote|pillow|tapestry|notebook|pin|hat|shorts|sock)s?\//.test(path)
        || /-t-shirt\b|\/designs?\/\d+/.test(path);
      if (!looksLikeDesign && !img) return;
      if (!looksLikeDesign) return;
      var card = a, depth = 0;
      while (card.parentElement && depth < 4 && !(card.querySelector && card.querySelector("img") && normalize(card.textContent).length > 3)) {
        card = card.parentElement; depth++;
      }
      var title = "";
      var candidates = [
        a.getAttribute("aria-label"), a.getAttribute("title"),
        img && img.getAttribute("alt"), img && img.getAttribute("title")
      ];
      for (var i = 0; i < candidates.length; i++) {
        if (candidates[i] && normalize(candidates[i]).length > 2) { title = candidates[i]; break; }
      }
      if (!title && card) {
        var heading = card.querySelector("h1,h2,h3,h4,[class*=title],[class*=name]");
        title = heading ? heading.textContent : "";
      }
      if (!title) {
        // slug from URL as last resort
        var slug = path.split("/").filter(Boolean).pop() || "";
        title = slug.replace(/[-_]+/g, " ");
      }
      title = String(title).replace(/\s+/g, " ").trim()
        .replace(/\s+(t[- ]?shirt|hoodie|sticker|mug)$/i, "").trim();
      var tags = [];
      if (card && card.querySelectorAll) {
        Array.prototype.slice.call(card.querySelectorAll('[class*="tag"], [data-tag]')).forEach(function (t) {
          var v = normalize(t.textContent);
          if (v && v.length <= 40) tags.push(v);
        });
      }
      var item = LIB.normalizeResearchItem({
        title: title, url: href, keyword: opts.keyword || "", tags: tags,
        collectedAt: opts.collectedAt
      });
      if (item) items.push(item);
    });
    return LIB.dedupeResearch(items);
  }
  function isSearchGridPage(doc) {
    if (hasUploadSignals(doc)) return false;
    return extractDesignCards(doc).length >= 3;
  }

  function detectForm(doc) {
    return {
      fileInput: !!findFileInput(doc),
      title: !!findField(doc, "title"),
      mainTag: !!findField(doc, "mainTag"),
      tags: !!findField(doc, "tags"),
      description: !!findField(doc, "description"),
      publishBtn: !!findButton(doc, ["Publish"]),
      saveBtn: !!findButton(doc, ["Save for Later", "Save For Later"])
    };
  }
  function hasUploadSignals(doc) {
    var d = detectForm(doc);
    return d.fileInput || (d.title && (d.mainTag || d.tags));
  }
  function looksLikeLogin(doc) {
    return !!doc.querySelector('input[type="password"]')
      || /log in|sign in/.test(elText(doc.querySelector("h1,h2") || doc.body).slice(0, 200));
  }

  /* Fill everything. opts: {file, mode, waitTimeoutMs, pollMs, log(fn), sleep}
     Returns {ok, filled:{...}, errors:[...]}. Never clicks Publish itself —
     the caller decides (review vs auto vs save). */
  async function fillForm(doc, design, opts) {
    opts = opts || {};
    var log = opts.log || function () {};
    var doSleep = opts.sleep || sleep;
    var waitTimeout = opts.waitTimeoutMs == null ? 180000 : opts.waitTimeoutMs;
    var pollMs = opts.pollMs || 1000;
    var filled = {}, errors = [];

    // 1) file
    if (opts.file) {
      var fileInput = findFileInput(doc);
      if (!fileInput) { errors.push("file input not found"); return { ok: false, filled: filled, errors: errors }; }
      setFileInput(doc, fileInput, opts.file);
      filled.file = true;
      log("Design file set on upload input, waiting for TeePublic to process it…");
    }

    // 2) wait for the listing fields to appear / enable
    var deadline = Date.now() + waitTimeout, titleEl = null;
    while (Date.now() <= deadline) {
      titleEl = findField(doc, "title");
      if (titleEl && !titleEl.disabled) break;
      titleEl = null;
      await doSleep(pollMs);
    }
    if (!titleEl) {
      errors.push("listing fields did not appear within " + Math.round(waitTimeout / 1000) + "s");
      return { ok: false, filled: filled, errors: errors };
    }

    // 3) text fields
    var used = [];
    function fillText(kind, value) {
      if (!value) return;
      var el = kind === "title" ? titleEl : findField(doc, kind, used);
      if (!el) { errors.push(kind + " field not found"); log("⚠ " + kind + " field not found — fill it by hand."); return; }
      used.push(el);
      el.focus && el.focus();
      setNativeValue(el, value);
      filled[kind] = el.value === value;
      if (!filled[kind]) log("⚠ " + kind + " value did not stick (page may have reformatted it).");
    }
    fillText("title", design.title);
    fillText("mainTag", design.mainTag);
    fillText("description", design.description);

    // 4) secondary tags, one by one + Enter
    var tags = LIB.dedupeTags(design.tags || [], design.mainTag);
    if (tags.length) {
      var tagEl = findField(doc, "tags", used);
      if (!tagEl) { errors.push("tags field not found"); log("⚠ tags field not found — add tags by hand: " + tags.join(", ")); }
      else {
        used.push(tagEl);
        for (var i = 0; i < tags.length; i++) {
          tagEl.focus && tagEl.focus();
          setNativeValue(tagEl, tags[i]);
          pressKey(tagEl, "Enter");
          await doSleep(opts.tagDelayMs == null ? 250 : opts.tagDelayMs);
          if (tagEl.value === tags[i]) { // widget did not commit on Enter, try comma
            setNativeValue(tagEl, tags[i] + ",");
            pressKey(tagEl, ",");
            await doSleep(opts.tagDelayMs == null ? 250 : opts.tagDelayMs);
          }
        }
        filled.tags = true;
        log("Tags entered: " + tags.join(", "));
      }
    }

    // 5) mature content + default color (best effort, never fatal)
    filled.mature = clickMature(doc, !!design.mature);
    if (!filled.mature) log("Mature-content option not found — left as TeePublic default.");
    var color = clickDefaultColor(doc, design.colorMode, design.defaultColor);
    filled.color = color.ok;
    if (color.tried && !color.ok) log("Default color '" + color.color + "' swatch not found — left as TeePublic default.");
    if (color.ok) log("Default color set to " + color.color + " (best effort).");
    var prodResult = setProductToggles(doc, design.products, log);
    filled.products = prodResult.found;
    filled.productsMissing = prodResult.missing;

    return { ok: errors.length === 0, filled: filled, errors: errors };
  }

  var api = {
    findFileInput: findFileInput, findField: findField, findButton: findButton,
    setNativeValue: setNativeValue, setFileInput: setFileInput, pressKey: pressKey,
    clickMature: clickMature, clickDefaultColor: clickDefaultColor, clickColorByName: clickColorByName,
    setProductToggles: setProductToggles, extractDesignCards: extractDesignCards, isSearchGridPage: isSearchGridPage,
    detectForm: detectForm, hasUploadSignals: hasUploadSignals, looksLikeLogin: looksLikeLogin,
    fillForm: fillForm, isVisible: isVisible
  };
  root.TPA_FILL = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
