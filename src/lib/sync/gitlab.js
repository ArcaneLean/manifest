// Minimal gitlab.com REST client for the data-project sync — see
// ARCHITECTURE.md §6.2 ("GitLab sync"). gitlab.com answers API calls from any origin (CORS
// `*`) for token auth, so the PWA talks to it directly with no server.
// `fetchImpl` is injectable for tests.

export const GITLAB_API = "https://gitlab.com/api/v4";

export class SyncError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // "auth" | "notfound" | "conflict" | "offline" | "http"
  }
}

function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// Git's blob id for `text`: sha1("blob <bytes>\0<content>"). Lets the client
// know a file's id after its own commit without asking GitLab again.
export async function gitBlobId(text) {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  const digest = await crypto.subtle.digest("SHA-1", all);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createGitLabClient({ project, token, apiBase = GITLAB_API, fetchImpl = (...a) => fetch(...a) }) {
  const pid = encodeURIComponent(project);

  async function call(method, path, { query, body, allow404 = false } = {}) {
    const url = new URL(`${apiBase}/projects/${pid}${path}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    let res;
    try {
      res = await fetchImpl(url.toString(), {
        method,
        headers: { "PRIVATE-TOKEN": token, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new SyncError("offline", "can't reach gitlab.com");
    }
    if (res.status === 404 && allow404) return { res, data: null };
    if (res.status === 401) throw new SyncError("auth", "token rejected — check or renew it");
    if (res.status === 403) throw new SyncError("auth", "token can't access this project (needs the api scope)");
    if (res.status === 404) throw new SyncError("notfound", `project "${project}" not found (or the token can't see it)`);
    // GitLab answers a stale last_commit_id, or a create of a file that now
    // exists, with an unspecific 400 — treat any 400 on a write as "the
    // project moved on": re-read and merge again.
    if (res.status === 400 && method !== "GET") throw new SyncError("conflict", "the project changed during sync");
    if (!res.ok) {
      let msg = "";
      try {
        msg = (await res.json()).message;
      } catch {}
      throw new SyncError("http", `gitlab.com error ${res.status}${msg ? `: ${JSON.stringify(msg)}` : ""}`);
    }
    return { res, data: res.status === 204 ? null : await res.json() };
  }

  return {
    async getProject() {
      const { data } = await call("GET", "");
      return { defaultBranch: data.default_branch || "main", pathWithNamespace: data.path_with_namespace };
    },

    // Every file under `dir` ("" = the whole project): [{ path, blobId }].
    // An empty project or a missing folder is an empty list.
    async listTree(dir, ref) {
      const out = [];
      let page = "1";
      while (page) {
        const { res, data } = await call("GET", "/repository/tree", {
          query: { ...(dir ? { path: dir } : {}), ref, recursive: "true", per_page: "100", page },
          allow404: true,
        });
        if (!data) break;
        for (const e of data) if (e.type === "blob") out.push({ path: e.path, blobId: e.id });
        page = res.headers.get("X-Next-Page") || "";
      }
      return out;
    },

    async getFile(path, ref) {
      const { data } = await call("GET", `/repository/files/${encodeURIComponent(path)}`, { query: { ref } });
      return { text: b64ToUtf8(data.content), blobId: data.blob_id, lastCommitId: data.last_commit_id };
    },

    // actions: [{ action: "create"|"update"|"delete", path, content?, lastCommitId? }]
    async commit(branch, message, actions) {
      const { data } = await call("POST", "/repository/commits", {
        body: {
          branch,
          commit_message: message,
          actions: actions.map((a) => ({
            action: a.action,
            file_path: a.path,
            ...(a.action === "delete" ? {} : { content: a.content }),
            ...(a.lastCommitId ? { last_commit_id: a.lastCommitId } : {}),
          })),
        },
      });
      return { commitId: data.id };
    },
  };
}
