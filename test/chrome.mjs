// Headless Chrome driven over the DevTools protocol, for the page tests.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";

export function findChrome() {
  // Chrome first: on Ubuntu, `chromium` is often a snap wrapper that can't start in CI.
  const names = ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"];
  for (const n of names) {
    try {
      return execFileSync("which", [n], { encoding: "utf8" }).trim();
    } catch {}
  }
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return fs.existsSync(mac) ? mac : null;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openChrome(bin, profile) {
  const port = 9300 + Math.floor(Math.random() * 600);
  // Ubuntu runners block the sandbox's user namespaces, so CI runs without it.
  const chrome = spawn(bin, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
    ...(process.env.CI ? ["--no-sandbox"] : []),
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let chromeErr = "";
  chrome.stderr.on("data", (d) => { chromeErr = (chromeErr + d).slice(-4000); });
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
  }
  if (!target) {
    chrome.kill();
    throw new Error(`${bin} didn't start within 30 seconds. Its last output:\n${chromeErr || "(none)"}`);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let seq = 0;
  const waiting = new Map(), errors = [];
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description?.split("\n")[0]);
    if (d.method === "Log.entryAdded" && /Content Security Policy/.test(d.params.entry.text)) errors.push(d.params.entry.text.slice(0, 160));
  });
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
  const mouse = async (type, x, y, modifiers = 0) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1, modifiers });
  const click = async (x, y, modifiers = 0) => {
    await mouse("mousePressed", x, y, modifiers);
    await mouse("mouseReleased", x, y, modifiers);
    await sleep(150);
  };
  const key = async (k, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, text: k.length === 1 && !(modifiers & 6) ? k : undefined, modifiers,
      windowsVirtualKeyCode: k === "Enter" ? 13 : k === "Escape" ? 27 : k.toUpperCase().charCodeAt(0) });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, modifiers });
    await sleep(80);
  };
  return { send, js, mouse, click, key, errors, close: () => chrome.kill() };
}
