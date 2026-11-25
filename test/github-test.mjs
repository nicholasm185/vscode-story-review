// Usage: node test/github-test.mjs. Drives the GitHub review calls against a stand-in gh that answers by mutation name.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, "..", "test-out");
fs.mkdirSync(out, { recursive: true });
const bundle = path.join(out, "github.cjs");
execFileSync(path.join(here, "..", "node_modules", ".bin", "esbuild"),
  [path.join(here, "..", "src", "github.ts"), "--bundle", "--platform=node", "--format=cjs", `--outfile=${bundle}`, "--log-level=warning"]);
const g = createRequire(import.meta.url)(bundle);

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`);

const HEAD = "a".repeat(40), OLD = "b".repeat(40);

// Each call is kept as { op, query, raw, vars }, where raw says which flag carried each value.
function standIn(answers) {
  const calls = [];
  const gh = async (...args) => {
    const vars = {}, raw = {};
    let query = "";
    for (let i = 0; i < args.length; i++) {
      if (args[i] !== "-f" && args[i] !== "-F") continue;
      const [k, ...v] = args[i + 1].split("=");
      if (k === "query") query = v.join("=");
      else { vars[k] = v.join("="); raw[k] = args[i]; }
    }
    const op = (/(?:mutation|query)[^{]*\{\s*(\w+)/.exec(query) || [])[1];
    calls.push({ op, query, raw, vars });
    const a = answers[op];
    if (!a) throw new Error(`unexpected call ${op}`);
    return JSON.stringify(typeof a === "function" ? a(vars, calls) : a);
  };
  return { gh, calls };
}

const comment = (over) => ({ id: "C1", body: "b", bodyHTML: "<p>b</p>", createdAt: "2026-11-25T00:00:00Z", url: "https://x/c", state: "SUBMITTED",
  viewerCanUpdate: false, viewerCanDelete: false, author: { login: "amy" }, originalCommit: { oid: HEAD }, ...over });
const thread = (over, comments = [comment()]) => ({ id: "T", path: "shop/cart.go", line: 14, startLine: null, diffSide: "RIGHT", startDiffSide: null,
  originalLine: 14, originalStartLine: null, isOutdated: false, isResolved: false, subjectType: "LINE", viewerCanReply: true,
  comments: { nodes: comments }, ...over });

// placeThread
{
  const p = g.placeThread(thread({ line: 20, originalLine: 14 }), HEAD, OLD);
  check("a thread started on the page's head sits on its original line, though the PR moved", p.place === "line" && p.line === 14 && p.side === "new", JSON.stringify(p));
  const q = g.placeThread(thread({ line: 9, diffSide: "LEFT" }, [comment({ originalCommit: { oid: OLD } })]), HEAD, HEAD);
  check("a thread from an earlier commit sits on GitHub's line when the PR's head is the page's", q.place === "line" && q.line === 9 && q.side === "old", JSON.stringify(q));
  const r = g.placeThread(thread({ isOutdated: true, line: null }, [comment({ originalCommit: { oid: OLD } })]), HEAD, HEAD);
  check("an outdated thread from another commit goes above the file", r.place === "file" && r.away === "outdated", JSON.stringify(r));
  const s = g.placeThread(thread({}, [comment({ originalCommit: { oid: OLD } })]), HEAD, OLD);
  check("a thread from another commit while the PR moved goes above the file", s.place === "file" && s.away === "elsewhere", JSON.stringify(s));
  const f = g.placeThread(thread({ subjectType: "FILE", line: null }), HEAD, HEAD);
  check("a file thread goes above the file", f.place === "file" && !f.away);
  const range = g.placeThread(thread({ originalLine: 16, originalStartLine: 14 }), HEAD, HEAD);
  check("a range keeps its first line", range.line === 16 && range.startLine === 14);
}

// loadReview
{
  const page = (after) => ({
    data: {
      viewer: { login: "me" },
      repository: { pullRequest: { id: "PR1", headRefOid: HEAD,
        reviews: { nodes: [{ id: "R-other", viewerDidAuthor: false, commit: { oid: HEAD }, comments: { totalCount: 9 } }, { id: "R-mine", viewerDidAuthor: true, commit: { oid: HEAD }, comments: { totalCount: 2 } }] },
        reviewThreads: after
          ? { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [thread({ id: "T2" }, [comment({ id: "C2", state: "PENDING", viewerCanUpdate: true, viewerCanDelete: true, author: { login: "me" } })])] }
          : { pageInfo: { hasNextPage: true, endCursor: "CUR" }, nodes: [thread({ id: "T1" })] } } },
    },
  });
  const { gh, calls } = standIn({ viewer: (v) => page(v.after) });
  const s = await g.loadReview(gh, "example/shop", 42, HEAD);
  check("threads are read across pages", s.threads.map((t) => t.id).join() === "T1,T2" && calls[1].vars.after === "CUR", s.threads.map((t) => t.id).join());
  check("the PR number goes as a number", calls[0].raw.n === "-F" && calls[0].vars.n === "42");
  check("only the reader's own pending review is their draft", s.draft?.id === "R-mine" && s.draft.count === 2 && s.draft.commit === HEAD, JSON.stringify(s.draft));
  const c2 = s.threads[1].comments[0];
  check("a pending comment is a draft the reader can edit and delete", c2.pending && c2.canEdit && c2.canDelete && c2.author === "me");
  check("the viewer and the PR's head are kept", s.viewer === "me" && s.prHead === HEAD && s.prId === "PR1");
}

const state = (draft) => ({ prId: "PR1", prHead: HEAD, viewer: "me", draft, threads: [] });

// ensureDraft
{
  const { gh, calls } = standIn({ addPullRequestReview: { data: { addPullRequestReview: { pullRequestReview: { id: "R-new" } } } } });
  const s = state(undefined);
  const d1 = await g.ensureDraft(gh, s, HEAD);
  const d2 = await g.ensureDraft(gh, s, HEAD);
  check("a draft review starts on the page's head", calls.length === 1 && calls[0].vars.commit === HEAD && calls[0].vars.pr === "PR1" && !("event" in calls[0].vars));
  check("the new draft is reused", d1.id === "R-new" && d2.id === "R-new" && s.draft?.id === "R-new");
  const kept = standIn({});
  const had = await g.ensureDraft(kept.gh, state({ id: "R-old", commit: OLD, count: 1 }), HEAD);
  check("an existing draft is added to, not replaced", had.id === "R-old" && kept.calls.length === 0);
}

// addThread
{
  const ok = { data: { addPullRequestReviewThread: { thread: { id: "T-new" } } } };
  const { gh, calls } = standIn({ addPullRequestReviewThread: ok });
  await g.addThread(gh, "R1", { path: "shop/cart.go", side: "new", line: 14 }, "@here 12");
  const a = calls[0];
  check("a line comment goes on the right side as a LINE thread", a.vars.side === "RIGHT" && a.vars.subject === "LINE" && a.vars.line === "14" && a.raw.line === "-F" && a.vars.review === "R1", JSON.stringify(a.vars));
  check("the body goes as plain text, so @ and digits stay as typed", a.raw.body === "-f" && a.vars.body === "@here 12");
  check("a single line sends no range", !("startLine" in a.vars) && !("startSide" in a.vars));
  await g.addThread(gh, "R1", { path: "shop/cart.go", side: "old", line: 9, startLine: 7 }, "x");
  const b = calls[1];
  check("an old-side range goes on the left side from its first line", b.vars.side === "LEFT" && b.vars.startSide === "LEFT" && b.vars.startLine === "7" && b.vars.line === "9", JSON.stringify(b.vars));
  await g.addThread(gh, "R1", { path: "shop/cart.go", file: true, line: 30 }, "why?");
  const c = calls[2];
  check("a line outside the diff becomes a file comment that names it", c.vars.subject === "FILE" && !("line" in c.vars) && c.vars.body === "Line 30: why?", JSON.stringify(c.vars));
  await g.addThread(gh, "R1", { path: "shop/cart.go", file: true, line: 32, startLine: 30 }, "why?");
  check("a range outside the diff is named too", calls[3].vars.body === "Lines 30 to 32: why?", calls[3].vars.body);
  const bad = standIn({ addPullRequestReviewThread: { errors: [{ message: "Line could not be resolved" }], data: { addPullRequestReviewThread: null } } });
  let err = "";
  await g.addThread(bad.gh, "R1", { path: "x", side: "new", line: 1 }, "x").catch((e) => { err = e.message; });
  check("GitHub's own error message comes back", err === "Line could not be resolved", err);
}

// reply, edit, delete
{
  const { gh, calls } = standIn({
    addPullRequestReviewThreadReply: { data: {} }, updatePullRequestReviewComment: { data: {} }, deletePullRequestReviewComment: { data: {} },
  });
  await g.reply(gh, "R1", "T1", "+1");
  await g.editComment(gh, "C1", "new");
  await g.deleteComment(gh, "C1");
  check("a reply goes into the draft on its thread", calls[0].vars.review === "R1" && calls[0].vars.thread === "T1" && calls[0].vars.body === "+1");
  check("edit and delete name the comment", calls[1].vars.id === "C1" && calls[1].vars.body === "new" && calls[2].vars.id === "C1" && calls[2].op === "deletePullRequestReviewComment");
}

// submit and discard
{
  const { gh, calls } = standIn({ submitPullRequestReview: { data: {} }, addPullRequestReview: { data: {} }, deletePullRequestReview: { data: {} } });
  const s1 = state({ id: "R1", commit: HEAD, count: 2 });
  await g.submit(gh, s1, HEAD, "APPROVE", "");
  check("a draft is submitted with its verdict and no empty summary", calls[0].op === "submitPullRequestReview" && calls[0].vars.review === "R1" && calls[0].vars.event === "APPROVE" && !("body" in calls[0].vars) && !s1.draft);
  const s2 = state(undefined);
  await g.submit(gh, s2, HEAD, "COMMENT", "Looks fine");
  check("with no draft the review is posted in one call on the page's head", calls[1].op === "addPullRequestReview" && calls[1].vars.event === "COMMENT" && calls[1].vars.commit === HEAD && calls[1].vars.body === "Looks fine");
  const s3 = state({ id: "R3", commit: HEAD, count: 1 });
  await g.discard(gh, s3);
  await g.discard(gh, s3);
  check("discard deletes the draft once", calls.filter((c) => c.op === "deletePullRequestReview").length === 1 && calls[2].vars.review === "R3" && !s3.draft);
}

console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
