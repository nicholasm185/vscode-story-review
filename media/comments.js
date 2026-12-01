(function () {
  const api = window.__srApi;
  if (!api) return;
  const { post, sanitize, sideOf } = api;

  let state = null;
  let reqSeq = 0;
  const waiting = new Map();
  const slots = new Map();
  const composers = new Set();
  let plus, plusAt = null, plusTimer, drag = null;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const button = (cls, text, title) => {
    const b = el("button", "sr-btn " + cls, text);
    b.type = "button";
    if (title) b.title = title;
    return b;
  };
  const relayout = () => window.dispatchEvent(new Event("resize"));

  function ask(m) {
    const req = ++reqSeq;
    post(Object.assign({ req }, m));
    return new Promise((resolve) => waiting.set(req, resolve));
  }

  const blocksOf = (path) => [...document.querySelectorAll(".file[data-file]")]
    .filter((b) => b.getAttribute("data-file") === path)
    .sort((a, b) => a.classList.contains("context") - b.classList.contains("context"));

  const num = (td) => (td ? parseInt(td.textContent, 10) || 0 : 0);

  // The unified row showing a line, which stays the anchor even while split view is on.
  function findRow(scope, side, line) {
    for (const table of scope.querySelectorAll("table.diff:not(.sp)")) {
      for (const tr of table.rows) {
        if (tr.classList.contains("pin") || !tr.cells[1]) continue;
        if (side === "new" && !tr.classList.contains("del") && num(tr.cells[1]) === line) return tr;
        if (side === "old" && !tr.classList.contains("add") && num(tr.cells[0]) === line) return tr;
      }
    }
    return null;
  }

  // Rows after a line that belong to it (finding cards, comments) stay with it.
  function after(tr) {
    let n = tr.nextElementSibling;
    while (n && n.classList.contains("pin")) n = n.nextElementSibling;
    return n;
  }

  function slotRow(cols) {
    const tr = el("tr", "pin sr-gh");
    tr.insertCell().colSpan = cols;
    return tr;
  }

  function lineSlot(anchor, card) {
    const u = slotRow(4);
    anchor.parentNode.insertBefore(u, after(anchor));
    u.cells[0].appendChild(card);
    const slot = { u, s: null, anchor, card };
    rehome(slot);
    return slot;
  }

  // Split view is built once from the unified rows; a slot made after that needs its own split row.
  function rehome(slot) {
    if (!slot.u) return;
    const unified = slot.u.closest("table");
    const twin = slot.anchor._twin;
    if (!unified || !unified.hidden || !twin) {
      if (slot.card.parentNode !== slot.u.cells[0]) slot.u.cells[0].appendChild(slot.card);
      return;
    }
    if (!slot.s) slot.s = slot.u._twin || null;
    if (!slot.s) {
      slot.s = slotRow(6);
      twin.parentNode.insertBefore(slot.s, after(twin));
      slot.s._twin = slot.u;
      slot.u._twin = slot.s;
    }
    if (slot.card.parentNode !== slot.s.cells[0]) slot.s.cells[0].appendChild(slot.card);
  }

  function fileBox(path) {
    const block = blocksOf(path)[0];
    let box;
    if (block) {
      box = block.querySelector(":scope > .sr-gh-file");
      if (!box) {
        box = el("div", "sr-gh-file");
        const head = block.querySelector(":scope > .file-h");
        block.insertBefore(box, head ? head.nextSibling : block.firstChild);
      }
      return box;
    }
    let other = document.querySelector(".sr-gh-other");
    if (!other) {
      other = el("section", "sr-gh-other");
      other.appendChild(el("h2", "", "Comments on files this page doesn't show"));
      const main = document.querySelector("main") || document.body;
      main.insertBefore(other, main.querySelector(".closing"));
    }
    box = [...other.querySelectorAll(".sr-gh-file")].find((b) => b.dataset.path === path);
    if (!box) {
      box = el("div", "sr-gh-file");
      box.dataset.path = path;
      box.appendChild(el("div", "sr-gh-path", path));
      other.appendChild(box);
    }
    return box;
  }

  function fileSlot(path, card) {
    fileBox(path).appendChild(card);
    return { u: null, s: null, anchor: null, card };
  }

  function dropSlot(slot) {
    if (slot.u) { slot.u.remove(); if (slot.s) slot.s.remove(); }
    else {
      const box = slot.card.parentNode;
      slot.card.remove();
      if (box && !box.querySelector(".sr-card")) {
        const other = box.closest(".sr-gh-other");
        box.remove();
        if (other && !other.querySelector(".sr-gh-file")) other.remove();
      }
    }
  }

  function ago(iso) {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (!(s >= 0)) return "";
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 30) return Math.floor(s / 86400) + "d ago";
    return new Date(iso).toLocaleDateString();
  }

  const lineName = (t) => !t.line ? "" : t.startLine && t.startLine !== t.line ? `lines ${t.startLine} to ${t.line}` : `line ${t.line}`;
  const sideName = (t) => (t.side === "old" ? "old " : "");

  function targetLabel(t) {
    if (t.file) return t.line ? `File comment on ${t.path.split("/").pop()}, naming ${lineName(t)} (outside the diff)` : `File comment on ${t.path.split("/").pop()}`;
    const n = lineName(t);
    return "Comment on " + sideName(t) + n;
  }

  // A text box with buttons; send resolves to true once GitHub has the text.
  function editor({ head, value, sendText, send, cancel, hint }) {
    const box = el("div", "sr-editor");
    if (head) box.appendChild(el("div", "sr-e-head", head));
    const ta = el("textarea");
    ta.rows = Math.min(12, Math.max(4, (value || "").split("\n").length + 1));
    ta.placeholder = "Markdown works. Ctrl+Enter sends it.";
    ta.value = value || "";
    const err = el("div", "sr-e-err");
    err.hidden = true;
    const foot = el("div", "sr-e-foot");
    const who = el("span", "sr-e-who", state ? `as ${state.viewer}` : "");
    if (hint) foot.appendChild(el("span", "sr-e-hint", hint));
    const no = button("sr-cancel", "Cancel");
    const yes = button("sr-primary", sendText);
    foot.prepend(who);
    foot.append(el("span", "spacer"), no, yes);
    box.append(ta, err, foot);
    let busy = false;
    async function go() {
      const body = ta.value.trim();
      if (!body || busy) return;
      busy = true;
      yes.disabled = no.disabled = true;
      err.hidden = true;
      const r = await send(body);
      busy = false;
      yes.disabled = no.disabled = false;
      if (r && r.ok) return;
      if (r && r.error) { err.textContent = r.error; err.hidden = false; }
      ta.focus();
    }
    yes.addEventListener("click", go);
    no.addEventListener("click", () => cancel());
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); }
      else if (e.key === "Escape" && !ta.value.trim()) { e.preventDefault(); cancel(); }
      e.stopPropagation();
    });
    return { box, ta };
  }

  function openComposer(target, value) {
    for (const c of composers) {
      if (same(c.target, target)) { c.ta.focus(); return c; }
    }
    const card = el("div", "sr-card sr-compose");
    const c = { target, card, slot: null, ta: null, head: null };
    const ed = editor({
      head: targetLabel(target) + (state && state.draft ? ` · ${state.draft} draft comment${state.draft === 1 ? "" : "s"} so far` : ""),
      value, sendText: "Add to draft review",
      send: async (body) => {
        const t = Object.assign({}, c.target);
        delete t.block;
        delete t.anchor;
        const r = await ask({ type: "ghComment", target: t, body });
        if (r.ok) closeComposer(c);
        return r;
      },
      cancel: () => closeComposer(c),
      hint: target.file ? "" : "Shift-click another line's + to cover more lines.",
    });
    c.ta = ed.ta;
    c.head = ed.box.querySelector(".sr-e-head");
    card.appendChild(ed.box);
    c.slot = placeComposer(target, card);
    composers.add(c);
    relayout();
    paintSel();
    ed.ta.focus();
    return c;
  }

  function placeComposer(target, card) {
    const anchor = target.anchor || (target.block && findRow(target.block, target.side || "new", target.line));
    return anchor ? lineSlot(anchor, card) : fileSlot(target.path, card);
  }

  function closeComposer(c) {
    composers.delete(c);
    dropSlot(c.slot);
    relayout();
    paintSel();
  }

  const same = (a, b) => a.path === b.path && !!a.file === !!b.file && (a.side || "new") === (b.side || "new")
    && (a.line || 0) === (b.line || 0) && (a.startLine || 0) === (b.startLine || 0);

  // GitHub takes a range only on one side of one hunk, which is one table on the page.
  function oneHunk(block, side, lo, hi) {
    const first = findRow(block, side, lo);
    if (!first) return false;
    const table = first.closest("table");
    for (let n = lo + 1; n <= hi; n++) {
      const r = findRow(block, side, n);
      if (!r || r.closest("table") !== table) return false;
    }
    return true;
  }

  function extend(c, t) {
    const lo = Math.min(c.target.startLine || c.target.line, t.line), hi = Math.max(c.target.line, t.line);
    if (!oneHunk(t.block, t.side, lo, hi)) return false;
    c.target = Object.assign({}, c.target, { startLine: lo === hi ? undefined : lo, line: hi });
    const value = c.ta.value;
    dropSlot(c.slot);
    c.slot = lineSlot(findRow(t.block, t.side, hi), c.card);
    c.head.textContent = targetLabel(c.target);
    c.ta.value = value;
    c.ta.focus();
    relayout();
    paintSel();
    return true;
  }

  // The cells showing a line in whichever view is on: the whole unified row, or one half of a split row.
  function lineCells(block, side, n) {
    const u = findRow(block, side, n);
    if (!u) return [];
    const table = u.closest("table");
    if (!table.hidden || !u._twin) return [...u.cells];
    const ln = [...u._twin.cells].find((c) => c.classList.contains("ln") && c.classList.contains("nl") === (side === "new"));
    return ln ? [ln, ln.nextElementSibling, ln.nextElementSibling && ln.nextElementSibling.nextElementSibling].filter(Boolean) : [];
  }

  // Lights the lines each open comment box covers, and the range being dragged.
  function paintSel() {
    document.querySelectorAll("td.sr-sel").forEach((td) => td.classList.remove("sr-sel", "sr-sel-first"));
    const spans = [...composers].map((c) => c.target).filter((t) => t.block && t.line);
    if (drag && drag.moved) spans.push({ block: drag.from.block, side: drag.from.side, startLine: drag.from.line, line: drag.to });
    for (const t of spans) {
      const a = t.startLine || t.line, b = t.line;
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) {
        const cells = lineCells(t.block, t.side || "new", n);
        cells.forEach((td) => td.classList.add("sr-sel"));
        if (cells[0]) cells[0].classList.add("sr-sel-first");
      }
    }
  }

  function commentNode(cm) {
    const n = el("div", "sr-cmt" + (cm.pending ? " sr-pending" : ""));
    n.dataset.comment = cm.id;
    const h = el("div", "sr-cmt-h");
    h.append(el("b", "", cm.author), el("span", "sr-when", ago(cm.when)));
    if (cm.pending) h.appendChild(el("span", "sr-badge", "Draft"));
    h.appendChild(el("span", "spacer"));
    if (cm.canEdit) {
      const b = button("sr-link", "Edit");
      b.addEventListener("click", () => editComment(n, cm));
      h.appendChild(b);
    }
    if (cm.canDelete) {
      const b = button("sr-link", "Delete");
      b.addEventListener("click", async () => { b.disabled = true; await ask({ type: "ghDelete", comment: cm.id, pending: cm.pending }); b.disabled = false; });
      h.appendChild(b);
    }
    if (cm.url && !cm.pending) {
      const a = el("a", "sr-link", "GitHub");
      a.href = cm.url;
      h.appendChild(a);
    }
    const body = el("div", "sr-cmt-b");
    body.innerHTML = sanitize(cm.html || "");
    n.append(h, body);
    return n;
  }

  function editComment(n, cm) {
    const body = n.querySelector(".sr-cmt-b");
    if (n.querySelector(".sr-editor")) return;
    body.hidden = true;
    const ed = editor({
      value: cm.body, sendText: "Save",
      send: async (text) => {
        const r = await ask({ type: "ghEdit", comment: cm.id, body: text });
        if (r.ok) {
          ed.box.remove();
          body.hidden = false;
          const card = n.closest(".sr-thread");
          if (card) fillThread(card, card._t);
        }
        return r;
      },
      cancel: () => { ed.box.remove(); body.hidden = false; },
    });
    n.appendChild(ed.box);
    ed.ta.focus();
  }

  function threadHead(t) {
    const bits = [];
    if (t.place === "file" && t.line) bits.push(`${t.side === "old" ? "Old line" : "Line"} ${t.line}`);
    if (t.away === "outdated") bits.push("Outdated: on code that has changed since");
    if (t.away === "elsewhere") bits.push("On a commit this page doesn't show");
    if (t.resolved) bits.push("Resolved");
    return bits.join(" · ");
  }

  function fillThread(card, t) {
    if (card.querySelector(".sr-t-list .sr-editor")) return;
    card.classList.toggle("sr-resolved", t.resolved);
    const head = card.querySelector(".sr-t-head");
    head.textContent = threadHead(t);
    head.hidden = !head.textContent;
    const list = card.querySelector(".sr-t-list");
    list.replaceChildren(...t.comments.map(commentNode));
    const foot = card.querySelector(".sr-t-foot");
    foot.hidden = !t.canReply;
    if (t.resolved) {
      const open = card.classList.contains("sr-open");
      list.hidden = !open;
      foot.hidden = foot.hidden || !open;
      card.querySelector(".sr-t-toggle").textContent = open ? "Hide" : `Show ${t.comments.length} comment${t.comments.length === 1 ? "" : "s"}`;
    } else {
      list.hidden = false;
    }
  }

  function threadCard(t) {
    const card = el("div", "sr-card sr-thread");
    card.dataset.thread = t.id;
    const top = el("div", "sr-t-top");
    const toggle = button("sr-link sr-t-toggle", "");
    toggle.addEventListener("click", () => { card.classList.toggle("sr-open"); fillThread(card, card._t); });
    top.append(el("div", "sr-t-head"), el("span", "spacer"), toggle);
    const foot = el("div", "sr-t-foot");
    const rb = button("sr-reply", "Reply");
    rb.addEventListener("click", () => {
      if (foot.querySelector(".sr-editor")) return foot.querySelector("textarea").focus();
      rb.hidden = true;
      const ed = editor({
        value: "", sendText: "Add reply to draft",
        send: async (body) => {
          const r = await ask({ type: "ghReply", thread: card._t.id, body });
          if (r.ok) { ed.box.remove(); rb.hidden = false; }
          return r;
        },
        cancel: () => { ed.box.remove(); rb.hidden = false; },
      });
      foot.appendChild(ed.box);
      ed.ta.focus();
    });
    foot.appendChild(rb);
    card.append(top, el("div", "sr-t-list"), foot);
    return card;
  }

  function placeThread(t, card) {
    if (t.place === "line") {
      for (const block of blocksOf(t.path)) {
        const row = findRow(block, t.side, t.line);
        if (row) return lineSlot(row, card);
      }
    }
    return fileSlot(t.path, card);
  }

  const norm = (s) => (s || "").replace(/^Lines? \d+(?: to \d+)?: /, "").replace(/\s+/g, " ").trim();

  function syncFindings() {
    const bodies = new Map();
    for (const t of state ? state.threads : []) {
      for (const cm of t.comments) bodies.set(norm(cm.body), { t, cm });
    }
    document.querySelectorAll(".finding").forEach((card) => {
      const md = card.querySelector("script.md");
      const headRow = card.querySelector(".f-head");
      if (!md || !headRow) return;
      let b = headRow.querySelector(".sr-post");
      if (!state) { if (b) b.remove(); return; }
      if (!b) {
        b = button("sr-post", "");
        const copy = headRow.querySelector(".copy");
        headRow.insertBefore(b, copy ? copy.nextSibling : null);
        b.addEventListener("click", () => {
          const hit = b._hit;
          if (hit) {
            const shown = document.querySelector(`.sr-thread[data-thread="${CSS.escape(hit.t.id)}"]`);
            if (shown) shown.scrollIntoView({ block: "center" });
            return;
          }
          const t = findingTarget(card);
          if (t) openComposer(t, md.textContent.trim());
        });
      }
      const hit = bodies.get(norm(md.textContent));
      b._hit = hit;
      b.textContent = hit ? (hit.cm.pending ? "In your draft" : "On GitHub") : "Post to review";
      b.title = hit ? "Show the comment" : "Add this finding to your draft review, to edit before sending";
      b.classList.toggle("done", !!hit);
    });
  }

  function findingTarget(card) {
    const block = card.closest(".file[data-file]");
    if (!block) return null;
    const path = block.getAttribute("data-file");
    const href = (card.querySelector("a.gh") || {}).href || "";
    const pin = card.closest("tr");
    const anchor = pin && pin.previousElementSibling && (() => {
      let r = pin.previousElementSibling;
      while (r && r.classList.contains("pin")) r = r.previousElementSibling;
      return r;
    })();
    const diff = /#diff-[0-9a-f]+([RL])(\d+)$/.exec(href);
    if (diff && !block.classList.contains("context")) {
      const side = diff[1] === "L" ? "old" : "new", line = +diff[2];
      return { path, side, line, block, anchor: findRow(block, side, line) || anchor };
    }
    const blob = /#L(\d+)/.exec(href);
    return { path, file: true, line: blob ? +blob[1] : undefined, block, anchor };
  }

  function render(m) {
    state = m;
    const seen = new Set();
    for (const t of m.threads) {
      seen.add(t.id);
      let s = slots.get(t.id);
      if (!s) {
        const card = threadCard(t);
        s = placeThread(t, card);
        slots.set(t.id, s);
      }
      s.card._t = t;
      fillThread(s.card, t);
    }
    for (const [id, s] of slots) {
      if (!seen.has(id)) { dropSlot(s); slots.delete(id); }
    }
    for (const c of composers) {
      const who = c.card.querySelector(".sr-e-who");
      if (who) who.textContent = `as ${m.viewer}`;
    }
    syncFindings();
    relayout();
  }

  function off(reason) {
    state = null;
    hidePlus();
    syncFindings();
    for (const c of composers) {
      const err = c.card.querySelector(".sr-e-err");
      err.textContent = `GitHub can't be reached, so this can't be sent yet: ${reason}`;
      err.hidden = false;
    }
  }

  // A split row's half is line number, sign, code; a row with one side has a single "nil" cell for the other.
  function codeCell(td) {
    const tr = td.parentElement;
    if (!tr.closest("table.sp")) return tr.querySelector("td.code");
    if (td.classList.contains("nil")) return null;
    let n = td;
    while (n && !n.classList.contains("code")) n = n.nextElementSibling;
    return n;
  }

  function hidePlus() {
    clearTimeout(plusTimer);
    if (plus) plus.hidden = true;
    plusAt = null;
  }

  function lineAt(target) {
    const td = target.closest && target.closest("table.diff td");
    const tr = td && td.parentElement;
    const code = tr && !tr.classList.contains("pin") && codeCell(td);
    const pos = code && code.classList.contains("code") && sideOf(code);
    return pos ? { code, tr, pos } : null;
  }

  function onDrag(e) {
    const hit = lineAt(document.elementFromPoint(e.clientX, e.clientY) || e.target);
    const f = drag.from;
    if (!hit || hit.pos.side !== f.side || hit.tr.closest(".file[data-file]") !== f.block) return;
    const lo = Math.min(f.line, hit.pos.line), hi = Math.max(f.line, hit.pos.line);
    if (!oneHunk(f.block, f.side, lo, hi)) return;
    if (drag.to === hit.pos.line) return;
    drag.to = hit.pos.line;
    drag.moved = drag.to !== f.line;
    paintSel();
  }

  function onMove(e) {
    if (drag) { onDrag(e); return; }
    if (!state || e.target === plus) return;
    const hit = lineAt(e.target);
    const { code, tr, pos } = hit || {};
    if (!pos) {
      clearTimeout(plusTimer);
      plusTimer = setTimeout(hidePlus, 200);
      return;
    }
    clearTimeout(plusTimer);
    const sg = code.previousElementSibling || code;
    const r = sg.getBoundingClientRect(), row = code.getBoundingClientRect();
    plus.style.left = Math.max(0, r.left + r.width / 2 - 9) + "px";
    plus.style.top = row.top + (row.height - 18) / 2 + "px";
    plus.hidden = false;
    const block = tr.closest(".file[data-file]");
    plusAt = { path: block.getAttribute("data-file"), side: pos.side, line: pos.line, block, file: block.classList.contains("context") || undefined };
    plus.title = plusAt.file
      ? "Comment on this file, naming this line. GitHub only takes line comments inside the diff."
      : "Comment on this line. Drag over more lines, or shift-click another line's +, to comment on a range.";
  }

  function openAt(t, shift) {
    if (shift && !t.file) {
      const last = [...composers].reverse().find((c) => !c.target.file && c.target.block === t.block && (c.target.side || "new") === t.side);
      if (last && extend(last, t)) return;
    }
    openComposer(t.file ? { path: t.path, file: true, line: t.line, block: t.block, anchor: findRow(t.block, "new", t.line) } : t, "");
  }

  function onPlusDown(e) {
    if (e.button !== 0 || !plusAt) return;
    e.preventDefault();
    e.stopPropagation();
    drag = { from: plusAt, to: plusAt.line, moved: false, shift: e.shiftKey };
  }

  function onUp() {
    if (!drag) return;
    const d = drag;
    drag = null;
    const t = d.from;
    if (!d.moved || t.file) { openAt(t, d.shift); paintSel(); return; }
    const lo = Math.min(t.line, d.to), hi = Math.max(t.line, d.to);
    openComposer(Object.assign({}, t, { startLine: lo, line: hi }), "");
  }

  window.addEventListener("message", (ev) => {
    const m = ev.data || {};
    if (m.type === "ghState") render(m);
    else if (m.type === "ghOff") off(m.reason || "");
    else if (m.type === "ghDone") {
      const w = waiting.get(m.req);
      waiting.delete(m.req);
      if (w) w(m);
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    plus = el("button", "sr-plus");
    plus.type = "button";
    plus.hidden = true;
    plus.setAttribute("aria-label", "Comment on this line");
    plus.addEventListener("mousedown", onPlusDown);
    // A mouse press opens the box on release; a click with no press behind it comes from the keyboard.
    plus.addEventListener("click", (e) => { if (e.detail === 0 && plusAt) openAt(plusAt, e.shiftKey); });
    plus.addEventListener("mouseleave", () => { if (!drag) plusTimer = setTimeout(hidePlus, 200); });
    window.addEventListener("mouseup", onUp);
    document.body.appendChild(plus);
    document.addEventListener("mousemove", onMove);
    document.addEventListener("scroll", hidePlus, true);
    // The page flips hidden on both tables of a file when the view switches.
    new MutationObserver((recs) => {
      if (!recs.some((r) => r.target.tagName === "TABLE")) return;
      for (const s of slots.values()) rehome(s);
      for (const c of composers) rehome(c.slot);
      paintSel();
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  });
})();
