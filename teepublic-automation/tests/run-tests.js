/* Node tests: pure logic + jsdom mock TeePublic form + bridge protocol
   + dashboard id check + manifest/zip checks.
   Run: NODE_PATH=/tmp/tpa-test/node_modules node tests/run-tests.js
   (jsdom installed in /tmp so the shipped source stays dependency-free) */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
let passed = 0, failed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log("  ✓ " + name); },
    (e) => { failed++; console.log("  ✗ " + name + " — " + e.message); });
}

const LIB = require(path.join(ROOT, "shared/lib.js"));

async function main() {
  console.log("lib.js pure logic");
  await test("filename -> metadata", () => {
    const m = LIB.metadataFromFilename("funny-cat-astronaut_4500x5400.png", { defaultTags: "gift, retro", descriptionTemplate: "{title} — great gift." });
    assert.strictEqual(m.title, "Funny Cat Astronaut");
    assert.strictEqual(m.mainTag, "funny cat astronaut");
    assert.ok(m.tags.includes("gift") && m.tags.includes("funny cat"));
    assert.ok(!m.tags.includes(m.mainTag));
    assert.ok(m.description.startsWith("Funny Cat Astronaut"));
  });
  await test("camelCase + junk words cleaned", () => {
    assert.deepStrictEqual(LIB.wordsFromFilename("RetroGamingDesignFINAL-v2.png"), ["retro", "gaming"]);
  });
  await test("tag dedupe, main-tag removal, max 15", () => {
    const tags = LIB.dedupeTags(["Cat", "cat", "funny cat", ...Array.from({ length: 30 }, (_, i) => "t" + i)], "funny cat");
    assert.strictEqual(tags[0], "cat");
    assert.ok(!tags.includes("funny cat"));
    assert.strictEqual(tags.length, 15);
  });
  await test("clampDesign enforces TeePublic limits", () => {
    const c = LIB.clampDesign({ title: "x".repeat(200), mainTag: "y".repeat(60), tags: ["a"], description: "z".repeat(900) });
    assert.strictEqual(c.mainTag.length, 39);
    assert.strictEqual(c.description.length, 750);
    assert.ok(c.title.length <= 120);
  });
  await test("validateDesign catches missing fields", () => {
    assert.deepStrictEqual(LIB.validateDesign({ title: "", mainTag: "", tags: [], description: "" }).length, 4);
    assert.deepStrictEqual(LIB.validateDesign({ title: "T", mainTag: "m", tags: ["a"], description: "d" }), []);
  });
  await test("trademark scan hits brands, ignores clean text", () => {
    const hits = LIB.trademarkScan({ title: "Funny Pikachu Pokemon Shirt", mainTag: "pokemon", tags: ["nike style"], description: "cute" }, "mybrand");
    assert.ok(hits.includes("pikachu") && hits.includes("pokemon") && hits.includes("nike"));
    assert.deepStrictEqual(LIB.trademarkScan({ title: "Funny Cat Astronaut", mainTag: "cat", tags: ["space"], description: "cute cat" }), []);
    assert.ok(LIB.trademarkScan({ title: "Mybrand shirt", mainTag: "x", tags: [], description: "" }, "mybrand").includes("mybrand"));
    assert.ok(LIB.RISKY_TERMS.length >= 200, "risky list size " + LIB.RISKY_TERMS.length);
  });
  await test("CSV round-trip with quotes/commas", () => {
    const designs = [{ filename: "a.png", title: 'Funny, "Cat"', description: "line1", mainTag: "cat", tags: ["x", "y"], mature: false, colorMode: "dark", status: "ready" }];
    const rows = LIB.parseDesignsCSV(LIB.designsToCSV(designs));
    assert.strictEqual(rows[0].filename, "a.png");
    assert.strictEqual(rows[0].title, 'Funny, "Cat"');
    assert.deepStrictEqual(rows[0].tags, ["x", "y"]);
    assert.strictEqual(rows[0].colorMode, "dark");
  });
  await test("CSV import header aliases + pipe tags", () => {
    const rows = LIB.parseDesignsCSV('filename,title,description,main_tag,tags\nb.png,Title,Desc,main one,"a|b|c"\n');
    assert.strictEqual(rows[0].mainTag, "main one");
    assert.deepStrictEqual(rows[0].tags, ["a", "b", "c"]);
  });
  await test("Gemini JSON parse (fences, clamps)", () => {
    const m = LIB.parseGeminiJSON('```json\n{"title":"Funny Cat","main_tag":"funny cat","tags":["cat","space"],"description":"Cute."}\n```');
    assert.strictEqual(m.title, "Funny Cat");
    assert.strictEqual(m.mainTag, "funny cat");
    assert.throws(() => LIB.parseGeminiJSON("no json here"));
  });
  await test("jitter delay respects minimum", () => {
    assert.ok(LIB.jitterDelay(60, 0.3, () => 0) >= 20);
    assert.strictEqual(LIB.jitterDelay(10, 0, () => 0.5), 20);
    assert.ok(LIB.jitterDelay(60, 0.3, () => 1) <= 78);
  });
  await test("nextReadyDesign skips flagged/invalid", () => {
    const ds = [
      { id: "1", status: "ready", title: "T", mainTag: "m", tags: ["a"], description: "d", trademarkFlags: ["nike"] },
      { id: "2", status: "ready", title: "T2", mainTag: "m", tags: ["a"], description: "d", trademarkFlags: [] }
    ];
    assert.strictEqual(LIB.nextReadyDesign(ds, {}).id, "2");
    assert.strictEqual(LIB.nextReadyDesign(ds, { includeFlagged: true }).id, "1");
  });

  /* ---------- jsdom: mock TeePublic form ---------- */
  console.log("mock TeePublic form (jsdom)");
  const { JSDOM } = require("jsdom");
  function mockDom() {
    const html = `<!DOCTYPE html><body>
      <form>
        <label>Upload artwork <input type="file" accept="image/png" name="artwork"></label>
        <div><label for="f-title">Design Title</label><input id="f-title" name="title"></div>
        <div><label for="f-main">Main Tag</label><input id="f-main" name="main_tag" placeholder="Main tag"></div>
        <div><label for="f-tags">Secondary Tags</label><input id="f-tags" name="tags" placeholder="Add tags"></div>
        <div><label for="f-desc">Description</label><textarea id="f-desc" name="description"></textarea></div>
        <fieldset><legend>Mature content?</legend>
          <label><input type="radio" name="mature" value="yes"> Yes</label>
          <label><input type="radio" name="mature" value="no"> No</label>
        </fieldset>
        <div><button type="button" title="Black">swatch</button><button type="button" title="White">swatch</button></div>
        <button type="button" id="btn-save">Save for Later</button>
        <button type="submit" id="btn-publish">Publish</button>
        <button type="button" id="btn-publish-all">Publish All</button>
      </form></body>`;
    const dom = new JSDOM(html, { url: "https://www.teepublic.com/designs/new", runScripts: "outside-only", pretendToBeVisual: true });
    const w = dom.window;
    w.eval(fs.readFileSync(path.join(ROOT, "shared/config.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "shared/lib.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "extension/content/fill.js"), "utf8"));
    return dom;
  }
  const design = { title: "Funny Cat Astronaut", mainTag: "funny cat", tags: ["cat", "astronaut", "space"], description: "A funny cat in space.", mature: false, colorMode: "dark" };

  await test("detectForm finds all fields, publish != publish all", () => {
    const dom = mockDom(), w = dom.window;
    const d = w.TPA_FILL.detectForm(w.document);
    assert.deepStrictEqual([d.fileInput, d.title, d.mainTag, d.tags, d.description, d.publishBtn, d.saveBtn],
      [true, true, true, true, true, true, true]);
    assert.strictEqual(w.TPA_FILL.findButton(w.document, ["Publish"]).id, "btn-publish");
    assert.ok(w.TPA_FILL.hasUploadSignals(w.document));
  });
  await test("fillForm fills everything, review mode does NOT publish", async () => {
    const dom = mockDom(), w = dom.window, doc = w.document;
    let publishClicked = false, blackClicked = false;
    doc.getElementById("btn-publish").addEventListener("click", () => { publishClicked = true; });
    doc.querySelector('[title="Black"]').addEventListener("click", () => { blackClicked = true; });
    const file = new w.File([new Uint8Array([137, 80, 78, 71])], "funny-cat.png", { type: "image/png" });
    const res = await w.TPA_FILL.fillForm(doc, design, { file, tagDelayMs: 1, pollMs: 10, waitTimeoutMs: 2000, log: () => {} });
    assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
    assert.strictEqual(doc.getElementById("f-title").value, design.title);
    assert.strictEqual(doc.getElementById("f-main").value, design.mainTag);
    assert.strictEqual(doc.getElementById("f-desc").value, design.description);
    assert.strictEqual(doc.querySelector('input[name="artwork"]').files[0].name, "funny-cat.png");
    assert.strictEqual(doc.querySelector('input[name="mature"][value="no"]').checked, true);
    assert.strictEqual(blackClicked, true, "default color Black clicked");
    assert.strictEqual(publishClicked, false, "review mode must not click Publish");
  });
  await test("auto mode path: findButton(Publish).click() fires", async () => {
    const dom = mockDom(), w = dom.window, doc = w.document;
    let clicked = false;
    doc.getElementById("btn-publish").addEventListener("click", () => { clicked = true; });
    await w.TPA_FILL.fillForm(doc, design, { tagDelayMs: 1, pollMs: 10, waitTimeoutMs: 2000, log: () => {} });
    w.TPA_FILL.findButton(doc, ["Publish"]).click();
    assert.strictEqual(clicked, true);
  });
  await test("fillForm reports missing fields instead of hanging", async () => {
    const dom = new JSDOM("<body><p>nothing</p></body>", { url: "https://www.teepublic.com/", runScripts: "outside-only" });
    const w = dom.window;
    w.eval(fs.readFileSync(path.join(ROOT, "shared/config.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "shared/lib.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "extension/content/fill.js"), "utf8"));
    const res = await w.TPA_FILL.fillForm(w.document, design, { pollMs: 10, waitTimeoutMs: 60, log: () => {} });
    assert.strictEqual(res.ok, false);
    assert.ok(res.errors[0].includes("did not appear"));
  });

  /* ---------- bridge protocol ---------- */
  console.log("bridge protocol (jsdom + mock chrome.runtime)");
  function bridgeDom() {
    const dom = new JSDOM("<!DOCTYPE html><body>dashboard</body>",
      { url: "https://my-dashboard.netlify.app/", runScripts: "outside-only", pretendToBeVisual: true });
    const w = dom.window;
    const sent = [];
    w.chrome = { runtime: { lastError: null, sendMessage: (msg, cb) => { sent.push(msg); cb({ version: "1.0.0", echo: msg.reqType }); } } };
    w.eval(fs.readFileSync(path.join(ROOT, "shared/config.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "extension/content/bridge.js"), "utf8"));
    return { dom, w, sent };
  }
  function dispatch(w, data, origin) {
    const ev = new w.MessageEvent("message", { data });
    Object.defineProperty(ev, "source", { value: w });
    Object.defineProperty(ev, "origin", { value: origin || w.location.origin });
    w.dispatchEvent(ev);
  }
  await test("ping forwards to background and acks with request id", async () => {
    const { w, sent } = bridgeDom();
    const ack = new Promise((resolve) => {
      w.addEventListener("message", (ev) => {
        if (ev.data && ev.data.type === "response") resolve(ev.data);
      });
    });
    dispatch(w, { ns: "tpa-bridge", v: 1, id: "req-1", type: "ping", payload: {} });
    const res = await ack;
    assert.strictEqual(res.id, "req-1");
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.result.echo, "ping");
    assert.strictEqual(sent[0].type, "TPA_BRIDGE");
  });
  await test("wrong origin / namespace / type are ignored", async () => {
    const { w, sent } = bridgeDom();
    dispatch(w, { ns: "tpa-bridge", v: 1, id: "a", type: "ping" }, "https://evil.example.com");
    dispatch(w, { ns: "other", v: 1, id: "b", type: "ping" });
    dispatch(w, { ns: "tpa-bridge", v: 1, id: "c", type: "stealKey" });
    dispatch(w, { ns: "tpa-bridge", v: 99, id: "d", type: "ping" });
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(sent.length, 0);
  });

  /* ---------- design generator ---------- */
  console.log("design generator");
  await test("prompt builder: exact text, dark-shirt black bg, style, POD rules", () => {
    const p = LIB.buildDesignPrompt({ idea: "funny cat astronaut", exactText: "SPACE CAT", style: "retro", colorMode: "dark", variationIndex: 1 });
    assert.ok(p.includes('"SPACE CAT"') && /spell/i.test(p));
    assert.ok(p.includes("pure black background"));
    assert.ok(p.includes("retro vintage"));
    assert.ok(/no mockup/i.test(p) && /no watermark/i.test(p));
    assert.ok(p.includes("Variation:"));
  });
  await test("prompt builder: light-shirt white bg, no-text rule, custom style, reference originality", () => {
    const p = LIB.buildDesignPrompt({ idea: "mountain", style: "custom", customStyle: "synthwave neon", colorMode: "light", hasReference: true });
    assert.ok(p.includes("pure white background"));
    assert.ok(/No text, no words/.test(p));
    assert.ok(p.includes("synthwave neon"));
    assert.ok(/ORIGINAL/.test(p) && /Do NOT copy/.test(p));
  });
  await test("gemini image request shape + response parser (mock payload)", () => {
    const body = LIB.buildGeminiImageRequest("a cat", { aspect: "portrait", imageSize: "2K", reference: { mimeType: "image/png", data: "AAAA" } });
    assert.deepStrictEqual(body.generationConfig.responseModalities, ["IMAGE"]);
    assert.strictEqual(body.generationConfig.imageConfig.aspectRatio, "4:5");
    assert.strictEqual(body.contents[0].parts[1].inline_data.data, "AAAA");
    const noCfg = LIB.buildGeminiImageRequest("a cat", { noImageConfig: true });
    assert.ok(!noCfg.generationConfig.imageConfig);
    const img = LIB.parseGeminiImageResponse({ candidates: [{ content: { parts: [{ text: "here" }, { inlineData: { mimeType: "image/png", data: "aGVsbG8=" } }] } }] });
    assert.strictEqual(img.base64, "aGVsbG8=");
    assert.throws(() => LIB.parseGeminiImageResponse({ candidates: [{ content: { parts: [{ text: "sorry" }] } }] }), /no image/);
  });
  await test("gemini image error mapping 400/403/429", () => {
    assert.ok(/invalid API key/.test(LIB.geminiImageError(400, { error: { message: "API key not valid" } })));
    assert.ok(/NO free tier/.test(LIB.geminiImageError(403, { error: { message: "billing" } })));
    assert.ok(/quota/.test(LIB.geminiImageError(429, {})));
  });
  await test("openai request shape, parser, transparent-retry detection (mock fetch flow)", async () => {
    const body = LIB.buildOpenAiImageRequest("a cat", { model: "gpt-image-2.6-flare", aspect: "portrait", quality: "low" });
    assert.strictEqual(body.background, "transparent");
    assert.strictEqual(body.size, "1024x1536");
    assert.strictEqual(body.output_format, "png");
    assert.ok(!("background" in LIB.buildOpenAiImageRequest("x", { transparent: false })));
    // simulate dashboard retry: 400 background error -> retry opaque -> success
    const calls = [];
    const mockFetch = async (url, opts) => {
      const b = JSON.parse(opts.body); calls.push(b);
      if (b.background === "transparent") return { ok: false, status: 400, json: async () => ({ error: { message: "background transparent not supported for this model" } }) };
      return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: "aGVsbG8=" }] }) };
    };
    let r = await mockFetch("https://api.openai.com/v1/images/generations", { body: JSON.stringify(body) });
    let data = await r.json();
    assert.ok(LIB.isTransparentBackgroundError(r.status, data));
    r = await mockFetch("https://api.openai.com/v1/images/generations", { body: JSON.stringify(LIB.buildOpenAiImageRequest("a cat", { transparent: false })) });
    data = await r.json();
    assert.strictEqual(LIB.parseB64ImageResponse(data, "OpenAI").base64, "aGVsbG8=");
    assert.strictEqual(calls.length, 2);
    assert.ok(!LIB.isTransparentBackgroundError(401, { error: { message: "background" } }));
  });
  await test("grok request shape, b64 + url fallback parsing, edit shape", () => {
    const body = LIB.buildGrokImageRequest("a cat", { aspect: "portrait", resolution: "2k" });
    assert.strictEqual(body.model, "grok-imagine-image-2.0");
    assert.strictEqual(body.aspect_ratio, "3:4");
    assert.strictEqual(body.response_format, "b64_json");
    assert.strictEqual(LIB.parseB64ImageResponse({ data: [{ b64_json: "AA==" }] }, "Grok").base64, "AA==");
    assert.strictEqual(LIB.parseB64ImageResponse({ data: [{ url: "https://x/y.png" }] }, "Grok").url, "https://x/y.png");
    const edit = LIB.buildGrokEditRequest("vary", { referenceData: "AAAA", referenceMime: "image/png" });
    assert.ok(edit.image.url.startsWith("data:image/png;base64,AAAA"));
  });
  await test("provider error mapping 401/402/429", () => {
    assert.ok(/invalid API key/.test(LIB.providerImageError("OpenAI", 401, {})));
    assert.ok(/billing/.test(LIB.providerImageError("Grok", 402, {})));
    assert.ok(/quota/.test(LIB.providerImageError("Grok", 429, {})));
  });
  await test("BG removal flood-fill: corners cleared, interior white preserved", () => {
    // 5x5 white bg, black ring with white center pixel (interior)
    const W = 5, H = 5, data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 255; data[i * 4 + 3] = 255; }
    const set = (x, y, v) => { const i = (y * W + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; };
    for (let x = 1; x <= 3; x++) { set(x, 1, 0); set(x, 3, 0); }
    set(1, 2, 0); set(3, 2, 0); // center (2,2) stays white, enclosed
    const removed = LIB.removeBackgroundPixels(data, W, H, 32);
    assert.strictEqual(data[3], 0, "corner transparent");
    assert.strictEqual(data[(2 * W + 2) * 4 + 3], 255, "interior white preserved");
    assert.strictEqual(data[(1 * W + 1) * 4 + 3], 255, "black ring preserved");
    assert.strictEqual(removed, 16);
    const b = LIB.trimBounds(data, W, H);
    assert.deepStrictEqual(b, { x: 1, y: 1, width: 3, height: 3 });
  });
  await test("export fit math + generated filename", () => {
    const fit = LIB.exportFit(1000, 1000, 5000, 5500);
    assert.ok(fit.width <= 5000 && fit.height <= 5500);
    assert.strictEqual(fit.x, Math.round((5000 - fit.width) / 2));
    const fit2 = LIB.exportFit(2000, 1000, 4500, 5400, 0);
    assert.strictEqual(fit2.width, 4500); assert.strictEqual(fit2.height, 2250);
    assert.strictEqual(LIB.generatedFilename("funny cat astronaut drinking coffee", "SPACE CAT", 2), "space-cat-funny-cat-astronaut-drinking-v3.png");
    assert.strictEqual(LIB.generatedFilename("", "", 0), "ai-design-v1.png");
  });
  await test("generator UI: 3 providers only, no Pollinations anywhere shipped", () => {
    const html = fs.readFileSync(path.join(ROOT, "dashboard/index.html"), "utf8");
    for (const v of ["gemini", "openai", "grok"]) assert.ok(html.includes(`value="${v}"`), v);
    for (const id of ["genIdea", "genExactText", "genStyle", "genProvider", "genQuality", "btnGenerate", "genResults", "openaiKey", "grokKey", "geminiImageModel", "openaiImageModel", "grokImageModel"])
      assert.ok(html.includes(`id="${id}"`), id);
    const grep = execSync(`grep -ri "pollinations" ${ROOT}/dashboard ${ROOT}/extension ${ROOT}/shared ${ROOT}/README.md || true`).toString();
    assert.strictEqual(grep.trim(), "");
  });


  /* ---------- v1.2: BG for uploads, listing providers, pipeline ---------- */
  console.log("v1.2 upgrades");
  await test("BG removal uploaded-design path: applyBackgroundRemovalToPixels + bounds", () => {
    // uploaded JPG-style: solid white bg, dark square artwork
    const W = 6, H = 6, data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 250; data[i * 4 + 3] = 255; }
    for (let y = 2; y <= 3; y++) for (let x = 2; x <= 3; x++) { const i = (y * W + x) * 4; data[i] = 10; data[i + 1] = 20; data[i + 2] = 30; }
    const res = LIB.applyBackgroundRemovalToPixels(data, W, H, 32);
    assert.strictEqual(res.removed, 32);
    assert.deepStrictEqual(res.bounds, { x: 2, y: 2, width: 2, height: 2 });
    assert.strictEqual(data[3], 0);
    // resize math used after removal
    const fit = LIB.exportFit(res.bounds.width, res.bounds.height, 5000, 5500);
    assert.ok(fit.width <= 5000 && fit.height <= 5500);
  });
  await test("selectReadyForListing reports flagged/invalid, never silently drops", () => {
    const ds = [
      { id: "1", status: "ready", title: "T", mainTag: "m", tags: ["a"], description: "d", trademarkFlags: ["nike"] },
      { id: "2", status: "ready", title: "T2", mainTag: "m", tags: ["a"], description: "d", trademarkFlags: [] },
      { id: "3", status: "ready", title: "", mainTag: "", tags: [], description: "", trademarkFlags: [] },
      { id: "4", status: "draft", title: "T4", mainTag: "m", tags: ["a"], description: "d", trademarkFlags: [] }
    ];
    const sel = LIB.selectReadyForListing(ds, {});
    assert.deepStrictEqual(sel.ready.map((d) => d.id), ["2"]);
    assert.deepStrictEqual(sel.flaggedSkipped.map((d) => d.id), ["1"]);
    assert.deepStrictEqual(sel.invalid.map((d) => d.id), ["3"]);
    assert.deepStrictEqual(LIB.selectReadyForListing(ds, { includeFlagged: true }).ready.map((d) => d.id), ["1", "2"]);
  });
  await test("openai/grok chat listing request shape (image + text-only)", () => {
    const withImg = LIB.buildChatListingRequest("openai", "prompt", { model: "gpt-4o-mini", imageDataUrl: "data:image/png;base64,AAAA" });
    assert.strictEqual(withImg.model, "gpt-4o-mini");
    assert.strictEqual(withImg.messages[1].content[0].type, "text");
    assert.strictEqual(withImg.messages[1].content[1].type, "image_url");
    assert.ok(withImg.messages[1].content[1].image_url.url.startsWith("data:image/png"));
    const grok = LIB.buildChatListingRequest("grok", "prompt", {});
    assert.strictEqual(grok.model, "grok-4");
    assert.strictEqual(grok.messages[1].content.length, 1);
    assert.deepStrictEqual(grok.response_format, { type: "json_object" });
  });
  await test("chat listing parse + 400 image fallback flow (mock fetch)", async () => {
    const okPayload = { choices: [{ message: { content: '{"title":"Funny Cat","mainTag":"funny cat","tags":["cat","space"],"description":"Cute cat."}' } }] };
    const m = LIB.parseChatListingResponse(okPayload);
    assert.strictEqual(m.title, "Funny Cat");
    assert.strictEqual(m.mainTag, "funny cat");
    const arrPayload = { choices: [{ message: { content: [{ type: "text", text: '{"title":"Dog","main_tag":"dog","tags":["dog"],"description":"Good dog."}' }] } }] };
    assert.strictEqual(LIB.parseChatListingResponse(arrPayload).mainTag, "dog");
    assert.throws(() => LIB.parseChatListingResponse({ choices: [] }), /empty/);
    // simulate dashboard fallback: image request 400 -> text-only retry -> parse
    const calls = [];
    const mockFetch = async (body) => {
      calls.push(body);
      const hasImage = body.messages[1].content.some((c) => c.type === "image_url");
      if (hasImage) return { ok: false, status: 400, data: { error: { message: "image_url not supported by this model" } } };
      return { ok: true, status: 200, data: okPayload };
    };
    let r = await mockFetch(LIB.buildChatListingRequest("grok", "p", { imageDataUrl: "data:image/png;base64,AAAA" }));
    assert.strictEqual(r.status, 400);
    r = await mockFetch(LIB.buildChatListingRequest("grok", "p", {}));
    assert.strictEqual(LIB.parseChatListingResponse(r.data).title, "Funny Cat");
    assert.strictEqual(calls.length, 2);
    assert.ok(/invalid API key/.test(LIB.providerApiError("OpenAI", 401, {})));
    assert.ok(/model not found/.test(LIB.providerApiError("Grok", 404, {})));
  });
  await test("pipeline stages run in order with progress (mocks)", async () => {
    const order = [], progress = [];
    const stages = ["generate", "removeBg", "queue", "listing", "trademark", "send"].map((name) => ({
      name, label: name,
      run: async (ctx) => { order.push(name); ctx[name] = true; return name + "-ok"; }
    }));
    const ctx = {};
    const results = await LIB.runPipelineStages(stages, ctx, (ev) => progress.push(ev.stage + ":" + ev.state));
    assert.deepStrictEqual(order, ["generate", "removeBg", "queue", "listing", "trademark", "send"]);
    assert.strictEqual(results.send, "send-ok");
    assert.strictEqual(progress[0], "generate:running");
    assert.strictEqual(progress[progress.length - 1], "send:done");
  });
  await test("pipeline stops on error, later stages never run, stage named", async () => {
    const order = [];
    const stages = [
      { name: "generate", run: async () => { order.push("generate"); return 2; } },
      { name: "listing", run: async () => { order.push("listing"); throw new Error("invalid API key"); } },
      { name: "send", run: async () => { order.push("send"); } }
    ];
    await assert.rejects(LIB.runPipelineStages(stages, {}, () => {}),
      (e) => e.pipelineStage === "listing" && /invalid API key/.test(e.message));
    assert.deepStrictEqual(order, ["generate", "listing"]);
  });
  await test("v1.2 UI present (still in v1.3): BG controls, pipeline, list-all, listing provider + chat models", () => {
    const html = fs.readFileSync(path.join(ROOT, "dashboard/index.html"), "utf8");
    for (const id of ["autoRemoveBg", "bgResize", "bgTolerance", "btnRemoveBgAll", "bgStatus",
      "btnPipeline", "btnListAll", "listingProvider", "openaiChatModel", "grokChatModel"])
      assert.ok(html.includes(`id="${id}"`), id);
    assert.ok(html.includes("Generate + Remove BG + Listing + Send to TeePublic"));
    assert.ok(html.includes("List all ready on TeePublic"));
    assert.ok(html.includes("solid white/black/color backgrounds"));
    const js = fs.readFileSync(path.join(ROOT, "dashboard/js/dashboard.js"), "utf8");
    for (const needle of ["removeBgForDesign", "restoreOriginal", "removeBgAll", "runPipeline",
      "aiGenerateChat", "__orig", "selectReadyForListing", "runPipelineStages"])
      assert.ok(js.includes(needle), needle);
    const cfg = fs.readFileSync(path.join(ROOT, "shared/config.js"), "utf8");
    assert.ok(cfg.includes('version: "1.3.1"'));
    for (const name of ["manifest.json", "manifest.firefox.json"]) {
      const m = JSON.parse(fs.readFileSync(path.join(ROOT, "extension", name), "utf8"));
      assert.strictEqual(m.version, "1.3.1", name);
    }
  });


  /* ---------- v1.3 pack ---------- */
  console.log("v1.3 pack");
  await test("research dedupe by canonical URL + CSV + search URL", () => {
    const items = LIB.dedupeResearch([
      { title: "Funny Cat", url: "https://www.teepublic.com/t-shirt/1-funny-cat?ref=x", keyword: "cat" },
      { title: "Funny Cat dup", url: "https://www.teepublic.com/t-shirt/1-funny-cat" },
      { title: "Retro Dog", url: "https://www.teepublic.com/t-shirt/2-retro-dog#top", tags: ["dog", "retro"] },
      { title: "", url: "https://www.teepublic.com/t-shirt/3" },
      { title: "No URL" }
    ]);
    assert.strictEqual(items.length, 2);
    assert.strictEqual(items[0].url, "https://www.teepublic.com/t-shirt/1-funny-cat");
    const csv = LIB.researchToCSV(items);
    assert.ok(csv.startsWith("title,url,keyword,tags,collected_at"));
    assert.ok(csv.includes("dog|retro"));
    assert.strictEqual(LIB.searchUrl("https://www.teepublic.com/t-shirts?query={q}", "funny cat"),
      "https://www.teepublic.com/t-shirts?query=funny%20cat");
  });
  await test("research extraction on mock grid DOM (cards, dedupe, ignores nav/upload)", () => {
    const html = `<!DOCTYPE html><body>
      <nav><a href="/login">Log in</a><a href="/designs/new">Upload Art</a><a href="/cart">Cart</a></nav>
      <div class="grid">
        <article><a href="/t-shirt/111-funny-cat-astronaut"><img alt="Funny Cat Astronaut T-Shirt"></a>
          <span class="tag">cat</span><span class="tag">space</span></article>
        <article><a href="/t-shirt/111-funny-cat-astronaut?ref=grid"><img alt="Funny Cat Astronaut"></a></article>
        <article><a href="/hoodie/222-retro-gaming"><img alt="Retro Gaming Hoodie"></a></article>
        <article><a href="/sticker/333-cute-frog"><img alt="Cute Frog Sticker"></a></article>
        <article><a href="/about"><img alt="About us"></a></article>
      </div></body>`;
    const dom = new JSDOM(html, { url: "https://www.teepublic.com/t-shirts?query=cat", runScripts: "outside-only", pretendToBeVisual: true });
    const w = dom.window;
    w.eval(fs.readFileSync(path.join(ROOT, "shared/config.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "shared/lib.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "extension/content/fill.js"), "utf8"));
    const items = w.TPA_FILL.extractDesignCards(w.document, { keyword: "cat", url: w.location.href });
    assert.strictEqual(items.length, 3, JSON.stringify(items));
    assert.strictEqual(items[0].title, "Funny Cat Astronaut");
    assert.strictEqual(items[0].tags.join(","), "cat,space"); // cross-realm array from jsdom
    assert.strictEqual(items[0].keyword, "cat");
    assert.ok(w.TPA_FILL.isSearchGridPage(w.document));
    const empty = new JSDOM("<body><p>hi</p></body>", { url: "https://www.teepublic.com/", runScripts: "outside-only" });
    const ew = empty.window;
    ew.eval(fs.readFileSync(path.join(ROOT, "shared/config.js"), "utf8"));
    ew.eval(fs.readFileSync(path.join(ROOT, "shared/lib.js"), "utf8"));
    ew.eval(fs.readFileSync(path.join(ROOT, "extension/content/fill.js"), "utf8"));
    assert.strictEqual(ew.TPA_FILL.isSearchGridPage(ew.document), false);
  });
  await test("AI niche prompt caps titles, no-sales honesty + parse ideas", () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ title: "Design " + i, url: "https://www.teepublic.com/t-shirt/" + i }));
    const prompt = LIB.buildNichePrompt(many, "cat");
    assert.ok(prompt.includes("100. Design 99"));
    assert.ok(!prompt.includes("101. Design 100"));
    assert.ok(/NO sales/.test(prompt) && /Do not invent sales/.test(prompt));
    const ideas = LIB.parseNicheAnalysis('```json\n{"ideas":[{"niche":"Cat astronauts","angle":"space + pets","designPrompt":"funny cat in helmet","exactText":"SPACE CAT","mainTag":"cat astronaut"}]}\n```');
    assert.strictEqual(ideas.length, 1);
    assert.strictEqual(ideas[0].exactText, "SPACE CAT");
    assert.strictEqual(ideas[0].mainTag, "cat astronaut");
    assert.throws(() => LIB.parseNicheAnalysis('{"ideas":[]}'), /no niche ideas/);
  });
  await test("product toggles mock: sets on/off by label, kids variants distinct, missing logged", async () => {
    const html = `<!DOCTYPE html><body><form>
      <label><input type="checkbox" name="p1" checked> T-Shirt</label>
      <label><input type="checkbox" name="p2" checked> Hoodie</label>
      <label><input type="checkbox" name="p3"> Kids Hoodie</label>
      <label><input type="checkbox" name="p4" checked> Kids</label>
      <label><input type="checkbox" name="p5" checked> Long Sleeve</label>
      <label><input type="checkbox" name="p6"> Kids Long Sleeve</label>
      <button type="button" aria-pressed="true" aria-label="Tank">Tank</button>
    </form></body>`;
    const dom = new JSDOM(html, { url: "https://www.teepublic.com/designs/new", runScripts: "outside-only", pretendToBeVisual: true });
    const w = dom.window, doc = w.document;
    w.eval(fs.readFileSync(path.join(ROOT, "shared/config.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "shared/lib.js"), "utf8"));
    w.eval(fs.readFileSync(path.join(ROOT, "extension/content/fill.js"), "utf8"));
    const logs = [];
    const res = w.TPA_FILL.setProductToggles(doc,
      { tshirt: true, hoodie: false, tank: false, crewneck: true, longSleeve: true, baseballTee: true, kids: false, kidsHoodie: true, kidsLongSleeve: false },
      (m) => logs.push(m));
    assert.strictEqual(doc.querySelector('[name="p1"]').checked, true);
    assert.strictEqual(doc.querySelector('[name="p2"]').checked, false, "hoodie off");
    assert.strictEqual(doc.querySelector('[name="p3"]').checked, true, "kids hoodie on (not confused with hoodie)");
    assert.strictEqual(doc.querySelector('[name="p4"]').checked, false, "kids off");
    assert.strictEqual(doc.querySelector('[name="p5"]').checked, true);
    assert.strictEqual(doc.querySelector('[name="p6"]').checked, false);
    assert.ok(res.found.includes("Hoodie") && res.found.includes("Kids Hoodie"));
    assert.ok(res.missing.includes("Crewneck") && res.missing.includes("Baseball Tee"));
    assert.ok(logs.some((l) => /not found/.test(l)));
    // clamp/normalize defaults: all on, color auto
    const c = LIB.clampDesign({ title: "T", products: { hoodie: false }, defaultColor: "navy" });
    assert.strictEqual(c.products.tshirt, true);
    assert.strictEqual(c.products.hoodie, false);
    assert.strictEqual(c.defaultColor, "Navy");
    assert.strictEqual(LIB.normalizeDefaultColor("bogus"), "auto");
  });
  await test("fillForm applies products + explicit default color, never fatal if missing", async () => {
    const dom = mockDom(), w = dom.window, doc = w.document;
    let navyClicked = false;
    const btn = doc.createElement("button");
    btn.setAttribute("title", "Navy"); btn.type = "button";
    btn.addEventListener("click", () => { navyClicked = true; });
    doc.querySelector("form").appendChild(btn);
    const d2 = Object.assign({}, design, { defaultColor: "Navy", products: { hoodie: false } });
    const res = await w.TPA_FILL.fillForm(doc, d2, { tagDelayMs: 1, pollMs: 10, waitTimeoutMs: 2000, log: () => {} });
    assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
    assert.strictEqual(navyClicked, true, "explicit Navy swatch clicked");
    assert.ok(Array.isArray(res.filled.productsMissing));
  });
  await test("retry eligibility: pre-publish only, never after publish click, cap + backoff", () => {
    assert.strictEqual(LIB.shouldRetryFailure({ stage: "fill", attempt: 0, maxRetries: 2 }), true);
    assert.strictEqual(LIB.shouldRetryFailure({ stage: "processing-timeout", attempt: 1, maxRetries: 2 }), true);
    assert.strictEqual(LIB.shouldRetryFailure({ stage: "fill", attempt: 2, maxRetries: 2 }), false);
    assert.strictEqual(LIB.shouldRetryFailure({ stage: "fill", attempt: 0, maxRetries: 0 }), false);
    assert.strictEqual(LIB.shouldRetryFailure({ stage: "fill", attempt: 0, maxRetries: 2, publishClicked: true }), false);
    assert.strictEqual(LIB.shouldRetryFailure({ stage: "publish", attempt: 0, maxRetries: 3 }), false);
    assert.strictEqual(LIB.shouldRetryFailure({ stage: "unknown", attempt: 0, maxRetries: 3 }), false);
    assert.deepStrictEqual([0, 1, 2].map((a) => LIB.retryBackoffSeconds(a)), [15, 30, 60]);
  });
  await test("mature auto-detect parse: true/false/missing keeps manual", () => {
    const base = { title: "T", mainTag: "m", tags: ["a"], description: "d" };
    assert.strictEqual(LIB.parseGeminiJSON(JSON.stringify({ ...base, mature: true })).mature, true);
    assert.strictEqual(LIB.parseGeminiJSON(JSON.stringify({ ...base, mature: false })).mature, false);
    const missing = LIB.parseGeminiJSON(JSON.stringify(base));
    assert.strictEqual(missing.mature, undefined);
    assert.strictEqual(missing.matureFromAi, false);
    assert.ok(LIB.buildGeminiPrompt("x.png", "", true).includes('"mature":false'));
    const chat = LIB.parseChatListingResponse({ choices: [{ message: { content: JSON.stringify({ ...base, mature: true }) } }] });
    assert.strictEqual(chat.mature, true);
  });
  await test("ZIP writer: CRC32 check value, local+central+end structure, deduped names", () => {
    assert.strictEqual(LIB.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
    const zip = LIB.buildZip([
      { name: "Funny Cat.png", data: new Uint8Array([137, 80, 78, 71]) },
      { name: "Funny Cat.png", data: "second" },
      { name: "metadata.csv", data: "a,b\n1,2\n" }
    ]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    assert.strictEqual(view.getUint32(0, true), 0x04034b50, "local header sig");
    const text = Buffer.from(zip).toString("latin1");
    assert.ok(text.includes("Funny-Cat.png") && text.includes("Funny-Cat-2.png") && text.includes("metadata.csv"));
    const endOff = zip.length - 22;
    assert.strictEqual(view.getUint32(endOff, true), 0x06054b50, "end sig");
    assert.strictEqual(view.getUint16(endOff + 10, true), 3, "entry count");
    const centralOff = view.getUint32(endOff + 16, true);
    assert.strictEqual(view.getUint32(centralOff, true), 0x02014b50, "central sig");
    assert.deepStrictEqual(LIB.dedupeZipNames(["a/b:c.png", "a-b-c.png"]), ["a-b-c.png", "a-b-c-2.png"]);
    // store-only: payload bytes appear verbatim
    assert.ok(text.includes("second"));
  });
  await test("profiles: counter increment, merge max (no double count), cap, CSV, no password", () => {
    let profiles = [LIB.normalizeProfile({ id: "p1", storeName: "MedDesigns", status: "active" }),
                    LIB.normalizeProfile({ id: "p2", storeName: "OldStore", status: "closed" })];
    assert.ok(!("password" in profiles[0]));
    profiles = LIB.incrementProfileCounter(profiles, "p1", "2026-12-19");
    profiles = LIB.incrementProfileCounter(profiles, "p1", "2026-12-19");
    assert.strictEqual(LIB.profileCountOn(profiles[0], "2026-12-19"), 2);
    const merged = LIB.mergeProfileCounts(profiles, { p1: { date: "2026-12-19", count: 2 } }, "2026-12-19");
    assert.strictEqual(LIB.profileCountOn(merged[0], "2026-12-19"), 2, "re-poll must not double count");
    const merged2 = LIB.mergeProfileCounts(merged, { p1: { date: "2026-12-19", count: 5 } }, "2026-12-19");
    assert.strictEqual(LIB.profileCountOn(merged2[0], "2026-12-19"), 5);
    assert.strictEqual(LIB.profileCapStatus(merged2[0], 5, "2026-12-19").overCap, true);
    const csv = LIB.profilesToCSV(merged2, "2026-12-19");
    assert.ok(csv.includes("MedDesigns,active") && csv.includes("published_2026-12-19"));
    assert.ok(!/password/i.test(csv));
  });
  await test("bridge whitelist includes research, still rejects unknown", async () => {
    const { w, sent } = bridgeDom();
    dispatch(w, { ns: "tpa-bridge", v: 1, id: "r1", type: "getResearch", payload: {} });
    dispatch(w, { ns: "tpa-bridge", v: 1, id: "r2", type: "clearResearch", payload: {} });
    dispatch(w, { ns: "tpa-bridge", v: 1, id: "r3", type: "stealKey", payload: {} });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(sent.map((m) => m.reqType), ["getResearch", "clearResearch"]);
  });
  await test("v1.3 UI present: research, products, retry, ZIP, profiles (no password field)", () => {
    const html = fs.readFileSync(path.join(ROOT, "dashboard/index.html"), "utf8");
    for (const id of ["researchKeyword", "btnOpenSearch", "btnImportResearch", "btnAiNiches",
      "btnResearchCsv", "btnResearchClear", "researchList", "nicheIdeas", "researchCount", "researchStatus",
      "defaultProducts", "defaultColor", "btnApplyProducts", "btnDownloadQueueZip", "btnDownloadGenZip",
      "maxRetriesInput", "profileName", "profileStatus", "profileNotes", "btnAddProfile",
      "btnProfilesCsv", "activeProfile", "profilesList", "searchUrlTemplate"])
      assert.ok(html.includes(`id="${id}"`), id);
    assert.ok(html.includes("never passwords") || html.includes("never a password"));
    assert.ok(!/id="profilePassword"|name="password"/i.test(html));
    const js = fs.readFileSync(path.join(ROOT, "dashboard/js/dashboard.js"), "utf8");
    for (const needle of ["importResearch", "runAiNiches", "downloadQueueZip", "downloadGeneratedZip",
      "renderProfiles", "data-product", "onlyIds", "matureFromAi", "getResearch"])
      assert.ok(js.includes(needle), needle);
    const content = fs.readFileSync(path.join(ROOT, "extension/content/content.js"), "utf8");
    for (const needle of ["collect-research", "collectResearch", "maybeRetry", "shouldRetryFailure", "profileCounts"])
      assert.ok(content.includes(needle), needle);
  });

  /* ---------- static checks ---------- */
  console.log("static checks");
  await test("every dashboard getElementById/$ id exists in index.html", () => {
    const html = fs.readFileSync(path.join(ROOT, "dashboard/index.html"), "utf8");
    const js = fs.readFileSync(path.join(ROOT, "dashboard/js/dashboard.js"), "utf8");
    const ids = new Set([...js.matchAll(/\$\("([A-Za-z0-9_-]+)"\)/g)].map((m) => m[1]));
    const missing = [...ids].filter((id) => !html.includes('id="' + id + '"'));
    assert.deepStrictEqual(missing, []);
    assert.ok(ids.size >= 25, "ids found: " + ids.size);
  });
  await test("popup ids exist", () => {
    const html = fs.readFileSync(path.join(ROOT, "extension/popup.html"), "utf8");
    const js = fs.readFileSync(path.join(ROOT, "extension/popup.js"), "utf8");
    const ids = [...js.matchAll(/\$\("([A-Za-z0-9_-]+)"\)/g)].map((m) => m[1]);
    assert.deepStrictEqual(ids.filter((id) => !html.includes('id="' + id + '"')), []);
  });
  await test("manifests valid, referenced files exist, bridge matches scoped", () => {
    for (const name of ["manifest.json", "manifest.firefox.json"]) {
      const m = JSON.parse(fs.readFileSync(path.join(ROOT, "extension", name), "utf8"));
      const files = new Set();
      Object.values(m.icons).forEach((f) => files.add(f));
      files.add(m.action.default_popup);
      if (m.background.service_worker) files.add(m.background.service_worker);
      (m.background.scripts || []).forEach((f) => files.add(f));
      m.content_scripts.forEach((cs) => { (cs.js || []).concat(cs.css || []).forEach((f) => files.add(f)); });
      files.forEach((f) => assert.ok(fs.existsSync(path.join(ROOT, "extension", f)), name + " missing " + f));
      const bridge = m.content_scripts.find((cs) => cs.js.includes("content/bridge.js"));
      assert.ok(bridge.matches.includes("https://*.netlify.app/*"));
      assert.ok(!bridge.matches.includes("<all_urls>"));
    }
  });
  await test("shared copies in dashboard/extension match shared/ (no drift)", () => {
    for (const f of ["config.js", "lib.js", "db.js"]) {
      const src = fs.readFileSync(path.join(ROOT, "shared", f), "utf8");
      assert.strictEqual(fs.readFileSync(path.join(ROOT, "dashboard/js", f), "utf8"), src, "dashboard " + f);
      assert.strictEqual(fs.readFileSync(path.join(ROOT, "extension/js", f), "utf8"), src, "extension " + f);
    }
  });
  await test("no secrets / api keys in shipped code", () => {
    const grep = execSync(`grep -rInE "AIza[0-9A-Za-z_-]{10,}" ${ROOT}/dashboard ${ROOT}/extension ${ROOT}/shared || true`).toString();
    assert.strictEqual(grep.trim(), "");
  });
  await test("zip structure: dashboard index at root, extension top folder", () => {
    const out = path.join(process.env.HOME, "workspace/your_files");
    const dash = execSync(`unzip -l ${out}/TeePublic-Automation-Dashboard-Netlify.zip`).toString();
    assert.ok(/ index\.html/.test(dash) && !/teepublic-automation\/index\.html/.test(dash), dash);
    const ext = execSync(`unzip -l ${out}/TeePublic-Automation-Extension.zip`).toString();
    assert.ok(ext.includes("teepublic-automation-extension/manifest.json"), ext);
    assert.ok(ext.includes("teepublic-automation-extension/content/panel.css"));
    assert.ok(ext.includes("teepublic-automation-extension/content/bridge.js"));
    const ff = execSync(`unzip -l ${out}/TeePublic-Automation-Extension-Firefox.zip`).toString();
    assert.ok(ff.includes("teepublic-automation-extension/manifest.json"));
  });
  await test("single-file dashboard has no external css/js refs", () => {
    const html = fs.readFileSync(path.join(ROOT, "dist/index.html"), "utf8");
    assert.ok(!html.includes('href="dashboard.css"'));
    assert.ok(!/src="js\//.test(html));
    assert.ok(html.includes("connBanner"));
  });

  await test("v1.3.1 theme: sidebar shell, nav anchors resolve, ids in built file, no external fonts", () => {
    const dist = fs.readFileSync(path.join(ROOT, "dist/index.html"), "utf8");
    const css = fs.readFileSync(path.join(ROOT, "dashboard/dashboard.css"), "utf8");
    for (const needle of ["app-shell", "sidebar", "side-nav", "brand-mark", "connPill", "connPillText",
      "versionLabel", "sticky-actions", "section-desc"])
      assert.ok(dist.includes(needle), needle);
    const anchors = [...dist.matchAll(/href="#([a-z0-9]+)"/gi)].map((m) => m[1]);
    assert.ok(anchors.length >= 8, "nav anchors: " + anchors.length);
    for (const a of anchors) assert.ok(dist.includes('id="' + a + '"'), "anchor target #" + a);
    const js = fs.readFileSync(path.join(ROOT, "dashboard/js/dashboard.js"), "utf8");
    const ids = new Set([...js.matchAll(/\$\("([A-Za-z0-9_-]+)s?"\)/g)].map((m) => m[1].replace(/s$/, "")));
    const missing = [...js.matchAll(/\$\("([A-Za-z0-9_-]+)"\)/g)].map((m) => m[1])
      .filter((id) => !dist.includes('id="' + id + '"'));
    assert.deepStrictEqual(missing, []);
    assert.ok(css.includes("--navy:#0f172a") && css.includes("@media(max-width:960px)"));
    assert.ok(css.includes("prefers-reduced-motion"));
    assert.ok(!/@import|fonts\.googleapis|url\(https?:/i.test(css), "no external fonts/assets in CSS");
    assert.ok(dist.includes("1.3.1"), "version in built dashboard");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
