/** Runs gh with these arguments and returns its stdout. */
export type Gh = (...args: string[]) => Promise<string>;

type Vars = Record<string, string | number | undefined>;

// Strings go with -f, which never reads "@file" or turns "true"/"12" into other types; numbers need -F.
async function gql<T>(gh: Gh, query: string, vars: Vars = {}): Promise<T> {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) continue;
    args.push(typeof v === "number" ? "-F" : "-f", `${k}=${v}`);
  }
  const out = JSON.parse(await gh(...args));
  if (out.errors?.length) throw new Error(out.errors.map((e: { message: string }) => e.message).join("; "));
  return out.data as T;
}

export type Side = "new" | "old";

/** Where a new thread goes: a line or range on one side of the diff, or the whole file. */
export interface Target {
  path: string;
  side?: Side;
  line?: number;
  startLine?: number;
  /** A file-level thread; line, when set, is named at the start of the body. */
  file?: boolean;
}

export interface Comment {
  id: string;
  author: string;
  when: string;
  html: string;
  body: string;
  pending: boolean;
  canEdit: boolean;
  canDelete: boolean;
  url: string;
}

export interface Thread {
  id: string;
  path: string;
  /** "line" sits on side/line of the page's diff; "file" sits above the file. */
  place: "line" | "file";
  side?: Side;
  line?: number;
  startLine?: number;
  /** Why a thread about a line sits above the file instead. */
  away?: "outdated" | "elsewhere";
  resolved: boolean;
  canReply: boolean;
  comments: Comment[];
}

export interface Draft {
  id: string;
  commit: string;
  count: number;
}

export interface ReviewState {
  prId: string;
  prHead: string;
  viewer: string;
  draft?: Draft;
  threads: Thread[];
}

const THREADS = `query($owner: String!, $name: String!, $n: Int!, $after: String) {
  viewer { login }
  repository(owner: $owner, name: $name) { pullRequest(number: $n) { id headRefOid
    reviews(states: [PENDING], first: 5) { nodes { id viewerDidAuthor commit { oid } comments { totalCount } } }
    reviewThreads(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes {
      id path line startLine diffSide startDiffSide originalLine originalStartLine isOutdated isResolved subjectType viewerCanReply
      comments(first: 50) { nodes { id body bodyHTML createdAt url state viewerCanUpdate viewerCanDelete
        author { login } originalCommit { oid } } } } } } } }`;

interface RawThread {
  id: string;
  path: string;
  line: number | null;
  startLine: number | null;
  diffSide: "LEFT" | "RIGHT";
  startDiffSide: "LEFT" | "RIGHT" | null;
  originalLine: number | null;
  originalStartLine: number | null;
  isOutdated: boolean;
  isResolved: boolean;
  subjectType: "LINE" | "FILE";
  viewerCanReply: boolean;
  comments: { nodes: RawComment[] };
}

interface RawComment {
  id: string;
  body: string;
  bodyHTML: string;
  createdAt: string;
  url: string;
  state: string;
  viewerCanUpdate: boolean;
  viewerCanDelete: boolean;
  author: { login: string } | null;
  originalCommit: { oid: string } | null;
}

const sideOf = (s: "LEFT" | "RIGHT"): Side => (s === "LEFT" ? "old" : "new");

// GitHub's line is on the PR's current head; a thread started on the page's head fits by its original line instead.
export function placeThread(t: RawThread, head: string, prHead: string): Pick<Thread, "place" | "side" | "line" | "startLine" | "away"> {
  if (t.subjectType === "FILE") return { place: "file" };
  const first = t.comments.nodes[0];
  if (first?.originalCommit?.oid === head && t.originalLine) {
    return { place: "line", side: sideOf(t.diffSide), line: t.originalLine, startLine: t.originalStartLine ?? undefined };
  }
  if (prHead === head && t.line) return { place: "line", side: sideOf(t.diffSide), line: t.line, startLine: t.startLine ?? undefined };
  return { place: "file", away: t.isOutdated ? "outdated" : "elsewhere" };
}

export async function loadReview(gh: Gh, repo: string, pr: number, head: string): Promise<ReviewState> {
  const [owner, name] = repo.split("/");
  const raw: RawThread[] = [];
  let state: Omit<ReviewState, "threads"> | undefined;
  let after: string | undefined;
  do {
    type R = {
      viewer: { login: string };
      repository: { pullRequest: { id: string; headRefOid: string; reviews: { nodes: { id: string; viewerDidAuthor: boolean; commit: { oid: string } | null; comments: { totalCount: number } }[] };
        reviewThreads: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: RawThread[] } } };
    };
    const d = await gql<R>(gh, THREADS, { owner, name, n: pr, after });
    const p = d.repository.pullRequest;
    if (!state) {
      const mine = p.reviews.nodes.find((r) => r.viewerDidAuthor);
      state = {
        prId: p.id, prHead: p.headRefOid, viewer: d.viewer.login,
        draft: mine && { id: mine.id, commit: mine.commit?.oid ?? "", count: mine.comments.totalCount },
      };
    }
    raw.push(...p.reviewThreads.nodes);
    after = p.reviewThreads.pageInfo.hasNextPage ? p.reviewThreads.pageInfo.endCursor : undefined;
  } while (after);
  const s = state!;
  const threads = raw.map((t): Thread => ({
    id: t.id, path: t.path, ...placeThread(t, head, s.prHead), resolved: t.isResolved, canReply: t.viewerCanReply,
    comments: t.comments.nodes.map((c) => ({
      id: c.id, author: c.author?.login ?? "ghost", when: c.createdAt, html: c.bodyHTML, body: c.body,
      pending: c.state === "PENDING", canEdit: c.viewerCanUpdate, canDelete: c.viewerCanDelete, url: c.url,
    })),
  }));
  return { ...s, threads };
}

export function lineLabel(t: Target): string {
  if (!t.line) return "";
  return t.startLine && t.startLine !== t.line ? `Lines ${t.startLine} to ${t.line}` : `Line ${t.line}`;
}

/** The pending review to add to, started on head when the reader has none. */
export async function ensureDraft(gh: Gh, s: ReviewState, head: string): Promise<Draft> {
  if (s.draft) return s.draft;
  const d = await gql<{ addPullRequestReview: { pullRequestReview: { id: string } } }>(gh,
    `mutation($pr: ID!, $commit: GitObjectID!) { addPullRequestReview(input: {pullRequestId: $pr, commitOID: $commit}) { pullRequestReview { id } } }`,
    { pr: s.prId, commit: head });
  s.draft = { id: d.addPullRequestReview.pullRequestReview.id, commit: head, count: 0 };
  return s.draft;
}

export async function addThread(gh: Gh, reviewId: string, t: Target, body: string): Promise<string> {
  const side = t.side === "old" ? "LEFT" : "RIGHT";
  const vars: Vars = t.file || !t.line
    ? { review: reviewId, path: t.path, body: t.line ? `${lineLabel(t)}: ${body}` : body, subject: "FILE" }
    : { review: reviewId, path: t.path, body, subject: "LINE", line: t.line, side,
        ...(t.startLine && t.startLine !== t.line ? { startLine: t.startLine, startSide: side } : {}) };
  const d = await gql<{ addPullRequestReviewThread: { thread: { id: string } | null } }>(gh,
    `mutation($review: ID!, $path: String!, $body: String!, $subject: PullRequestReviewThreadSubjectType, $line: Int, $side: DiffSide, $startLine: Int, $startSide: DiffSide) {
      addPullRequestReviewThread(input: {pullRequestReviewId: $review, path: $path, body: $body, subjectType: $subject, line: $line, side: $side, startLine: $startLine, startSide: $startSide}) { thread { id } } }`,
    vars);
  if (!d.addPullRequestReviewThread.thread) throw new Error("GitHub accepted the comment but returned no thread");
  return d.addPullRequestReviewThread.thread.id;
}

export async function reply(gh: Gh, reviewId: string, threadId: string, body: string): Promise<void> {
  await gql(gh, `mutation($review: ID!, $thread: ID!, $body: String!) {
    addPullRequestReviewThreadReply(input: {pullRequestReviewId: $review, pullRequestReviewThreadId: $thread, body: $body}) { comment { id } } }`,
  { review: reviewId, thread: threadId, body });
}

export async function editComment(gh: Gh, id: string, body: string): Promise<void> {
  await gql(gh, `mutation($id: ID!, $body: String!) { updatePullRequestReviewComment(input: {pullRequestReviewCommentId: $id, body: $body}) { pullRequestReviewComment { id } } }`,
    { id, body });
}

export async function deleteComment(gh: Gh, id: string): Promise<void> {
  await gql(gh, `mutation($id: ID!) { deletePullRequestReviewComment(input: {id: $id}) { clientMutationId } }`, { id });
}

export type Verdict = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

/** Submits the draft, or posts a review with no line comments when there is none. */
export async function submit(gh: Gh, s: ReviewState, head: string, event: Verdict, body: string): Promise<void> {
  if (s.draft) {
    await gql(gh, `mutation($review: ID!, $event: PullRequestReviewEvent!, $body: String) {
      submitPullRequestReview(input: {pullRequestReviewId: $review, event: $event, body: $body}) { pullRequestReview { id } } }`,
    { review: s.draft.id, event, body: body || undefined });
  } else {
    await gql(gh, `mutation($pr: ID!, $commit: GitObjectID!, $event: PullRequestReviewEvent!, $body: String) {
      addPullRequestReview(input: {pullRequestId: $pr, commitOID: $commit, event: $event, body: $body}) { pullRequestReview { id } } }`,
    { pr: s.prId, commit: head, event, body: body || undefined });
  }
  s.draft = undefined;
}

export async function discard(gh: Gh, s: ReviewState): Promise<void> {
  if (!s.draft) return;
  await gql(gh, `mutation($review: ID!) { deletePullRequestReview(input: {pullRequestReviewId: $review}) { clientMutationId } }`, { review: s.draft.id });
  s.draft = undefined;
}
