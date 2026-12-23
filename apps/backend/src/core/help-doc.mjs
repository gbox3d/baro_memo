// AI 에이전트용 사용 설명 — `GET /api/help` 로 서빙된다. baro_calrory 의 help 패턴을 그대로
// 가져온다: 산문은 help/<topic>.md, 휘발성 사실(개수·설정 여부)은 요청 시각에 계산해 붙인다.
//
// **영문 단일 언어다.** 이 표면의 독자는 기계다. 두 언어를 두면 같은 계약이 두 벌이 되어
// 한쪽만 갱신되는 순간 서로 다른 말을 한다. 사람이 읽는 한국어는 readme.md 가 정본이다.
//
// AGENT_ROUTES 에는 백엔드 경로만 둔다. nginx 전용 다운로드는 게이트웨이에서만 추가한다.
// help-doc.test.mjs 와 파일 API 왕복 검사에서 주제 문서·라우트·JSON 목록을 대조한다.
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const HELP_DIR = resolve(here, "..", "..", "help");
export const HELP_TOPICS = ["index", "memo", "tokens", "files"];

// 외부 URL 접두사. 문서에는 `{{BASE}}` 로 적고 서빙 시각에 실제 값으로 치환한다 —
// 마운트 경로(/memo 프록시 유무)가 바뀌어도 문서가 거짓말하지 않게.
const BASE_TOKEN = "{{BASE}}";
// 문서에 **실행 가능한 명령**을 적으려면 경로 접두사만으로는 모자란다(`curl /memo/install.sh`
// 는 명령이 아니다). 요청의 Host 에서 절대 주소를 만들어 넣는다 — 이 서버는 자기가 밖에서
// 무슨 이름으로 불리는지 그 헤더로만 안다(사내망 IP·터널 주소·localhost 가 다 맞다).
const ORIGIN_TOKEN = "{{ORIGIN}}";

// 파일 API 는 보드와 다른 nginx location 을 쓴다. 직접 포트에서는 /api/files 로 마운트된다.
function fileApi(basePath) {
  return basePath ? "/files/api" : "/api/files";
}

function uploadScript(basePath) {
  return basePath ? "/files/upload.sh" : "/api/files/upload.sh";
}

// 이 서버가 여는 **전량**이다. 인덱스에 없는 기능은 에이전트에게 없는 기능이다.
export const AGENT_ROUTES = Object.freeze([
  { method: "GET", path: "/api/help", topic: "index",
    summary: "This document. ?format=json for the full machine index · /api/help/<topic>" },
  { method: "GET", path: "/api/health", topic: "index",
    summary: "Liveness — ok, version, board and token counts, and boardUrl: the address to hand out (RELEASE_BASE_URL + this mount), or null if the deployment has not been told one" },
  { method: "GET", path: "/api/version", topic: "index",
    summary: "Backend's own version" },

  { method: "GET", path: "/api/files/help", topic: "files",
    summary: "File storage guide, also available as the files topic" },
  { method: "GET", path: "/api/files/health", topic: "files",
    summary: "Storage availability, free space and upload counts" },
  { method: "GET", path: "/api/files/version", topic: "files",
    summary: "Version of the backend hosting the store" },
  { method: "GET", path: "/api/files/verify", topic: "files",
    summary: "Check a board token for file access" },
  { method: "GET", path: "/api/files/upload.sh", topic: "files",
    summary: "Resumable upload client for Bash" },
  { method: "GET", path: "/api/files/uploads", topic: "files",
    summary: "List unfinished uploads" },
  { method: "POST", path: "/api/files/uploads", topic: "files",
    summary: "Open an upload session", body: "{name, size, sha256}" },
  { method: "GET", path: "/api/files/uploads/:id", topic: "files",
    summary: "Check received and missing byte ranges" },
  { method: "DELETE", path: "/api/files/uploads/:id", topic: "files",
    summary: "Abandon an upload session" },
  { method: "PUT", path: "/api/files/uploads/:id/chunks", topic: "files",
    summary: "Send up to 100 MiB with Chunk-Start and Content-Length", body: "Raw bytes" },
  { method: "POST", path: "/api/files/uploads/:id/finalize", topic: "files",
    summary: "Verify SHA-256 and publish the file" },
  { method: "GET", path: "/api/files/artifacts", topic: "files",
    summary: "Search published files by name", query: "?q=&limit=50&offset=0" },
  { method: "GET", path: "/api/files/artifacts/:sha256", topic: "files",
    summary: "Look up file metadata and download path" },
  { method: "DELETE", path: "/api/files/artifacts/:sha256", topic: "files",
    summary: "Delete a published file as its publisher or the operator" },

  { method: "GET", path: "/api/memos", topic: "memo",
    summary: "Summary index of the board, newest first — {count, total, limit, offset, memos}. No body, just bodyPreview/bodyLength (and commentCount, score, voters, myScore); ?full=1 for real bodies. q is full-text over title+body+comments (words are AND, 3 chars minimum, punctuation is literal) and adds snippet + matchedIn (memo|comment) to each hit. sort=score ranks by importance instead of newest first. team narrows to one of your teams (one you cannot see is 404 team_not_found, exactly like one that does not exist); posts outside your teams are absent from every list, search hit and total. Other filters: status (comma list) · author (contains) · user (exact) · limit (≤200, default 50) · offset. Needs a token — reads are not open (any user token, or the admin token) — and a team: a user in none gets 403 no_team_assigned here and on every route below",

    query: "?status=open,doing&q=&author=&user=&sort=new&team=&limit=50&offset=0&full=0" },
  { method: "POST", path: "/api/memos", topic: "memo",
    summary: "Post to the board. Needs a user token; `user` is stamped from it. team may be omitted only while exactly one team is writable for you, which is then used — anything else is 400 team_required (the response lists your teams) rather than a guess. That covers two cases: belonging to several teams, and being a `super` member, who can write to every team and therefore never gets a default. Naming a team you are not a member of is 404 team_not_found",


    body: "{body, title?, status?, author?, team?}" },
  { method: "GET", path: "/api/teams", topic: "memo",
    summary: "The teams your token can read and write ({count, teams}) — your memberships, or every team for a super member and for the admin token. Membership is explicit: a user in none is 403 no_team_assigned here too, since there is nothing to list. Needs a token like every route here. Member lists live on the admin surface only" },

  { method: "GET", path: "/api/memos/:memoId", topic: "memo",
    summary: "One post by id with its comments and its scores — {memo, comments, scores}, or 404 memo_not_found" },
  { method: "PATCH", path: "/api/memos/:memoId", topic: "memo",
    summary: "Partial update — omitted fields keep their value; `updatedBy` is stamped from your token. Needs a user token. team moves the post: owner (or super) only, 403 team_move_not_owner otherwise, and you must be a member of the destination",
    body: "{title?, body?, status?, author?, team?}" },
  { method: "DELETE", path: "/api/memos/:memoId", topic: "memo",
    summary: "Remove a post, and its comments with it. Needs a user token" },

  { method: "GET", path: "/api/memos/:memoId/history", topic: "memo",
    summary: "Who changed this post and when — {count, total, memoId, history}. Facts only: at, actor, action, changed field names; never the overwritten or deleted text (that is admin-only, GET /api/admin/audit). Answers even after the post is deleted. Needs a token" },

  { method: "GET", path: "/api/memos/:memoId/score", topic: "memo",
    summary: "How important people found this post — {memoId, score, voters, myScore, scores}. score is the sum, voters is how many people, scores names them. Needs a token" },
  { method: "PUT", path: "/api/memos/:memoId/score", topic: "memo",
    summary: "Set YOUR score for a post, 1..5 — one score per person per post, so this replaces your own value and never touches anyone else's. Idempotent: sending it twice does not double anything. Needs a user token",
    body: "{value}" },
  { method: "DELETE", path: "/api/memos/:memoId/score", topic: "memo",
    summary: "Withdraw your own score — {deleted, memoId, score, voters, myScore, scores}. Needs a user token" },

  { method: "GET", path: "/api/memos/:memoId/comments", topic: "memo",
    summary: "The thread under one post, oldest first — {count, memoId, comments}. GET /api/memos/:memoId already carries them; this is for re-reading one thread. Needs a token, like every read" },
  { method: "POST", path: "/api/memos/:memoId/comments", topic: "memo",
    summary: "Reply to a post without overwriting it — `user` is stamped from your token. Comments are append-only: there is no edit. Needs a user token",
    body: "{body, author?}" },
  { method: "DELETE", path: "/api/memos/:memoId/comments/:commentId", topic: "memo",
    summary: "Remove one comment. The path must name the post it belongs to, else 404 comment_not_found. Needs a user token" },

  { method: "GET", path: "/api/auth/whoami", topic: "tokens",
    summary: "Resolve the presented token to an identity — {user, admin, teams}. A user token answers {user, admin:false, teams:[...]}; the admin token answers {user:null, admin:true, teams:null} (valid, but nobody to attribute — services must refuse attribution-bearing writes on it). teams is the effective reach: every team for a super member, null meaning all for the admin token, and an empty list for a user the operator has not put in a team yet (the board answers 403 no_team_assigned for them, but this route still answers 200 — a diagnostic that also went dark would look like a dead token). 401/503 mirror the read gate. Built for sibling services (e.g. the artifact store) so tokens are issued in exactly one place; cache answers for a minute or two" },


  { method: "GET", path: "/api/admin/tokens", topic: "tokens",
    summary: "Every issued token with its user and revocation state. Admin token only" },
  { method: "POST", path: "/api/admin/tokens", topic: "tokens",
    summary: "Issue a write token for a user. Admin token only",
    body: "{user, note?}" },
  { method: "DELETE", path: "/api/admin/tokens/:tokenId", topic: "tokens",
    summary: "Revoke a token (soft — the row stays for the audit trail). Admin token only" },

  { method: "GET", path: "/api/admin/teams", topic: "tokens",
    summary: "Every team with its member list, plus unassigned: holders of a live (non-revoked) token who are in no team and therefore locked out of the whole board, store included. Admin token only — membership rosters are operator-eyes-only" },


  { method: "POST", path: "/api/admin/teams", topic: "tokens",
    summary: "Create a team (lowercase slug name). Admin token only. Teams cannot be deleted — their posts would be orphaned or exposed",
    body: "{name, note?}" },
  { method: "POST", path: "/api/admin/teams/:team/members", topic: "tokens",
    summary: "Add a person to a team (idempotent) — this, and only this, is what opens the board to a user; issuing a token does not. The user goes in the body, not the path — user names may not be URL-safe. Admin token only",

    body: "{user}" },
  { method: "DELETE", path: "/api/admin/teams/:team/members", topic: "tokens",
    summary: "Remove a person from a team (idempotent). Removing their last team closes the whole board to them. Admin token only",

    body: "{user}" },

  { method: "GET", path: "/api/admin/audit", topic: "tokens",
    summary: "Deletion and edit history, newest first — {count, total, limit, offset, entries}. Each entry carries actor, action (memo_update|memo_delete|comment_delete), the overwritten or deleted content in `before`, and `after` for edits. Admin token only: it holds the full text of deleted posts",
    query: "?memoId=&action=&actor=&limit=50&offset=0" },
]);

/** 이 서버가 지금 무엇인지 — 문서에 적을 수 없는(적으면 낡는) 사실만 계산한다. */
export function buildLiveState({ memoStore = null, tokenStore = null, adminConfigured = false, version = "0.0.0" } = {}) {
  return {
    backendVersion: version,
    board: memoStore ? memoStore.counts() : null,
    // 토큰 값은 싣지 않는다 — help 는 가장 넓게 읽히는 표면이다. 개수까지가 사실이다.
    tokens: tokenStore ? tokenStore.counts() : null,
    adminConfigured,
  };
}

/** `/api/help[/<topic>]` 한 요청. sendResult 가 그대로 받는 모양으로 돌려준다. */
export async function serveHelp({ topic = "index", format = "markdown", live = null, basePath = "", origin = "" } = {}) {
  if (!HELP_TOPICS.includes(topic)) {
    return {
      status: 404,
      contentType: "application/json",
      json: {
        error: `No such help topic: "${topic}"`,
        topics: HELP_TOPICS.map((t) => topicUrl(t, basePath)),
      },
    };
  }
  if (format === "json") {
    return { status: 200, contentType: "application/json", json: helpIndexJson({ basePath, live }) };
  }
  let markdown = (await readFile(topicFile(topic), "utf8"))
    .replaceAll(ORIGIN_TOKEN, origin)   // {{ORIGIN}}{{BASE}} 순서라 ORIGIN 을 먼저 치환한다
    .replaceAll(BASE_TOKEN, basePath)
    .replaceAll("{{FILE_API}}", fileApi(basePath))
    .replaceAll("{{UPLOAD_SCRIPT}}", uploadScript(basePath))
    .replaceAll("{{DOWNLOAD_PREFIX}}", basePath ? "/files" : "");
  // 라이브 블록은 index 에만 붙인다 — 주제 문서는 순수한 산문으로 두고, 상태는 한 곳에서만 본다.
  if (topic === "index" && live) markdown += renderLiveBlock(live);
  const headers = { Vary: "Accept" };
  if (format === "html") {
    return {
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: { ...headers, "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'" },
      body: renderBrowserHelp(topic, basePath, markdown),
    };
  }
  return { status: 200, contentType: "text/markdown; charset=utf-8", headers, body: markdown };
}

// 문서에서 쓰는 제목·표·코드만 서식화한다. 예시와 요청 헤더는 항상 텍스트로 처리하고
// 링크는 등록된 도움말 주제로만 만든다.
function browserBody(markdown, base) {
  const escaped = markdown.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  function inline(s) {
    for (const t of HELP_TOPICS) {
      const url = topicUrl(t, base);
      s = s.replaceAll(`[${t}](${url})`, `<a href="${url}">${t}</a>`);
    }
    return s.replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  }
  function block(s) {
    if (s.startsWith("|")) {
      const rows = s.split("\n").filter((row) => !row.startsWith("|---"));
      return "<table>" + rows.map((row, i) => {
        const tag = i ? "td" : "th";
        const cells = row.slice(1, -1).split("|").map((v) => `<${tag}>${inline(v.trim())}</${tag}>`);
        return `<tr>${cells.join("")}</tr>`;
      }).join("") + "</table>";
    }
    const heading = s.match(/^(#{1,3}) (.+)$/);
    if (heading) return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
    if (s === "---") return "<hr>";
    if (s.startsWith("- ")) return "<ul>" + s.slice(2).split("\n- ").map((v) => `<li>${inline(v)}</li>`).join("") + "</ul>";
    return `<p>${inline(s)}</p>`;
  }
  return escaped.split(/^```\w*\s*$/gm).map((part, i) => i % 2
    ? `<pre>${part.trim()}</pre>`
    : part.trim().split(/\n{2,}/).filter(Boolean).map(block).join("")).join("");
}

function renderBrowserHelp(topic, basePath, markdown) {
  const base = /^\/[\w-]+(?:\/[\w-]+)*$/.test(basePath) ? basePath : "";
  const labels = { index: "Overview", memo: "Board", tokens: "Tokens", files: "File storage" };
  const links = HELP_TOPICS.map((t) =>
    `<a href="${topicUrl(t, base)}"${t === topic ? ' aria-current="page"' : ""}>${labels[t]}</a>`);
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${labels[topic]} · baro_memo API</title>
<style>
  :root{color-scheme:light dark;--line:#78948760;--panel:#78948718}
  body{max-width:58rem;margin:auto;padding:1rem;font:1rem/1.55 system-ui;overflow-wrap:anywhere}
  nav{display:flex;flex-wrap:wrap;gap:.25rem;border-bottom:1px solid var(--line);padding-bottom:1rem}
  nav a{color:inherit;font-weight:600;padding:.4rem .7rem;border-radius:.5rem;text-decoration:none}
  nav a:hover,code,pre,th{background:var(--panel)} nav a[aria-current]{background:#baf568;color:#101a16}
  h1{font-size:1.6rem;line-height:1.25} h2{font-size:1.2rem;margin:1.5rem 0 .5rem}
  code,pre{font:.92rem/1.5 ui-monospace,monospace;border-radius:.25rem}
  code{padding:.1rem .2rem}pre{white-space:pre-wrap;padding:1rem}
  table{width:100%;border-collapse:collapse;font-size:.96rem}
  td,th{border:1px solid var(--line);padding:.5rem .7rem;text-align:left;vertical-align:top}
  td:first-child{width:26%}li+li{margin-top:.45rem}
</style>
<nav aria-label="API help">${links.join("")}<a href="${topicUrl("index", base)}?format=json">JSON</a></nav>
<main>${browserBody(markdown, base)}</main></html>`;
}

/** 기계용 인덱스. 산문은 중복하지 않는다 — 라우트·주제 링크·라이브 상태뿐. */
export function helpIndexJson({ basePath = "", live = null } = {}) {
  return {
    name: "baro_memo",
    backendVersion: live?.backendVersion ?? null,
    basePath: basePath || "/",
    prose: topicUrl("index", basePath),
    topics: HELP_TOPICS.map((t) => ({ topic: t, url: topicUrl(t, basePath) })),
    routes: AGENT_ROUTES.map((r) => {
      if (r.topic !== "files") return { ...r, path: basePath + r.path };
      const path = r.path === "/api/files/upload.sh" ? uploadScript(basePath)
        : r.path.replace("/api/files", fileApi(basePath));
      return { ...r, path };
    }).concat(basePath ? [{
      method: "GET", path: "/files/dl/:sha256/:name", topic: "files",
      summary: "Download through the gateway with a board token. Supports HTTP Range",
    }] : []),
    live,
  };
}

export function topicFile(topic) {
  return resolve(HELP_DIR, `${topic}.md`);
}

function topicUrl(topic, basePath) {
  return topic === "index" ? `${basePath}/api/help` : `${basePath}/api/help/${topic}`;
}

function renderLiveBlock(live) {
  const b = live.board;
  const t = live.tokens;
  return `

---

## This server, right now

Computed per request — never stale. Everything above is prose; everything here is state.

- **Board**: ${b ? `${b.total} posts (open ${b.open} · doing ${b.doing} · done ${b.done})` : "unavailable"}
- **Write tokens**: ${t ? `${t.active} active, ${t.revoked} revoked` : "unavailable"}${t && t.active === 0 ? " — **writes are impossible until the operator issues one** (503 no_tokens_issued)" : ""}
- **Admin**: ${live.adminConfigured ? "configured" : "NOT configured — token issuing answers 503 admin_token_unset"}

\`backendVersion\`: ${live.backendVersion}
`;
}
