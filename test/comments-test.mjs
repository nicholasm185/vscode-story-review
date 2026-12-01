// Usage: node test/comments-test.mjs [chrome]. Runs comments.js on the fixture review in headless Chrome, with GitHub stood in by messages.
import fs from "node:fs";
import path from "node:path";
import { findChrome, openChrome, sleep } from "./chrome.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, "..", "test-out");
fs.mkdirSync(out, { recursive: true });
const chromeBin = process.argv[2] || process.env.CHROME || findChrome();
if (!chromeBin) {
  console.error("No Chrome or Chromium found. Pass its path, or set CHROME.");
  process.exit(2);
}

const FILE = "shop/cart.go";
const reviewDir = path.join(here, "fixture", "review");
const nonce = "testnonce";
const page = fs.readFileSync(path.join(reviewDir, "page.html"), "utf8").replace(/<script(?![^>]*type="text\/markdown")/g, `<script nonce="${nonce}"`);
const media = (f) => fs.readFileSync(path.join(here, "..", "media", f), "utf8");
fs.writeFileSync(path.join(out, "comments.html"),
  `<!doctype html><html><head><meta charset="utf-8">` +
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data: https:; script-src 'nonce-${nonce}'">` +
  `<style>${media("bridge.css")}</style>` +
  `<script nonce="${nonce}">window.__msgs = []; window.acquireVsCodeApi = () => ({ postMessage: (m) => window.__msgs.push(JSON.parse(JSON.stringify(m))) }); window.__srState = {};</script>` +
  `<script nonce="${nonce}">${media("bridge.js")}</script><script nonce="${nonce}">${media("comments.js")}</script></head><body class="vscode-dark">${page}</body></html>`);

let c;
try {
  c = await openChrome(chromeBin, path.join(out, "chrome-profile-comments"));
} catch (e) {
  console.error(e.message);
  process.exit(2);
}
const { send, js, mouse, click, key, errors } = c;
await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "file://" + path.join(out, "comments.html") });
await sleep(2000);

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`);
const shot = async (name) => {
  if (!process.env.SHOTS) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(out, name), Buffer.from(r.result.data, "base64"));
};
const postMsg = (m) => js(`window.postMessage(${JSON.stringify(m)}, "*")`).then(() => sleep(150));
const lastMsg = (type) => js(`JSON.stringify(window.__msgs.filter(m => m.type === "${type}").pop() || null)`).then(JSON.parse);

// Lines of FILE's diff as the page shows them: [kind, old, new] per unified row.
const rows = await js(`[...document.querySelector('.file[data-file="${FILE}"] table.diff').rows].filter(r => !r.classList.contains("pin"))
  .map(r => [r.className.split(" ")[0], +r.cells[0].textContent || 0, +r.cells[1].textContent || 0])`);
const adds = rows.filter((r) => r[0] === "add").map((r) => r[2]);
const del = rows.find((r) => r[0] === "del")[1];
const ctx = rows.find((r) => r[0] === "ctx")[2];
const [ADD, ADD2] = [adds[0], adds[2]];

// The centre of a line's sign cell, or of its code cell, in the visible table.
const at = (side, line, cell = "code", scroll = true) => js(`(() => {
  const block = document.querySelector('.file[data-file="${FILE}"]');
  for (const table of block.querySelectorAll("table.diff")) {
    if (!table.offsetParent) continue;
    for (const tr of table.rows) {
      if (tr.classList.contains("pin")) continue;
      const ln = table.classList.contains("sp") && [...tr.cells].find((c) => c.classList.contains("ln") && c.classList.contains("nl") === ("${side}" === "new"));
      if (table.classList.contains("sp") && !ln) continue;
      const tds = ln ? [ln, ln.nextElementSibling, ln.nextElementSibling.nextElementSibling] : null;
      const n = tds ? +tds[0].textContent : +tr.cells["${side}" === "old" ? 0 : 1].textContent;
      if (n !== ${line}) continue;
      if (!tds && "${side}" === "new" && tr.classList.contains("del")) continue;
      if (!tds && "${side}" === "old" && tr.classList.contains("add")) continue;
      const td = tds ? tds["${cell}" === "code" ? 2 : 1] : tr.querySelector("${cell}" === "code" ? "td.code" : "td.sg");
      if (${scroll}) td.scrollIntoView({ block: "center", behavior: "instant" });
      const b = td.getBoundingClientRect();
      return { x: b.left + Math.min(40, b.width / 2), y: b.top + b.height / 2 };
    }
  }
  return null;
})()`);

async function plusOn(side, line) {
  const p = await at(side, line);
  if (!p) return null;
  // Scrolling hides the +, and a pointer that ends where it already was sends no move.
  await mouse("mouseMoved", 1, 1);
  await mouse("mouseMoved", p.x, p.y);
  await sleep(100);
  const b = await js(`(() => { const b = document.querySelector(".sr-plus"); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  return b;
}

// Before GitHub answers, nothing offers to post.
{
  const p = await plusOn("new", ADD);
  check("before GitHub answers there's no + and no Post button", !p && (await js(`document.querySelectorAll(".sr-post").length`)) === 0);
}

const cm = (over) => ({ id: "C" + Math.random().toString(36).slice(2, 7), author: "amy", when: new Date(Date.now() - 7200e3).toISOString(),
  html: "<p>Looks off</p>", body: "Looks off", pending: false, canEdit: false, canDelete: false, url: "https://github.com/x/c", ...over });
const threads = [
  { id: "T1", path: FILE, place: "line", side: "new", line: ADD, resolved: false, canReply: true,
    comments: [cm({ html: `<p>hi <script>window.__pwned = 1</script><a href="javascript:window.__pwned=2" onclick="window.__pwned=3">l</a><img src="x" onerror="window.__pwned=4"></p>` })] },
  { id: "T2", path: FILE, place: "line", side: "old", line: del, resolved: false, canReply: true,
    comments: [cm({ id: "MINE", author: "me", pending: true, canEdit: true, canDelete: true, body: "draft text", html: "<p>draft text</p>" })] },
  { id: "T3", path: FILE, place: "file", resolved: false, canReply: true, comments: [cm({ body: "about the file", html: "<p>about the file</p>" })] },
  { id: "T4", path: "gone/away.go", place: "file", resolved: false, canReply: false, comments: [cm({})] },
  { id: "T5", path: FILE, place: "line", side: "new", line: ctx, resolved: true, canReply: true, comments: [cm({})] },
  { id: "T6", path: FILE, place: "file", side: "new", line: 3, away: "outdated", resolved: false, canReply: true, comments: [cm({})] },
];
await postMsg({ type: "ghState", viewer: "me", draft: 1, threads });

const where = (id) => js(`(() => {
  const card = document.querySelector('.sr-thread[data-thread="${id}"]');
  if (!card) return null;
  const tr = card.closest("tr");
  let prev = tr && tr.previousElementSibling;
  while (prev && prev.classList.contains("pin")) prev = prev.previousElementSibling;
  const table = tr && tr.closest("table");
  return { row: !!tr, pin: !!tr && tr.classList.contains("pin"), split: !!table && table.classList.contains("sp"), shown: !!card.offsetParent,
    prev: prev ? [...prev.cells].map(c => c.textContent.trim()).filter(t => /^\\d+$/.test(t)).map(Number) : null,
    file: !!card.closest(".sr-gh-file"), other: !!card.closest(".sr-gh-other"), list: !card.querySelector(".sr-t-list").hidden,
    head: card.querySelector(".sr-t-head").textContent, toggle: card.querySelector(".sr-t-toggle").textContent };
})()`);
{
  const t1 = await where("T1");
  check("a line thread sits right under its line, as a pin row", t1 && t1.row && t1.pin && t1.prev.includes(ADD) && t1.shown, JSON.stringify(t1));
  const t2 = await where("T2");
  check("an old-side thread sits under the removed line", t2 && t2.row && t2.prev.includes(del), JSON.stringify(t2));
  check("a draft comment is marked Draft and offers Edit and Delete", await js(`(() => { const n = document.querySelector('[data-comment="MINE"]'); return !!n.querySelector(".sr-badge") && [...n.querySelectorAll("button")].map(b => b.textContent).join() === "Edit,Delete"; })()`));
  const t3 = await where("T3");
  check("a file thread sits above the file's diff", t3 && !t3.row && t3.file && !t3.other, JSON.stringify(t3));
  const t4 = await where("T4");
  check("a thread on a file the page doesn't show gets its own section", t4 && t4.other, JSON.stringify(t4));
  const t5 = await where("T5");
  check("a resolved thread starts folded", t5 && !t5.list && /Resolved/.test(t5.head) && /Show 1 comment/.test(t5.toggle), JSON.stringify(t5));
  const t6 = await where("T6");
  check("an outdated thread says so above the file, naming its line", t6 && t6.file && /Line 3/.test(t6.head) && /Outdated/.test(t6.head), JSON.stringify(t6));
  const safe = await js(`(() => { const b = document.querySelector('.sr-thread[data-thread="T1"] .sr-cmt-b'); return { pwned: window.__pwned || 0, script: !!b.querySelector("script"), js: !!b.querySelector('[href^="javascript"]'), on: !!b.querySelector("[onclick], [onerror]") }; })()`);
  check("comment HTML is cleaned before it's shown", !safe.pwned && !safe.script && !safe.js && !safe.on, JSON.stringify(safe));
}
await shot("comments-unified.png");

// Split view, built after the threads arrived, carries them; a thread arriving later joins too.
await key("s");
await sleep(300);
{
  const t1 = await where("T1"), t2 = await where("T2");
  check("split view keeps line threads under their lines", t1?.split && t1.shown && t2?.split && t2.shown, JSON.stringify({ t1, t2 }));
}
await postMsg({ type: "ghState", viewer: "me", draft: 1, threads: [...threads, { id: "T7", path: FILE, place: "line", side: "new", line: ADD2, resolved: false, canReply: true, comments: [cm({})] }] });
{
  const t7 = await where("T7");
  check("a thread arriving in split view shows there", t7?.split && t7.shown && t7.prev.includes(ADD2), JSON.stringify(t7));
}
await shot("comments-split.png");
await key("s");
await sleep(300);
{
  const t7 = await where("T7"), t1 = await where("T1");
  check("back in unified view, both kinds of thread are under their lines", t7 && !t7.split && t7.shown && t7.prev.includes(ADD2) && t1 && !t1.split && t1.shown, JSON.stringify({ t7, t1 }));
}

// The + on a line opens a box; typing there doesn't fire the page's keys; Ctrl+Enter sends it.
{
  const b = await plusOn("new", ADD2);
  check("hovering a line shows a +", !!b);
  const look = await js(`(() => {
    const p = document.querySelector(".sr-plus"), r = p.getBoundingClientRect();
    const bg = getComputedStyle(p).backgroundColor, page = getComputedStyle(document.querySelector(".file")).backgroundColor;
    const bar = getComputedStyle(p, "::after");
    return { top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === p, w: r.width, h: r.height, bg, page, bar: bar.backgroundColor, barH: bar.height };
  })()`);
  await shot("comments-plus.png");
  check("the + is drawn: on top, a filled square unlike the page, with a visible cross", look.top && look.w >= 18 && look.h >= 18 && look.bg !== look.page
    && !/rgba\(0, 0, 0, 0\)|transparent/.test(look.bg) && look.bar !== look.bg && parseFloat(look.barH) >= 8, JSON.stringify(look));
  if (b) await click(b.x, b.y);
  const open = await js(`(() => { const c = document.querySelector(".sr-compose"); return c && { head: c.querySelector(".sr-e-head").textContent, focused: document.activeElement === c.querySelector("textarea"), who: c.querySelector(".sr-e-who").textContent }; })()`);
  check("the + opens a comment box under the line, as the reader", open && open.head.startsWith(`Comment on line ${ADD2}`) && open.focused && open.who === "as me", JSON.stringify(open));
  const viewedBefore = await js(`document.querySelector('.ftree li.tfile[data-path="${FILE}"]').className`);
  await send("Input.insertText", { text: "Why " });
  await key("v");
  await key("s");
  await sleep(150);
  const typed = await js(`({ value: document.querySelector(".sr-compose textarea").value, viewed: document.querySelector('.ftree li.tfile[data-path="${FILE}"]').className, split: !!document.querySelector("table.sp:not([hidden])") })`);
  check("typing v and s in the box only types them", typed.value === "Why vs" && typed.viewed === viewedBefore && !typed.split, JSON.stringify(typed));
  await key("Enter", 2);
  await sleep(150);
  const sent = await lastMsg("ghComment");
  check("Ctrl+Enter sends the comment with its line and side, and no page objects", sent && sent.body === "Why vs" && JSON.stringify(sent.target) === JSON.stringify({ path: FILE, side: "new", line: ADD2 }), JSON.stringify(sent));
  check("while sending, the buttons wait", await js(`document.querySelector(".sr-compose .sr-primary").disabled`));
  await postMsg({ type: "ghDone", req: sent.req, ok: true });
  check("once GitHub has it, the box closes", (await js(`document.querySelectorAll(".sr-compose").length`)) === 0);
}

// Dragging from the + over more lines makes a range, lit while it's drawn and while its box is open.
{
  const a = await plusOn("new", adds[2]);
  const to = await at("new", adds[4], "code", false);
  await mouse("mousePressed", a.x, a.y);
  await mouse("mouseMoved", to.x - 20, to.y);
  await mouse("mouseMoved", to.x, to.y);
  await sleep(80);
  const lit = await js(`[...new Set([...document.querySelectorAll("td.sr-sel")].map(td => td.parentElement))].length`);
  await mouse("mouseReleased", to.x, to.y);
  await sleep(150);
  const box = await js(`(() => { const c = document.querySelector(".sr-compose"); return c && { head: c.querySelector(".sr-e-head").textContent, hint: c.querySelector(".sr-e-hint")?.textContent || "", focused: document.activeElement === c.querySelector("textarea") }; })()`);
  const want = adds[4] - adds[2] + 1;
  check("dragging the + lights the lines as it goes", lit === want, `${lit} rows lit, want ${want}`);
  check("releasing opens one box for the dragged range", box?.head.startsWith(`Comment on lines ${adds[2]} to ${adds[4]}`) && box.focused && (await js(`document.querySelectorAll(".sr-compose").length`)) === 1, JSON.stringify(box));
  check("the box says how to cover more lines", /Shift-click/.test(box?.hint || ""), box?.hint);
  await shot("comments-range.png");
  const still = await js(`[...new Set([...document.querySelectorAll("td.sr-sel")].map(td => td.parentElement))].length`);
  check("an open box keeps its lines lit", still === want, String(still));
  await js(`document.querySelector(".sr-compose .sr-cancel").click()`);
  check("closing the box clears the light", (await js(`document.querySelectorAll("td.sr-sel").length`)) === 0);
}

// Shift-click another + makes a range on one side of one hunk; GitHub's refusal stays in the box.
{
  const a = await plusOn("new", adds[0]);
  await click(a.x, a.y);
  const b = await plusOn("new", adds[1]);
  await click(b.x, b.y, 8);
  const head = await js(`document.querySelector(".sr-compose .sr-e-head").textContent`);
  check("shift-click on another line's + makes a range", head.startsWith(`Comment on lines ${adds[0]} to ${adds[1]}`), head);
  await js(`document.querySelector(".sr-compose textarea").focus()`);
  await send("Input.insertText", { text: "range" });
  await key("Enter", 2);
  const sent = await lastMsg("ghComment");
  check("a range is sent from its first line", sent?.target.startLine === adds[0] && sent.target.line === adds[1], JSON.stringify(sent?.target));
  await postMsg({ type: "ghDone", req: sent.req, ok: false, error: "Line could not be resolved" });
  const kept = await js(`(() => { const c = document.querySelector(".sr-compose"); return c && { err: c.querySelector(".sr-e-err").textContent, shown: !c.querySelector(".sr-e-err").hidden, value: c.querySelector("textarea").value }; })()`);
  check("GitHub's refusal shows in the box and the text stays", kept && kept.shown && kept.err === "Line could not be resolved" && kept.value === "range", JSON.stringify(kept));
  await js(`document.querySelector(".sr-compose .sr-cancel").click()`);
}
{
  const b = await plusOn("old", del);
  if (b) await click(b.x, b.y);
  const head = await js(`document.querySelector(".sr-compose .sr-e-head")?.textContent`);
  check("a removed line's + comments on the old side", head?.startsWith(`Comment on old line ${del}`), JSON.stringify({ b, head, n: await js(`document.querySelectorAll(".sr-compose").length`) }));
  await js(`document.querySelector(".sr-compose .sr-cancel")?.click()`);
}

// In split view the + takes the half under the pointer.
await key("s");
await sleep(300);
for (const [side, line, want] of [["old", del, `Comment on old line ${del}`], ["new", ADD2, `Comment on line ${ADD2}`]]) {
  const b = await plusOn(side, line);
  if (b) await click(b.x, b.y);
  const box = await js(`(() => { const c = document.querySelector(".sr-compose"); return c && { head: c.querySelector(".sr-e-head").textContent, split: !!c.closest("table.sp") }; })()`);
  check(`in split view the ${side === "old" ? "left" : "right"} half's + comments on its side`, box?.head.startsWith(want) && box.split, JSON.stringify(box));
  await js(`document.querySelector(".sr-compose .sr-cancel")?.click()`);
}
await key("s");
await sleep(300);

// A finding posts through the same box, prefilled, and shows when it's already in the draft.
{
  const md = await js(`document.querySelector("#f1 script.md").textContent.trim()`);
  const href = await js(`document.querySelector("#f1 a.gh").getAttribute("href")`);
  const line = +/R(\d+)$/.exec(href)[1];
  await js(`document.querySelector("#f1 .sr-post").click()`);
  await sleep(150);
  const box = await js(`(() => { const c = document.querySelector(".sr-compose"); return c && { value: c.querySelector("textarea").value, head: c.querySelector(".sr-e-head").textContent }; })()`);
  check("Post to review opens the box on the finding's line with its text", box && box.value === md && box.head.startsWith(`Comment on line ${line}`), JSON.stringify(box)?.slice(0, 160));
  await js(`document.querySelector(".sr-compose .sr-primary").click()`);
  await sleep(100);
  const sent = await lastMsg("ghComment");
  check("the finding is sent on its file and line", sent?.target.path === "shop/cart.go" && sent.target.line === line && sent.target.side === "new", JSON.stringify(sent?.target));
  await postMsg({ type: "ghDone", req: sent.req, ok: true });
  await postMsg({ type: "ghState", viewer: "me", draft: 2, threads: [...threads, { id: "T8", path: FILE, place: "line", side: "new", line, resolved: false, canReply: true, comments: [cm({ author: "me", pending: true, body: md })] }] });
  const btn = await js(`document.querySelector("#f1 .sr-post").textContent`);
  check("a finding already in the draft says so", btn === "In your draft", btn);
}

// Edit, reply and delete ask the extension.
{
  await js(`[...document.querySelectorAll('[data-comment="MINE"] button')].find(b => b.textContent === "Edit").click()`);
  const value = await js(`document.querySelector('[data-comment="MINE"] textarea').value`);
  await js(`(() => { const t = document.querySelector('[data-comment="MINE"] textarea'); t.value = "better"; document.querySelector('[data-comment="MINE"] .sr-primary').click(); })()`);
  await sleep(100);
  const edit = await lastMsg("ghEdit");
  check("Edit starts from the comment's own Markdown and sends the change", value === "draft text" && edit?.comment === "MINE" && edit.body === "better", JSON.stringify(edit));
  await postMsg({ type: "ghDone", req: edit.req, ok: true });
  check("a saved edit closes the box", (await js(`document.querySelectorAll('[data-comment="MINE"] .sr-editor').length`)) === 0);
  await js(`document.querySelector('.sr-thread[data-thread="T1"] .sr-reply').click()`);
  await js(`(() => { const t = document.querySelector('.sr-thread[data-thread="T1"] .sr-t-foot textarea'); t.value = "+1"; document.querySelector('.sr-thread[data-thread="T1"] .sr-t-foot .sr-primary').click(); })()`);
  await sleep(100);
  const rep = await lastMsg("ghReply");
  check("Reply sends to its thread", rep?.thread === "T1" && rep.body === "+1", JSON.stringify(rep));
  await js(`[...document.querySelectorAll('[data-comment="MINE"] button')].find(b => b.textContent === "Delete").click()`);
  await sleep(100);
  const del2 = await lastMsg("ghDelete");
  check("Delete asks the extension, which confirms", del2?.comment === "MINE" && del2.pending === true, JSON.stringify(del2));
}

// A refresh while a reply is half-written keeps the text.
{
  await js(`document.querySelector('.sr-thread[data-thread="T3"] .sr-reply').click()`);
  await js(`document.querySelector('.sr-thread[data-thread="T3"] .sr-t-foot textarea').value = "half"`);
  await postMsg({ type: "ghState", viewer: "me", draft: 2, threads });
  const v = await js(`document.querySelector('.sr-thread[data-thread="T3"] .sr-t-foot textarea')?.value`);
  check("a refresh keeps a half-written reply", v === "half", String(v));
  const gone = await js(`!document.querySelector('.sr-thread[data-thread="T8"]') && !document.querySelector('.sr-thread[data-thread="T7"]')`);
  check("threads GitHub no longer lists are removed", gone);
}
await shot("comments-boxes.png");

// Without GitHub, the page stops offering to post.
await postMsg({ type: "ghOff", reason: "gh: not logged in" });
{
  const p = await plusOn("new", ADD);
  check("when GitHub can't be reached, the + and Post buttons go", !p && (await js(`document.querySelectorAll(".sr-post").length`)) === 0);
}

// Comment HTML is parsed inertly before cleaning, and the page's script lock reports the handlers it never ran.
const other = errors.filter((e) => !/inline event handler/.test(e));
check("no script errors", other.length === 0, other.join(" | "));
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`${results.length - failed}/${results.length} passed`);
c.close();
process.exit(failed ? 1 : 0);
