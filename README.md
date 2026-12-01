# Story Review for VS Code

Read a story review page inside VS Code, next to the pull request's real code. The page keeps its
chapters, walkthroughs and Viewed boxes, and the code on it gets your editor's language features:
hover a name for its type and docs, ⌘-click to go to its definition, ⇧⌘-click to find references.

The pages come from the `story-review` skill for Claude Code. This extension doesn't write reviews;
it opens the ones the skill builds. The skill ships in this repository: see
[Get the skill](#get-the-skill).

## What you get

- **The review in an editor tab.** The page you'd publish, rendered in a panel.
- **Language features on the diff.** Hover, go to definition (⌘ or Ctrl-click) and find references
  (⇧⌘ or ⇧Ctrl-click) work on added and unchanged lines. Removed lines have no file to ask about.
- **Code coloured like your editor.** Diff lines take the colours of your VS Code theme, from the
  same TextMate grammars the editor uses, plus the language server's semantic colours on added and
  unchanged lines (functions, types, parameters, constants), as in an editor tab. To pick another
  theme, set `storyReview.colorTheme`.
- **Code beside the review.** Clicking a line number or a file name opens that file in an editor
  next to the panel. ⌥-click on a line number copies `path:line` instead.
- **Contents in the side bar.** The Story Review view lists the chapters (with read marks), the
  findings, and the files (with Viewed marks). Clicking an item moves the page there. The page's own
  contents column stays hidden in VS Code.
- **Keyboard shortcuts.** The keyboard button in the Chapters view lists the page's keys and mouse
  actions, and turns the page's single-key shortcuts on or off.
- **Notes in the other side bar.** The Notes view shows the prose and walkthrough notes for the code
  in view. Hovering a note lights its lines on the page.
- **Viewed marks synced with GitHub.** Ticking a file marks it viewed on the pull request's Files
  tab, and marks you make on GitHub show up on the page.
- **The real branch.** Opening a review checks out the pull request with `gh pr checkout`.
- **Review comments on the page.** The pull request's comment threads show under their lines. A `+`
  beside a line starts a comment in your draft review on GitHub, and each finding can go there too.
  You submit the review from VS Code when you're done.

## Requirements

On the machine where your code lives (for Remote-SSH or WSL, that's the remote machine):

| What | Why |
| --- | --- |
| VS Code 1.90 or later | The extension API it uses. |
| `git` | Finds your checkout and reads its state. |
| GitHub CLI (`gh`), signed in with `gh auth login` and the `repo` scope | Checks out the pull request, syncs Viewed marks, and reads and writes review comments. |
| A checkout of the repository the review is for | The language features read its files. Any remote may point at the repository, so a fork with an `upstream` remote works. |
| The language extension for the code, such as Go with `gopls` | Hover and definitions come from it. |
| Reviews built by the `story-review` skill, version 1.1 or later | The extension reads the page's markup. This repository's `plugin/` holds the version it's tested with. |
| Node.js 20 or later, to build | Only for building the package. Tested with Node 24 on Linux; building on Windows itself is untried. |

The extension also uses two extensions that ship with VS Code: Markdown Language Features (renders
hover text) and Reference Search View (lists references). Leave them enabled.

## Get the skill

This repository is also a Claude Code plugin marketplace that carries the `story-review` skill. In
Claude Code, on the machine where Claude runs:

```
/plugin marketplace add nicholasm185/vscode-story-review
/plugin install story-review@story-review
```

To update it later, run `claude plugin marketplace update story-review`, then
`claude plugin update story-review@story-review`, and restart Claude Code. To use the skill without the
plugin system, copy `plugin/skills/story-review` into `~/.claude/skills/` instead; install it one
way, not both. [plugin/README.md](plugin/README.md) lists the skill's own requirements (`git`, `gh`
and Python 3.9 or later) and how to set your review style.

So that the skill doesn't publish each page as an Artifact, tell it you read reviews here. Start
your own style from the default one:

```sh
mkdir -p ~/.claude/story-reviews
curl -fsSL https://raw.githubusercontent.com/nicholasm185/vscode-story-review/main/plugin/skills/story-review/references/default-style.md \
  -o ~/.claude/story-reviews/style.md
```

Then set its `## Reading` section to:

```markdown
## Reading

I read reviews in the Story Review VS Code extension. Don't publish the page unless I ask; tell me
to open it with **Story Review: Open Review**.
```

## Install

To give the extension to someone, hand them the `.vsix` file from `dist/`; they install it with the
last step below or from the Extensions view. To build it yourself, build the package, then install it
into the VS Code that runs next to your code:

```sh
npm ci
npm run package        # writes dist/story-review-<version>.vsix
npm run install-vsix   # installs the newest package in dist/
```

Run `npm run install-vsix` in a VS Code terminal when you can. There, `code` is the CLI of that
window, so a Remote-SSH or WSL window gets the extension on the remote side, where it has to run.
Outside VS Code, the script uses the newest VS Code server in `~/.vscode-server`, then any `code`
on your `PATH`. To pick the CLI yourself, set `VSCODE_CLI`.

You can also install the `.vsix` from the Extensions view: **⋯ > Install from VSIX…**, in a window
connected to the machine that has your code.

After installing, run **Developer: Reload Window**.

## Set up, once

1. **Sign in to GitHub on the code's machine.** Run `gh auth status`. If it isn't signed in, run
   `gh auth login` and include the `repo` scope.
2. **Open your checkout as the window's folder.** The extension looks for a workspace folder with a
   remote that points at the review's repository.
3. **Move the Notes view to the right.** It starts in the bottom panel under **Review Notes**. Drag
   its tab to the secondary side bar. VS Code remembers where you put it.
4. **Point the extension at your reviews, if they live elsewhere.** It reads
   `~/.claude/story-reviews` by default. See [Settings](#settings).

## Review a pull request

1. Build a review with the `story-review` skill. It writes `page.html` and `meta.json` to
   `~/.claude/story-reviews/<owner>-<repo>/pr-<n>/`.
2. In VS Code, run **Story Review: Open Review** (or click the book in the Story Review view) and
   pick the review.
3. If your checkout isn't at the reviewed commit, the extension asks before it runs
   `gh pr checkout <n>`. With uncommitted changes it opens the review without checking out. When
   the pull request's branch is already checked out in another worktree, it checks the pull
   request out as `review/pr-<n>`.
4. If the pull request has commits after the reviewed one, the extension tells you, and offers to
   check out the reviewed commit so the page's lines match the files.

### When the pull request gets new commits

Ask for the review again. The skill carries the old review forward, and the open page reloads by
itself when `page.html` is rebuilt. If your checkout is now behind, a notification offers
**Check Out**.

While the checkout isn't the reviewed code, the Chapters view says how far off it is. When it's
behind the review or on another commit, the view's title bar shows **Check Out PR** (the pull
request icon). A checkout ahead of the review needs a re-review instead, and the view says so. The button runs `gh pr checkout` again,
which fast-forwards the branch. If the pull request was rebased, the extension resets its own
`review/pr-<n>` branch without asking, and asks before it resets any other branch. The view also
says when GitHub's head has moved past the reviewed one, so you know to ask for a re-review.

If you close the review, the Story Review view offers **Reopen Last Review**: the review you last
opened on the branch that's checked out now. Open Review also lists that review first.

The first hover in a session can take a few seconds while the language server loads the workspace.

## Viewed marks and GitHub

GitHub's per-file **Viewed** state is the record. When a review opens, and when you come back to its
panel, the page takes your Viewed marks from GitHub. Ticking or unticking a file on the page, in the
Files view, or with the page's `v` key writes the change back.

- Viewed marks on GitHub are yours alone. The author and other reviewers don't see them.
- A tick you made in the last 10 seconds wins over a read from GitHub, so a refresh can't undo it.
- The first time a review syncs, files you had already marked viewed on the page are marked on
  GitHub, not cleared.
- A file split across chapters counts as viewed on GitHub once every part is ticked.
- When a file changes after you viewed it, GitHub clears the mark, and the Files view says the file
  changed since you viewed it.
- Chapter read marks stay in VS Code. GitHub has nothing to sync them with.

## Review comments and GitHub

The page shows the pull request's review threads and lets you write your own, in a draft review on
GitHub that only you can see until you submit it.

- **Comment on a line.** Hover a line and select the blue `+` that appears beside it. Ctrl+Enter
  (⌘+Enter on a Mac) adds the comment to your draft review.
- **Comment on several lines.** Drag from the `+` over the lines, or shift-select the `+` of
  another line while a comment box is open. A range stays on one side of one hunk, as GitHub
  requires, and its lines stay highlighted while the box is open.
- **Post a finding.** **Post to review** on a finding opens the comment box on its line, filled
  with the finding's text, so you can edit it first. A finding already on GitHub says so instead.
- **Lines outside the diff.** GitHub takes line comments only on lines in the diff. A comment from
  an unchanged-code block becomes a file comment that names the line.
- **Threads.** Threads show under their lines, in unified and split view. Threads that are about the
  whole file, are outdated, or were left on another commit show above the file's diff. Resolved
  threads are folded. You can reply to any thread, and edit or delete your own comments.
- **Submit.** The status bar shows how many draft comments you have. Select it, or **Submit
  Review** in the Findings view, and choose Comment, Approve or Request changes. Everyone on the
  pull request sees the submitted review, so the extension asks before sending it. **Discard Draft
  Review** in the Findings view's menu deletes the draft.
- **Account.** Comments go out as the account `gh` is signed in with on the code's machine. The
  comment box and the Submit dialog name it.
- **Commits.** A draft review starts on the reviewed commit. If the pull request has moved on, or
  your draft was started on another commit, the extension asks before your first comment, because
  GitHub may show the comments as outdated.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `storyReview.reviewsRoot` | `~/.claude/story-reviews` | The folder that holds `<owner>-<repo>/pr-<n>/` review folders. |
| `storyReview.colorTheme` | empty (follow VS Code) | The theme for code colours: a VS Code built-in theme such as `Dark 2026`, a bundled theme such as `One Dark Pro`, or the path to a theme's `.json` file. |

## Troubleshooting

- **"GitHub CLI (gh) isn't on the PATH where this extension runs".** Install `gh` on the machine
  that has your code, not only on the machine with the VS Code window, and sign in there.
- **No `+` beside lines, and no Post to review on findings.** The review's comment threads couldn't
  be read from GitHub. The Story Review output channel has the error. Run `gh auth status` on the
  code's machine.
- **"Couldn't read Viewed marks from GitHub" in the status bar.** Run `gh auth status` on the code's
  machine. The token needs the `repo` scope.
- **The extension asks you to open a checkout.** None of the window's folders has a remote that
  points at the review's repository. Open the right checkout, or add the repository as a remote.
- **Hover shows nothing.** Check that the language extension works in an ordinary editor tab first.
  Hover only works on added and unchanged lines.
- **Code colours don't match your theme.** The extension carries VS Code's built-in themes and about
  65 popular ones, because the VS Code server can't see themes installed on your own machine. A
  theme it doesn't carry falls back to Dark 2026 or Light 2026, and the Story Review output channel
  names the theme it used. For any other theme, copy its `.json` file (and any file it `include`s)
  to the machine with your code and set `storyReview.colorTheme` to that path. On a Mac, installed
  themes live in `~/.vscode/extensions/<publisher.name-version>/themes/`. Colours from
  `editor.tokenColorCustomizations` aren't applied.
- **Some lines stay uncoloured.** Only these languages are coloured: Go, TypeScript, JavaScript
  (and JSX), JSON, YAML, SQL, Python, CSS, SCSS, HTML, shell, Dockerfile, TOML, Makefile, Protocol
  Buffers and HCL. A line is also left alone when its text differs from the commit the page was
  built from.
- **Line numbers land on the wrong lines.** The checkout isn't at the reviewed commit. Click
  **Check Out PR** in the Chapters view's title bar.

## Develop

```sh
npm ci
npm run watch          # bundle on save (npm run build also type-checks)
npm run release        # package and install in one step
```

`npm test` first checks the tokenizer (`src/tokens.ts`) in Node against Dark Modern's colours, then
runs the page-side scripts in headless Chrome or Chromium against a made-up review in
`test/fixture`: a small Go module and a pull request that adds discount codes to its cart. A stand-in
for VS Code records the messages the scripts send, and the test checks them. Set `CHROME` to pick
the browser, and `SHOTS=1` to write screenshots to `test-out/`. `test/comments-test.mjs` drives
the comment threads, comment boxes and Post to review buttons the same way, with GitHub's answers
played as messages. `test/checkout-test.mjs` runs the checkout logic (`src/checkout.ts`) against
local git repositories and a stand-in `gh` that prints the real `gh`'s errors.
`test/github-test.mjs` checks the GitHub review calls (`src/github.ts`) against a stand-in `gh`, and
`test/carry_test.py` checks how prep moves line references to a new head. The rest of the extension host side (language features, GitHub calls, the notifications) has
no automated test; try it in VS Code.

`npm run fixture` rebuilds `test/fixture/review/page.html` with the skill in
`plugin/skills/story-review`, or the folder in `STORY_REVIEW_SKILL`. Rebuild it after changing the
skill's page format, run the test, and commit the new page. CI rebuilds it too and fails when the
committed page differs, so the extension's test always runs against what the skill builds.

Every push runs `.github/workflows/build.yml`, which runs the test and packages the extension. A
`v*` tag also attaches the `.vsix` to a GitHub release, and a push to `main` keeps it as a workflow
artifact.

### How it fits together

- `src/extension.ts`: the Open Review command, the checkout, the review panel, language features
  for the page, and the GitHub Viewed sync.
- `src/github.ts`: reading review threads and writing the draft review through `gh api graphql`, and
  where each thread sits on the page. It doesn't import `vscode`.
- `src/checkout.ts`: where the checkout stands against the reviewed head, and `gh pr checkout` with
  its fallbacks. It doesn't import `vscode`.
- `src/tokens.ts`: code colours. It wraps Shiki (VS Code's TextMate grammars and themes), maps a VS
  Code theme name to a bundled theme (VS Code's own themes are in `src/themes`, copied from
  `extensions/theme-defaults` in the VS Code repository under its MIT license), and maps semantic tokens to colours with VS Code's own
  fallback scopes. It doesn't import `vscode`, so it's tested in plain Node.
- `src/views.ts`: the Chapters, Findings and Files trees, the Notes view, and the hub that passes
  messages between them and the panel.
- `media/bridge.js`: runs in the review panel. It keeps the page's progress in extension storage,
  maps a pointer on the diff to a file position, paints code colours as CSS highlights (the page's
  markup is never changed), and reports the page's outline, current chapter and notes.
- `media/comments.js`: runs in the review panel after `bridge.js`. It shows review threads as rows
  under their lines, and the `+` and comment boxes.
- `media/notes.js`: runs in the Notes view.
- `plugin/`: the `story-review` skill as a Claude Code plugin, listed by
  `.claude-plugin/marketplace.json`. `plugin/skills/story-review/references/maintaining.md` covers
  changing its format and releasing it. It isn't part of the `.vsix`.

### The page contract

The extension reads the markup the `story-review` skill writes. If the skill's format changes, keep
these working or update `media/bridge.js`:

- `[data-file]` on each file block, and `table.diff` rows with the old-side line number in the first
  cell, the new-side one in the second, and `tr.del` on removed lines. In split view, the line number
  cell sits two cells before its code cell and has the class `nl` on the new side.
- `td.code` text equal to the source line, plus an optional trailing `.wmark`.
- `.file-h .path` for a file block's name, and `.file.context` on a block of unchanged code.
- One `table.diff` per hunk, `tr.pin` rows that belong to the line above them, and split view built
  from the unified rows, linking each row to its twin through `_twin`.
- `.finding` cards with `.f-head`, `.copy`, an `a.gh` link ending in `R<line>` or `L<line>` (or
  `#L<line>` in an unchanged-code block), and the comment's Markdown in `script.md`.
- `#toc > li` with `a .n`, `a .t` and `.dot.s-<severity>`, and `li.current` on the chapter in view.
- `.seen-toggle input[data-ch]` for chapter read marks.
- `.rail .fl a` with `.sev.s-<severity>`, and `.ftable` rows with `.loc`, for findings.
- `.ftree li.tfile[data-path]` with `is-viewed` and `is-partial`, its checkbox, and `.fcount`.
- `.viewed-toggle input[data-path]` on file headers.
- `.step`, `.step.solo`, `.step-notes`, `.notes-in`, `.notes-ch`, `.wcol`, and `.wnote` and `.wmark`
  with `data-ws` for walkthrough steps.
- `localStorage` keys the page's script writes. The extension stores them per review.
- A `<script data-key>` page script, and `<style>` as the first style block (the Notes view reuses it).
- `<!-- story-review base=<sha> head=<sha> -->` in the first 4 KB of `page.html`: the commits the page
  was built from. Without it the extension falls back to `meta.json`, which prep moves to a new head
  before the page is rebuilt.

## License

MIT. See [LICENSE](LICENSE).
