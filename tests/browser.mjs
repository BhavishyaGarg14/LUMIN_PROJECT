import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer, preview } from "vite";

const chrome = process.env.LUMIN_CHROME ?? [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/chromium",
].find(existsSync);
assert.ok(chrome, "Set LUMIN_CHROME to a Chromium executable.");
const profile = await mkdtemp(join(tmpdir(), "lumin-chrome-"));
const output = process.env.LUMIN_SCREENSHOTS;
const server = process.env.LUMIN_URL ? null : process.env.LUMIN_TEST_BUILD
  ? await preview({ preview: { host: "127.0.0.1" } })
  : await createServer({ server: { host: "127.0.0.1" } }).then((vite) => vite.listen());
const url = process.env.LUMIN_URL ?? server.resolvedUrls.local[0];
const browser = spawn(chrome, ["--headless", "--disable-extensions", "--no-first-run", "--no-default-browser-check",
  "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
{ stdio: "ignore", windowsHide: true });
const exited = new Promise((resolve) => browser.once("exit", resolve));
const errors = [];
let ws;

async function until(action, label) {
  const deadline = Date.now() + 12000;
  let last;
  do {
    try {
      const result = await action();
      if (result) return result;
    } catch (error) {
      last = error;
    }
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${label}`, { cause: last });
}

try {
  const port = await until(async () => (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0], "start Chrome");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const target = targets.find(({ type, url }) => type === "page" && url === "about:blank")
    ?? targets.find(({ type }) => type === "page");
  assert.ok(target, "Chromium opened a page target");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  ws.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(Error(message.error.message));
      else resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map(({ value, description }) => value ?? description).join(" "));
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const findButton = (label, scope = "body") => `[...document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button,[role=button]')]
    .find(el => !el.closest('[hidden]') && !el.disabled && (el.getAttribute('aria-label') ?? el.textContent.trim()) === ${JSON.stringify(label)})`;
  const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, ...extra });
  const click = async (label, scope) => {
    const [x, y] = await until(() => evaluate(`(() => {
      const el = ${findButton(label, scope)};
      if (!el) return false;
      el.scrollIntoView({block:'nearest'});
      const rect = el.getBoundingClientRect();
      return [rect.x + rect.width/2, rect.y + rect.height/2];
    })()`), label);
    await mouse("mousePressed", x, y, { button: "left", clickCount: 1 });
    await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
  };
  const visible = (selector, text) => until(() => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`), `${selector} contains ${text}`);
  const setValue = (selector, value) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const size = (width, height, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
  async function shot(name) {
    if (!output) return;
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    await mkdir(output, { recursive: true });
    await writeFile(join(output, name + ".png"), Buffer.from(data, "base64"));
  }

  await send("Runtime.enable");
  await send("Page.enable");
  await size(1440, 900);
  const navigation = await send("Page.navigate", { url });
  assert.equal(navigation.errorText, undefined, `Navigation failed for ${url}`);
  await visible(".overview h1", "Plan spaces more people can use.").catch(async (error) => {
    console.error(await evaluate(`JSON.stringify({
      url: location.href,
      readyState: document.readyState,
      title: document.title,
      heading: document.querySelector(".overview h1")?.textContent,
      body: document.body?.innerText.slice(0, 500),
    })`), errors);
    throw error;
  });
  await visible(".cutaway-controls [role=status]", "from the west entrance to Lab 204.");
  await until(() => evaluate("!!document.querySelector('.cutaway-route')"), "walking route on the landing page");
  await shot("landing-desktop");
  await click("Manual wheelchair", ".cutaway-controls");
  await visible(".cutaway-controls [role=status]", "doorway blocks this wheelchair profile");
  assert.equal(await evaluate("!!document.querySelector('.cutaway-route')"), false);
  await size(390, 844);
  assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "landing page fits at 390px");
  assert.ok(await evaluate("!!document.querySelector('.landing-demo-btn') && document.querySelector('.landing-demo-btn').getBoundingClientRect().width > 0"), "top-right Demo control visible on mobile");
  await shot("landing-mobile");
  await size(320, 844);
  assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "landing page fits at 320px");
  await size(1440, 900);
  await click("Demo", ".landing-header");
  assert.equal(await evaluate("location.hash"), "#workspace");
  await click("LUMIN overview");
  await visible(".overview h1", "Plan spaces more people can use.");
  await click("Open workspace");
  assert.equal(await evaluate("location.hash"), "#workspace");
  console.log("PASS default landing, route preview, mobile layout and workspace entry");
  await visible(".route-summary", "No path fits").catch(async (error) => {
    console.error(await evaluate("document.body.innerText.slice(0, 1000)"), errors);
    throw error;
  });
  await evaluate(`document.querySelector('input[value=walking]').click()`);
  await until(() => evaluate("!!document.querySelector('.route-trace')"), "walking route");
  await evaluate(`document.querySelector('input[value=manual_wheelchair]').click()`);
  await visible(".route-summary", "No path fits");
  await shot("workspace-desktop");
  console.log("PASS campus startup and pedestrian/wheelchair routes");

  await click("Zoom in", ".map-tools");
  await visible(".map-readout", "125%");
  await click("Reset view", ".map-tools");
  await visible(".map-readout", "100%");
  const [mapX, mapY] = await evaluate(`(() => { const r=document.querySelector('.floor-svg').getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height*.45]; })()`);
  const original = () => evaluate("document.querySelector('.floor-svg').getAttribute('viewBox')");
  const initial = await original();
  await mouse("mouseWheel", mapX, mapY, { deltaX: 0, deltaY: -210 });
  await until(async () => (await original()) !== initial, "wheel zoom");
  const zoomed = await original();
  await mouse("mousePressed", mapX, mapY, { button: "left", clickCount: 1 });
  await mouse("mouseMoved", mapX + 45, mapY + 25, { buttons: 1 });
  await mouse("mouseReleased", mapX + 45, mapY + 25, { button: "left", clickCount: 1 });
  await until(async () => (await original()) !== zoomed, "map pan");
  await click("Fit to screen");
  assert.equal(await original(), initial);
  await click("Measure distance");
  for (const name of ["Room A", "Lab 204"]) {
    await evaluate(`${findButton(name, ".floor-svg")}.focus()`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  }
  await visible(".map-readout output", "10.80 m");
  await click("Reset view", ".map-tools");
  console.log("PASS 2D wheel zoom, pan, fit, reset and keyboard measurement");

  await click("Evacuation");
  await evaluate("document.querySelector('.admin-switch input').click()");
  await visible(".kpi-grid", "E01");
  await click("Disable E01Enabled", ".admin-controls");
  await visible(".kpi-grid", "E02");
  await click("Disable E02Enabled", ".admin-controls");
  await visible(".route-summary", "No enabled exit");
  await click("Enable E01Disabled", ".admin-controls");
  await click("Enable E02Disabled", ".admin-controls");
  console.log("PASS exit rerouting and no-valid-route state");

  await click("Redesign Optimizer");
  await click("Run Optimizer");
  await visible(".compare-card table", "90%");
  await click("Preview proposed layout");
  await visible(".plan-metadata", "Proposed layout");
  await click("Apply proposal");
  await click("Restore original layout");
  await click("Run Optimizer");
  await visible(".compare-card table", "90%");
  await click("Discard proposal");
  assert.equal(await evaluate("!!document.querySelector('.compare-card')"), false);
  console.log("PASS optimizer compare, preview, apply, restore and discard");

  await click("3D");
  await until(() => evaluate("!!document.querySelector('.volumetric-canvas canvas')"), "3D canvas").catch(async (error) => {
    console.error(await evaluate("document.querySelector('.plan-stage')?.innerText"), errors);
    await shot("3d-diagnostic");
    throw error;
  });
  await click("Rotate left");
  await click("Zoom in", ".volume-camera");
  await click("Focus selection");
  await click("Top down");
  await click("Perspective");
  await shot("workspace-3d");
  await click("2D");
  assert.equal(await evaluate(`${findButton("Lab 204", ".floor-svg")}.getAttribute('aria-pressed')`), "true");
  console.log("PASS 3D camera controls and synchronized selection");

  await click("Import plan");
  await visible(".import-empty", "Choose a floor plan");
  const upload = (type) => evaluate(`(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800; canvas.height = 400;
    const ink = canvas.getContext('2d');
    ink.fillStyle = '#f4f3ec'; ink.fillRect(0,0,800,400);
    ink.strokeStyle = '#607774'; ink.lineWidth = 4; ink.strokeRect(120,80,560,240);
    ink.fillStyle = '#607774'; ink.font = '16px sans-serif'; ink.fillText('FLOOR PLAN TEST FIXTURE', 145, 112);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'fixture.png', { type: ${JSON.stringify(type)} }));
    const input = document.querySelector('#plan-file');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await upload("text/plain");
  await visible("[role=alert]", "Choose a PNG");
  await upload("image/png");
  await visible(".import-map .plan-metadata", "Uncalibrated");
  await visible(".import-source [role=status]", "Geometry ready");
  await setValue('input[name=distance]', "11.2");
  await click("Calibrate scale");
  await visible(".import-map .plan-metadata", "Calibrated");
  await visible(".import-source [role=status]", "Scale calibrated from the reference wall.");
  const savedPlanId = await evaluate("document.querySelector('[data-plan-id]')?.getAttribute('data-plan-id')");
  assert.match(savedPlanId, /^[0-9a-f-]{36}$/i, "each imported plan receives a UUID");
  const importTime = await evaluate("performance.timeOrigin");
  await send("Page.reload");
  await until(() => evaluate(`performance.timeOrigin !== ${importTime} && !!document.querySelector('.saved-plan-select')`),
    "saved plan selector after reload");
  await visible(".saved-plan-select", "fixture.png");
  await setValue(".saved-plan-select", savedPlanId);
  await visible(".import-source [role=status]", "Saved plan restored.");
  await visible(".import-map .plan-metadata", "Calibrated");
  assert.equal(await evaluate("document.querySelector('[data-plan-id]')?.getAttribute('data-plan-id')"), savedPlanId);
  const feature = await evaluate("document.querySelector('.import-inspector select').value");
  const mockExtraction = !feature.startsWith("wall-");
  const expectMock = process.env.VITE_LUMIN_MOCK_EXTRACTION === "1";
  if (!process.env.LUMIN_URL) assert.equal(mockExtraction, expectMock, "extraction provider");
  if (!mockExtraction) {
    assert.ok(feature.startsWith("wall-"), "custom image upload reaches the live extraction endpoint");
    console.log("PASS custom image upload returns live extraction geometry");
  }
  let reviewFeature = mockExtraction ? "Room 1" : feature;
  if (mockExtraction) await setValue(".import-inspector select", reviewFeature);
  await visible(".import-inspector", mockExtraction ? "Inferred" : "Detected");
  if (!mockExtraction) {
    const features = await evaluate("[...document.querySelector('.import-inspector select').options].map(({textContent}) => textContent)");
    assert.equal(features.filter((label) => label.includes("Detected")).length, 4);
    assert.ok(features.some((label) => label.includes("Unclassified Room")));
    assert.ok(await evaluate("!!document.querySelector('.import-map .floor-svg image')"), "source image overlay");
    assert.ok(await evaluate("Math.abs(Number(document.querySelector('input[name=x0]').value) - 120) < 5"),
      "detected wall aligns with the fixture");
  }
  await setValue("input[name=x0]", "128");
  await click("Save correction");
  await visible(".import-source [role=status]", "Correction saved");
  if (!mockExtraction) await visible(".import-map .plan-metadata", "Uncalibrated");
  await click("Mark verified");
  await visible(".import-inspector", "Verified by reviewer");
  if (!mockExtraction) {
    const wallId = await evaluate("document.querySelector('.import-inspector select').value");
    const wallPoints = await evaluate(`(() => {
      const x0=Number(document.querySelector('input[name=x0]').value);
      const y0=Number(document.querySelector('input[name=y0]').value);
      const x1=Number(document.querySelector('input[name=x1]').value);
      const y1=Number(document.querySelector('input[name=y1]').value);
      const length=Math.hypot(x1-x0,y1-y0);
      const unitX=(x1-x0)/length, unitY=(y1-y0)/length;
      const centerX=(x0+x1)/2, centerY=(y0+y1)/2;
      return [[centerX-20*unitX,centerY-20*unitY],[centerX+20*unitX,centerY+20*unitY]];
    })()`);
    await click("Add door");
    await setValue('select[name=doorWall]', wallId);
    for (let point = 0; point < 2; point++) {
      await setValue(`input[name=doorX${point}]`, String(wallPoints[point][0]));
      await setValue(`input[name=doorY${point}]`, String(wallPoints[point][1]));
    }
    await click("Save door");
    await visible(".import-inspector", "Door · Manually corrected");

    const roomId = await evaluate("[...document.querySelector('.import-inspector select').options].find(({textContent}) => textContent.includes('Unclassified Room'))?.value");
    assert.ok(roomId, "OpenCV-only room labels stay unclassified");
    await setValue(".import-inspector select", roomId);
    await setValue('input[name=featureName]', "Meeting Room");
    await click("Save label");
    await visible(".import-inspector", "Meeting Room");
    await visible(".import-inspector", "Needs review");
    reviewFeature = "Meeting Room";
  }
  await shot("import-desktop");
  await click("3D", ".import-map");
  await visible(".volume-caption", reviewFeature);
  await click("2D", ".import-map");
  assert.equal(await evaluate(`${findButton(`${reviewFeature}, corrected`, ".floor-svg")}.getAttribute('aria-pressed')`), "true");
  for (const width of [1024, 768, 390, 320]) {
    await size(width, 844);
    assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), `overflow at ${width}px`);
    if (width === 390) {
      await evaluate("window.scrollTo(0,0)");
      await shot("import-mobile");
    }
  }
  await size(1440, 900);
  const demoChooser = ".demo-plan-select";
  for (const [plan, room] of [
    ["06-iiitd-rd-b219.png", "B-219 Meeting Area"],
    ["07-iiitd-lhc-third-floor.png", "Placement Officer"],
    ["08-iiitd-lhc-second-floor-interior.png", "Main Lobby"],
  ]) {
    await setValue(demoChooser, plan);
    await visible(".import-map .map-header", plan);
    await visible(".import-map .plan-metadata", "Traced reference");
    assert.ok(await evaluate("!!document.querySelector('.import-map .floor-svg image')"), plan);
    await click("3D", ".import-map");
    await click("Top down", ".volume-camera");
    await until(() => evaluate(`(() => {
      const label = ${findButton(room, ".volume-room-labels")};
      if (!label || getComputedStyle(label).visibility !== 'visible') return false;
      label.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = label.getBoundingClientRect();
      return width > 0 && height > 0 && document.elementFromPoint(x + width / 2, y + height / 2) === label;
    })()`), `selectable room label for ${room}`);
    await click(room, ".volume-room-labels");
    await visible(".volume-caption", room);
    await click("2D", ".import-map");
  }
  console.log("PASS three bundled IIIT Delhi traces render with selectable room labels");
  if (!mockExtraction) {
    await setValue(demoChooser, "05-iiitd-lhc-second-floor.png");
    await visible(".import-map .map-header", "05-iiitd-lhc-second-floor.png");
    await visible(".import-source [role=status]", "Geometry ready");
    await visible(".import-map .plan-metadata", "Traced reference");
    assert.ok(await evaluate("document.querySelectorAll('.import-map .extracted-hit').length > 30"),
      "IIIT Delhi reference renders walls over the source");
    await size(1440, 900);
    await click("3D", ".import-map");
    await until(() => evaluate(`[...document.querySelectorAll('.volume-room-labels button')].some(
      el => el.textContent === 'Lecture Room 03' && getComputedStyle(el).visibility === 'visible')`),
      "projected 3D lecture room label");
    assert.equal(await evaluate("document.querySelectorAll('.volume-room-labels button').length"), 9);
    await click("Lecture Room 03", ".volume-room-labels");
    await visible(".volume-caption", "Lecture Room 03");
    await shot("iiitd-3d");
    await click("Room labels", ".volume-camera");
    assert.equal(await evaluate("!!document.querySelector('.volume-room-labels')"), false);
    await click("Room labels", ".volume-camera");
    await click("2D", ".import-map");
    await visible(".api-badge", "Live extraction");
    console.log("PASS IIIT Delhi reference imports and displays selectable 3D room labels");
    await setValue(demoChooser, "01-corner-apartment.png");
    await visible(".import-map .map-header", "01-corner-apartment.png");
    await visible(".import-map .plan-metadata", "Uncalibrated");
    await visible(".import-source [role=status]", "Geometry ready");
    assert.ok(await evaluate("document.querySelector('.import-inspector select').value.startsWith('wall-')"),
      "untraced demo selection reaches the live extraction endpoint");
    console.log("PASS untraced demo selection fetches its image and extracts geometry");
  }
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await click("Accessibility");
  await evaluate("document.querySelector('input[value=walking]').click()");
  await until(() => evaluate("!!document.querySelector('.route-trace')"), "reduced motion walking route");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.route-trace')).animationName"), "none");
  await size(1440, 900);
  await click("Dark mode");
  assert.equal(await evaluate("document.querySelector('.app-shell').dataset.theme"), "dark");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.kpi dd')).color"), "rgb(45, 212, 191)");
  await shot("workspace-dark");
  const themePage = await evaluate("performance.timeOrigin");
  await send("Page.reload");
  await until(() => evaluate(`performance.timeOrigin !== ${themePage} && document.querySelector('.app-shell')?.dataset.theme === 'dark'`), "persisted dark theme");
  await click("Dark mode");
  assert.equal(await evaluate("document.querySelector('.app-shell').dataset.theme"), "light");
  await click("LUMIN overview");
  await visible(".overview h1", "Plan spaces more people can use.");
  await click("Open workspace");
  await visible(".map-header h2", "Ground floor");
  assert.deepEqual(errors, []);
  console.log("PASS import validation, scale, corrections, verification, responsive widths, themes and reduced motion");
  console.log("PASS no uncaught page exceptions or console errors");
} finally {
  ws?.close();
  await server?.close();
  browser.kill();
  await Promise.race([exited, delay(1500)]);
  if (dirname(resolve(profile)) === resolve(tmpdir()) && basename(profile).startsWith("lumin-chrome-")) {
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }).catch(() => {});
  }
}
