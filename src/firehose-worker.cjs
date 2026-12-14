// Bundled Node firehose worker for Buzz Vizz (zero external dependencies; uses Node's built-in WebSocket + fetch).
// Executed by the SHA-256 verified stdin bootstrap; receives `onCommand(fn)` and `emit(obj)` from the bootstrap.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const PROVIDERS_DIR = path.join(os.homedir(), ".buzz-foundation", "credential-providers");
const STORE_DIR = path.join(os.homedir(), ".buzz-vizz");
const STORE_PATH = path.join(STORE_DIR, "pairing.json");
const CHANNELS_CACHE_PATH = path.join(STORE_DIR, "channels-cache.json");
const EXPORT_PREFS_PATH = path.join(STORE_DIR, "export-prefs.json");
const CLIENT_NAME = "Buzz Vizz";

// Channel-scoped kinds requiring a `#h` filter. Strictly disjoint from LIVE_GLOBAL_KINDS
// so the relay never sends duplicate WebSocket frames across `live-ch` and `live-global`.
const LIVE_CHANNEL_KINDS = [
  // Chat & threads
  9, 1111,
  // Ephemeral channel signals (typing, huddle reaction bursts)
  20002, 24810,
  // NIP-29 membership, moderation & solo roles
  9000, 9001, 9002, 9005, 9007, 9008, 9009, 9021, 9022,
  9040, 9041, 9042, 9043, 9044, 9050,
  // Stream v2, edits, pins, bookmarks, scheduled, reminders, diffs, system, canvas, pin list
  40002, 40003, 40004, 40005, 40006, 40007, 40008, 40010, 40011, 40099, 40100, 30623,
  // DM channel-scoped events (41001 is subscribed globally below)
  41010, 41011, 41012,
  // Forum & NIP-AR artifacts (+ removal)
  45001, 45002, 45003, 45010, 45011,
  // Channel-scoped workflow events (30620 and 46001..46012 are subscribed globally below)
  46020, 46030, 46031,
];
// Public & shared-gated global kinds (explicitly excludes P-gated, engram, and author-only kinds
// which are subscribed via dedicated self-scoped subscriptions below).
const LIVE_GLOBAL_KINDS = [
  // Profiles, notes, contacts, deletions, reactions, metadata, files, reports
  0, 1, 3, 5, 7, 41, 1063, 1984,
  // NIP-43 membership, identity archival & workspace admin
  8000, 8001, 8002, 8003, 9030, 9031, 9032, 9033, 9035, 9036, 13534, 13535, 28936,
  // Lists & agent profiles
  10000, 10001, 10002, 10003, 10030, 10100,
  // Ephemeral global (presence, agent presence, pairing, operator listener)
  20001, 20003, 24134, 24245,
  // Sets, long-form notes, read state, personas/teams/agents, emojis, status, verified profiles
  30000, 30003, 30023, 30030, 30078,
  30175, 30176, 30177, 30178, 30180,
  30315, 30382,
  // NIP-34 Git, workflows, projects
  1617, 1618, 1619, 1621, 1630, 1631, 1632, 1633,
  30617, 30618, 30620, 30621,
  // NIP-29 channel directory & group state
  39000, 39001, 39002, 39003, 39005, 39006, 39007, 39008, 39009,
  // Relay sidecars, DM creation, feedback, jobs, workflows, audit, huddles
  40901, 40902, 41001, 42000,
  43001, 43002, 43003, 43004, 43005, 43006,
  46001, 46002, 46003, 46004, 46005, 46006, 46007, 46010, 46011, 46012,
  48001, 48100, 48101, 48102, 48103, 48104, 48106,
];
// Author-only & private self-authored kinds (subscribed with authors=[self]).
const LIVE_AUTHOR_ONLY_KINDS = [30174, 30179, 30300, 30350];
// Uniform IPC memory bound: keep short events zero-copy and trim oversized payloads (>2 KiB)
// while preserving exact original `contentLength` and any trailing `buzz://` links for Trace.
const MAX_IPC_CONTENT_CHARS = 2048;
const BUZZ_LINK_RE = /buzz:\/\/[^\s<>)"'`\]]+/g;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const H_PER_SUB = 2048;
const PAGE = 1000;
const FINE_SLOTS = 288;
const DIR_EMIT_CHUNK = 1500;

const nowSec = () => Math.floor(Date.now() / 1000);

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function compileProjection(projection) {
  if (!projection || typeof projection !== "object") return null;
  const stripContent = Boolean(projection.stripContent);
  const stripSig = Boolean(projection.stripSig);
  const keepTags =
    Array.isArray(projection.keepTags) && projection.keepTags.length > 0
      ? new Set(projection.keepTags.filter((t) => typeof t === "string"))
      : null;
  if (!stripContent && !stripSig && !keepTags) return null;
  return { stripContent, stripSig, keepTags };
}

function projectEventForIpc(e, proj) {
  if (!proj) return trimEventForIpc(e);
  if (!e || typeof e !== "object") return e;
  let content = typeof e.content === "string" ? e.content : "";
  let contentLength;
  if (proj.stripContent) {
    if (content.length > 0) contentLength = content.length;
    content = "";
  } else if (content.length > MAX_IPC_CONTENT_CHARS) {
    contentLength = content.length;
    let trimmed = content.slice(0, MAX_IPC_CONTENT_CHARS);
    if (content.indexOf("buzz://", MAX_IPC_CONTENT_CHARS) !== -1) {
      const tailLinks = content.slice(MAX_IPC_CONTENT_CHARS).match(BUZZ_LINK_RE);
      if (tailLinks && tailLinks.length) trimmed = `${trimmed}\n${tailLinks.join(" ")}`;
    }
    content = trimmed;
  }
  const tags =
    proj.keepTags && Array.isArray(e.tags)
      ? e.tags.filter((t) => Array.isArray(t) && proj.keepTags.has(t[0]))
      : e.tags;
  const out = {
    id: e.id,
    pubkey: e.pubkey,
    created_at: e.created_at,
    kind: e.kind,
    tags,
    content,
  };
  if (contentLength !== undefined) out.contentLength = contentLength;
  if (!proj.stripSig && e.sig !== undefined) out.sig = e.sig;
  return out;
}

function extractChannelMeta(ev) {
  if (!ev || !Array.isArray(ev.tags)) return null;
  let id = "";
  let name;
  let channelType;
  let visibility;
  let archived = false;
  for (let i = 0; i < ev.tags.length; i++) {
    const t = ev.tags[i];
    if (!Array.isArray(t) || !t[0]) continue;
    if (t[0] === "d" && t[1]) id = t[1];
    else if (t[0] === "name" && t[1]) name = t[1];
    else if ((t[0] === "channel_type" || t[0] === "type") && t[1]) {
      if (t[1] === "stream" || t[1] === "forum" || t[1] === "dm" || t[1] === "solo" || t[1] === "system") {
        channelType = t[1];
      }
    } else if (t[0] === "private") visibility = "private";
    else if (t[0] === "public" && !visibility) visibility = "public";
    else if (t[0] === "archived") archived = true;
  }
  if (!id) return null;
  const meta = { id };
  if (name) meta.name = name;
  if (visibility) meta.visibility = visibility;
  if (channelType) meta.channelType = channelType;
  if (archived) meta.archived = true;
  return meta;
}

function sameChannelMeta(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.visibility === b.visibility &&
    a.channelType === b.channelType &&
    Boolean(a.archived) === Boolean(b.archived)
  );
}

function isLoopbackHost(hostname) {
  return LOOPBACK_HOSTS.has(String(hostname || "").toLowerCase());
}

function isAllowedCredentialUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (u.protocol === "http:" || u.protocol === "https:") && isLoopbackHost(u.hostname);
  } catch {
    return false;
  }
}

function isAllowedRelayUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === "wss:") return true;
    return u.protocol === "ws:" && isLoopbackHost(u.hostname);
  } catch {
    return false;
  }
}

function trimEventForIpc(e) {
  if (!e || typeof e.content !== "string" || e.content.length <= MAX_IPC_CONTENT_CHARS) {
    return e;
  }
  const origLen = e.content.length;
  let content = e.content.slice(0, MAX_IPC_CONTENT_CHARS);
  // Fast native substring check before regex so large ciphertext / canvas blobs never scan via regex.
  if (e.content.indexOf("buzz://", MAX_IPC_CONTENT_CHARS) !== -1) {
    const tailLinks = e.content.slice(MAX_IPC_CONTENT_CHARS).match(BUZZ_LINK_RE);
    if (tailLinks && tailLinks.length) {
      content = `${content}\n${tailLinks.join(" ")}`;
    }
  }
  return { ...e, content, contentLength: origLen };
}

function discoverInstances() {
  if (!fs.existsSync(PROVIDERS_DIR)) return [];
  return fs
    .readdirSync(PROVIDERS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(PROVIDERS_DIR, f), "utf8"));
      } catch {
        return null;
      }
    })
    .filter((x) => x && x.url && x.instance)
    .sort((a, b) => (a.instance.includes(".dev") ? 1 : 0) - (b.instance.includes(".dev") ? 1 : 0));
}

class Credentials {
  constructor() {
    this.n = 0;
    this.mode = null;
    this.provider = null;
    this.pubkey = null;
    this.relay = null;
    const env = process.env.BUZZ_CREDENTIAL_PROVIDER;
    if (env) {
      try {
        const p = JSON.parse(env);
        this.provider = { url: p.url, token: p.token, instance: "agent-env" };
        this.mode = "agent";
        return;
      } catch {}
    }
    this.loadPairing();
  }

  loadPairing() {
    if (!fs.existsSync(STORE_PATH)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
      if (!saved?.token) return;
      const live = discoverInstances().find((i) => i.instance === saved.instance);
      this.provider = { url: live?.url ?? saved.url, token: saved.token, instance: saved.instance };
      this.pubkey = saved.pubkey ?? null;
      this.relay = saved.relay ?? null;
      this.mode = "paired";
    } catch {
      this.provider = null;
    }
  }

  savePairing(saved) {
    fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(STORE_PATH, JSON.stringify(saved), { mode: 0o600 });
  }

  forget() {
    if (this.mode === "paired") {
      try {
        fs.rmSync(STORE_PATH, { force: true });
      } catch {}
    }
    if (this.mode !== "agent") {
      this.provider = null;
      this.mode = null;
      this.pubkey = null;
    }
  }

  hasToken() {
    return !!this.provider?.token;
  }

  async post(url, body, token, timeoutMs) {
    if (!isAllowedCredentialUrl(url)) {
      const err = new Error(`Refusing non-loopback credential service URL: ${url}`);
      err.code = "invalid_url";
      throw err;
    }
    const headers = { "buzz-credential-provider": "1", "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const err = new Error(`Can't reach Buzz credential service at ${url} (${e.message})`);
      err.code = "unreachable";
      throw err;
    }
    let json;
    try {
      json = await res.json();
    } catch {
      const err = new Error(`Buzz credential service answered ${res.status} with no JSON`);
      err.code = "bad_response";
      throw err;
    }
    if (json.error) {
      const err = new Error(json.message || json.error);
      err.code = json.error;
      throw err;
    }
    return json.result;
  }

  async pair(relayUrl) {
    const instances = discoverInstances();
    if (!instances.length) {
      const err = new Error("No running Buzz credential service found.");
      err.code = "unreachable";
      throw err;
    }
    let lastErr = null;
    for (const inst of instances) {
      try {
        const result = await this.post(
          inst.url,
          { id: String(++this.n), method: "pair", params: [CLIENT_NAME, relayUrl] },
          null,
          150_000,
        );
        const r = JSON.parse(result);
        this.provider = { url: inst.url, token: r.token, instance: r.instance ?? inst.instance };
        this.pubkey = r.pubkey ?? null;
        this.relay = relayUrl;
        this.mode = "paired";
        this.savePairing({ instance: this.provider.instance, url: inst.url, token: r.token, pubkey: this.pubkey, relay: relayUrl });
        return r;
      } catch (e) {
        lastErr = e;
        // Only fall through to another instance when the current one cannot be reached.
        if (e?.code !== "unreachable" && e?.code !== "invalid_url") {
          throw e;
        }
      }
    }
    throw lastErr || Object.assign(new Error("No reachable Buzz credential service found."), { code: "unreachable" });
  }

  async call(method, params = []) {
    if (!this.provider?.token) {
      const err = new Error("Not paired with Buzz yet");
      err.code = "unpaired";
      throw err;
    }
    if (this.mode === "paired") {
      const live = discoverInstances().find((i) => i.instance === this.provider.instance);
      if (live) this.provider.url = live.url;
    }
    try {
      return await this.post(this.provider.url, { id: String(++this.n), method, params }, this.provider.token, 30_000);
    } catch (e) {
      if (e.code === "revoked" && this.mode === "paired") this.forget();
      throw e;
    }
  }
}

const LIVE_ID_CAP = 50_000;

class Firehose {
  constructor() {
    this.credentials = new Credentials();
    this.url = this.credentials.relay || null;
    this.ws = null;
    this.status = "idle";
    this.error = null;
    this.pubkey = this.credentials.pubkey;
    this.subs = new Map();
    this.seq = 0;
    this.channels = new Set();
    this.channelMeta = new Map();
    this.hasCachedMeta = false;
    this.channelsLastSync = 0;
    this.botPubkeys = new Set();
    this.seen = new Set();
    this.liveIdRing = [];
    this.nextLiveId = 0;
    this.liveQueue = [];
    this.flushTimer = null;
    this.backoff = 1000;
    this.retryTimer = null;
    this.stopped = false;
    this.authId = null;
    this.activeQueries = new Map();
  }

  directoryScopeKey() {
    if (!this.url || !this.pubkey) return null;
    return `${this.url}::${this.pubkey}`;
  }

  setStatus(status, error = null) {
    this.status = status;
    this.error = error;
    emit({
      type: "status",
      status: this.status,
      error: this.error,
      relay: this.url,
      pubkey: this.pubkey,
      channels: this.channels.size,
      paired: this.credentials.hasToken(),
    });
  }

  async start(relayUrl, viewerPubkey) {
    const nextUrl = relayUrl || this.url;
    const relayChanged = Boolean(nextUrl && this.url && nextUrl !== this.url);
    const viewerChanged = Boolean(viewerPubkey && this.pubkey && viewerPubkey !== this.pubkey);
    const changed = relayChanged || viewerChanged;
    if (nextUrl) this.url = nextUrl;
    if (changed) {
      this.stop();
      this.channels.clear();
      this.channelMeta.clear();
      this.hasCachedMeta = false;
      this.channelsLastSync = 0;
      this.resetLiveIds();
      if (viewerChanged) this.pubkey = viewerPubkey;
    }
    this.stopped = false;
    this.backoff = 1000;
    if (!this.url) {
      this.setStatus("unpaired");
      return;
    }
    if (!this.credentials.hasToken()) {
      this.setStatus("unpaired");
      return;
    }
    if (this.credentials.mode === "paired" && this.credentials.relay && this.credentials.relay !== this.url) {
      this.setStatus("unpaired");
      return;
    }
    if (!changed && this.ws && (this.status === "live" || this.status === "connecting" || this.status === "authenticating")) {
      return;
    }
    await this.connect();
  }

  async pair(relayUrl) {
    if (relayUrl) this.url = relayUrl;
    if (!this.url) {
      this.setStatus("unpaired", "No active Buzz community relay URL.");
      return;
    }
    this.stopped = false;
    this.backoff = 1000;
    this.channels.clear();
    this.channelMeta.clear();
    this.hasCachedMeta = false;
    this.channelsLastSync = 0;
    this.resetLiveIds();
    this.setStatus("pairing");
    try {
      await this.credentials.pair(this.url);
      if (this.stopped) return;
      await this.connect();
    } catch (e) {
      if (this.stopped) return;
      this.setStatus("unpaired", `${e.code ?? "error"}: ${e.message}`);
    }
  }

  unpair() {
    this.stop();
    this.credentials.forget();
    this.channels.clear();
    this.channelMeta.clear();
    this.hasCachedMeta = false;
    this.clearDirectoryCache();
    this.setStatus(this.credentials.hasToken() ? "offline" : "unpaired");
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {}
    }
    this.failPending("stopped");
  }

  failPending(reason) {
    for (const [, q] of this.activeQueries) q.cancel(reason);
    this.activeQueries.clear();
    for (const [, s] of this.subs) s.onClosed?.(reason);
    this.subs.clear();
  }

  cancelQuery(queryId) {
    const q = this.activeQueries.get(queryId);
    if (!q) return;
    this.activeQueries.delete(queryId);
    q.cancel("Aborted");
  }

  scheduleRetry(reason) {
    if (this.stopped) return;
    this.setStatus("offline", reason);
    const wait = this.backoff;
    this.backoff = Math.min(this.backoff * 2, 30_000);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      void this.connect();
    }, wait);
  }

  async connect() {
    if (this.stopped) return;
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      try {
        prev.close();
      } catch {}
    }
    this.failPending("reconnecting");
    if (!isAllowedRelayUrl(this.url)) {
      this.setStatus("error", `Refusing non-TLS remote relay URL: ${this.url}`);
      return;
    }
    this.setStatus("connecting");
    let assertion;
    let authTag;
    try {
      this.pubkey = await this.credentials.call("get_public_key");
      assertion = await this.credentials.call("federated_identity", [this.url]);
      authTag = await this.credentials.call("auth_tag");
    } catch (e) {
      if (this.stopped) return;
      if (e.code === "revoked" || e.code === "unpaired") {
        this.setStatus("unpaired", e.message);
        return;
      }
      this.scheduleRetry(`${e.code ?? "error"}: ${e.message}`);
      return;
    }
    if (this.stopped) return;

    const headers = assertion ? { "Nostr-Federated-Identity": `Bearer ${assertion}` } : {};
    let ws;
    try {
      ws = new WebSocket(this.url, { headers });
    } catch (e) {
      this.scheduleRetry(`WebSocket init failed: ${e.message}`);
      return;
    }
    this.ws = ws;
    ws.addEventListener("open", () => {
      if (this.ws !== ws) return;
      this.setStatus("authenticating");
    });
    ws.addEventListener("error", () => {
      // Close handler schedules retry.
    });
    ws.addEventListener("close", (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.failPending("closed");
      this.scheduleRetry(`Socket closed ${ev.code ?? ""} ${ev.reason ?? ""}`.trim());
    });
    ws.addEventListener("message", (ev) => {
      if (this.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8"));
      } catch {
        return;
      }
      void this.onMessage(msg, authTag).catch((e) => {
        this.setStatus("error", e.message);
      });
    });
  }

  send(msg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  async onMessage(msg, authTag) {
    const [type] = msg;
    if (type === "AUTH") {
      const tags = [
        ["relay", this.url],
        ["challenge", msg[1]],
      ];
      if (authTag) tags.push(JSON.parse(authTag));
      const signed = JSON.parse(
        await this.credentials.call("sign_event", [
          JSON.stringify({ kind: 22242, tags, content: "", created_at: nowSec() }),
        ]),
      );
      this.authId = signed.id;
      this.send(["AUTH", signed]);
    } else if (type === "OK") {
      if (msg[1] !== this.authId) return;
      if (!msg[2]) {
        this.setStatus("error", `Relay refused sign-in: ${msg[3] ?? ""}`);
        return;
      }
      this.backoff = 1000;
      this.setStatus("live");
      void this.afterAuth();
    } else if (type === "EVENT") {
      this.subs.get(msg[1])?.onEvent?.(msg[2]);
    } else if (type === "EOSE") {
      this.subs.get(msg[1])?.onEose?.();
    } else if (type === "CLOSED") {
      const s = this.subs.get(msg[1]);
      this.subs.delete(msg[1]);
      s?.onClosed?.(msg[2] ?? "");
    }
  }

  subscribe(prefix, filters, handlers) {
    const id = `${prefix}-${++this.seq}`;
    this.subs.set(id, handlers);
    this.send(["REQ", id, ...filters]);
    return id;
  }

  unsubscribe(id) {
    if (this.subs.delete(id)) this.send(["CLOSE", id]);
  }

  setBotPubkeys(pubkeys) {
    this.botPubkeys.clear();
    if (!Array.isArray(pubkeys)) return;
    for (let i = 0; i < pubkeys.length; i++) {
      const pk = pubkeys[i];
      if (typeof pk === "string" && pk) this.botPubkeys.add(pk);
    }
  }

  async query(filter, { max = PAGE, timeoutMs = 25_000, queryId = null, projection = null, onPage = null } = {}) {
    if (this.status !== "live") throw new Error(`Firehose not live (${this.status})`);
    const streaming = typeof onPage === "function";
    const proj = compileProjection(projection);
    const out = streaming ? null : new Map();
    const seenIds = streaming ? new Set() : null;
    let totalSent = 0;
    let until = filter.until;
    const reqLimit = filter.limit ?? PAGE;
    const pageSize = Math.min(PAGE, Math.max(1, reqLimit));
    const hardMax = Math.max(1, max);
    let cancelledReason = null;
    let cancelCurrentPage = null;

    if (queryId) {
      this.activeQueries.set(queryId, {
        cancel: (reason = "Aborted") => {
          cancelledReason = reason;
          if (cancelCurrentPage) cancelCurrentPage(reason);
        },
      });
    }

    try {
      while ((streaming ? totalSent : out.size) < hardMax) {
        if (cancelledReason) throw new Error(cancelledReason);
        const remaining = hardMax - (streaming ? totalSent : out.size);
        const pageFilter = { ...filter, limit: Math.min(pageSize, remaining) };
        if (until !== undefined) pageFilter.until = until;
        const got = await new Promise((resolve, reject) => {
          const events = [];
          let settled = false;
          const finish = (fn, val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cancelCurrentPage = null;
            fn(val);
          };
          const timer = setTimeout(() => {
            this.unsubscribe(id);
            finish(reject, new Error("Firehose query timed out"));
          }, timeoutMs);
          const id = this.subscribe("q", [pageFilter], {
            onEvent: (e) => events.push(projectEventForIpc(e, proj)),
            onEose: () => {
              this.unsubscribe(id);
              finish(resolve, events);
            },
            onClosed: (reason) => {
              finish(reason ? reject : resolve, reason ? new Error(reason) : events);
            },
          });
          cancelCurrentPage = (reason) => {
            this.unsubscribe(id);
            finish(reject, new Error(reason));
          };
        });

        let oldest = Infinity;
        let fresh = 0;
        const pageOut = streaming ? [] : null;
        for (const e of got) {
          if (e.created_at < oldest) oldest = e.created_at;
          if (streaming) {
            if (!seenIds.has(e.id)) {
              seenIds.add(e.id);
              pageOut.push(e);
              totalSent++;
              fresh++;
            }
          } else if (!out.has(e.id)) {
            out.set(e.id, e);
            fresh++;
          }
        }
        if (streaming && pageOut.length > 0) {
          onPage(pageOut);
        }
        const collected = streaming ? totalSent : out.size;
        if (got.length < pageFilter.limit || fresh === 0 || !Number.isFinite(oldest) || collected >= hardMax) break;
        until = oldest === until ? oldest - 1 : oldest;
        if (filter.since !== undefined && until < filter.since) break;
      }
      if (streaming) return [];
      return [...out.values()].sort((a, b) => b.created_at - a.created_at);
    } finally {
      cancelCurrentPage = null;
      if (queryId) this.activeQueries.delete(queryId);
    }
  }

  async aggregateDays({ queryId, days, salt = "", botPubkeys = null, timeoutMs = 15_000 }) {
    if (this.status !== "live") throw new Error(`Firehose not live (${this.status})`);
    if (!Array.isArray(days) || days.length === 0) return;

    const botSet =
      Array.isArray(botPubkeys) && botPubkeys.length > 0
        ? new Set(botPubkeys)
        : this.botPubkeys;

    // Normalize newest -> oldest to match reverse-chronological pagination.
    const sorted = [...days]
      .filter((d) => d && typeof d.start === "number" && typeof d.end === "number" && d.end > d.start)
      .sort((a, b) => b.start - a.start);
    if (!sorted.length) return;

    const subStart = sorted[sorted.length - 1].start;
    const subEnd = sorted[0].end;
    const accs = sorted.map((d) => ({
      start: d.start,
      end: d.end,
      span5m: Math.max(1, (d.end - d.start) / FINE_SLOTS),
      human5m: new Uint16Array(FINE_SLOTS),
      agent5m: new Uint16Array(FINE_SLOTS),
      humans: new Set(),
      agents: new Set(),
      total: 0,
      touched: false,
      finalized: false,
    }));

    let until = subEnd - 1;
    let seen = new Set();
    let cancelledReason = null;
    let cancelCurrentPage = null;

    if (queryId) {
      this.activeQueries.set(queryId, {
        cancel: (reason = "Aborted") => {
          cancelledReason = reason;
          if (cancelCurrentPage) cancelCurrentPage(reason);
        },
      });
    }

    try {
      for (;;) {
        if (cancelledReason) throw new Error(cancelledReason);
        const pageFilter = { kinds: [9], since: subStart, until, limit: PAGE };
        const got = await new Promise((resolve, reject) => {
          const events = [];
          let settled = false;
          const finish = (fn, val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cancelCurrentPage = null;
            fn(val);
          };
          const timer = setTimeout(() => {
            this.unsubscribe(id);
            finish(reject, new Error("Firehose query timed out"));
          }, timeoutMs);
          const id = this.subscribe("agg", [pageFilter], {
            onEvent: (e) => events.push(e),
            onEose: () => {
              this.unsubscribe(id);
              finish(resolve, events);
            },
            onClosed: (reason) => {
              finish(reason ? reject : resolve, reason ? new Error(reason) : events);
            },
          });
          cancelCurrentPage = (reason) => {
            this.unsubscribe(id);
            finish(reject, new Error(reason));
          };
        });

        let oldest = Infinity;
        let fresh = 0;
        const pageIds = new Set();

        for (let i = 0; i < got.length; i++) {
          const e = got[i];
          if (!e || e.kind !== 9) continue;
          pageIds.add(e.id);
          if (e.created_at < oldest) oldest = e.created_at;
          if (seen.has(e.id)) continue;
          fresh++;
          if (e.created_at < subStart || e.created_at >= subEnd) continue;
          for (let k = 0; k < accs.length; k++) {
            const d = accs[k];
            if (e.created_at >= d.start && e.created_at < d.end) {
              const slot5m = Math.min(FINE_SLOTS - 1, Math.max(0, Math.floor((e.created_at - d.start) / d.span5m)));
              let isAgent = botSet.has(e.pubkey);
              if (!isAgent && Array.isArray(e.tags)) {
                for (let ti = 0; ti < e.tags.length; ti++) {
                  if (e.tags[ti]?.[0] === "auth") {
                    isAgent = true;
                    break;
                  }
                }
              }
              const arr = isAgent ? d.agent5m : d.human5m;
              arr[slot5m] = Math.min(65535, arr[slot5m] + 1);
              (isAgent ? d.agents : d.humans).add(fnv1a32(salt + e.pubkey));
              d.total++;
              d.touched = true;
              break;
            }
          }
        }

        const isLastPage = got.length < PAGE || fresh === 0 || !Number.isFinite(oldest);
        const nextUntil = isLastPage ? subStart - 1 : oldest === until ? oldest - 1 : oldest;
        const cursorSec = isLastPage ? subStart : Math.max(subStart, nextUntil);

        const updates = [];
        for (let k = 0; k < accs.length; k++) {
          const d = accs[k];
          const completedNow = !d.finalized && (isLastPage || nextUntil < d.start);
          if (d.touched || completedNow) {
            d.touched = false;
            if (completedNow) d.finalized = true;
            if (d.total === 0) {
              updates.push({ start: d.start, total: 0, empty: true, completed: completedNow });
            } else {
              updates.push({
                start: d.start,
                human5m: Array.from(d.human5m),
                agent5m: Array.from(d.agent5m),
                total: d.total,
                humans: [...d.humans],
                agents: [...d.agents],
                completed: completedNow,
              });
            }
          }
        }

        emit({
          type: "aggregatePage",
          id: queryId,
          cursorSec,
          eventsFetched: fresh,
          days: updates,
        });

        if (isLastPage || nextUntil < subStart) break;
        seen = pageIds;
        until = nextUntil;
      }
    } finally {
      cancelCurrentPage = null;
      if (queryId) this.activeQueries.delete(queryId);
    }
  }

  emitDirectory(entries, replace = false) {
    if (!Array.isArray(entries)) return;
    if (!entries.length) {
      if (replace) emit({ type: "channelDirectory", replace: true, channels: [] });
      return;
    }
    for (let i = 0; i < entries.length; i += DIR_EMIT_CHUNK) {
      emit({
        type: "channelDirectory",
        replace: replace && i === 0,
        channels: entries.slice(i, i + DIR_EMIT_CHUNK),
      });
    }
  }

  async afterAuth() {
    const seeded = this.loadCachedDirectory();
    if (seeded && this.channels.size > 0) {
      // Subscribe immediately from local channel cache (<100ms), then refresh incrementally
      // (or full refresh once if migrating a legacy ID-only cache without metadata).
      this.goLive();
      this.setStatus("live");
      try {
        await this.loadDirectory(this.hasCachedMeta ? Math.max(0, this.channelsLastSync - 60) : 0);
      } catch {}
      if (this.status === "live") this.setStatus("live");
      return;
    }
    try {
      await this.loadDirectory(0);
    } catch {}
    if (this.status !== "live") return;
    this.goLive();
    this.setStatus("live");
  }

  loadCachedDirectory() {
    const scopeKey = this.directoryScopeKey();
    if (!scopeKey || !fs.existsSync(CHANNELS_CACHE_PATH)) return false;
    try {
      const raw = JSON.parse(fs.readFileSync(CHANNELS_CACHE_PATH, "utf8"));
      const entry = raw?.byScope?.[scopeKey];
      if (!entry || !Array.isArray(entry.channels) || !entry.channels.length) return false;
      for (const id of entry.channels) {
        if (typeof id === "string" && id) this.channels.add(id);
      }
      this.hasCachedMeta = false;
      if (Array.isArray(entry.meta) && entry.meta.length > 0) {
        for (const m of entry.meta) {
          if (m && typeof m.id === "string" && m.id) {
            this.channels.add(m.id);
            this.channelMeta.set(m.id, m);
          }
        }
        this.hasCachedMeta = this.channelMeta.size > 0;
        if (this.hasCachedMeta) {
          this.emitDirectory([...this.channelMeta.values()], true);
        }
      }
      this.channelsLastSync = typeof entry.syncedAt === "number" ? entry.syncedAt : 0;
      return true;
    } catch {
      return false;
    }
  }

  saveCachedDirectory() {
    const scopeKey = this.directoryScopeKey();
    if (!scopeKey || !this.channels.size) return;
    try {
      let existing = { byScope: {} };
      if (fs.existsSync(CHANNELS_CACHE_PATH)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(CHANNELS_CACHE_PATH, "utf8"));
          if (parsed && typeof parsed === "object" && parsed.byScope && typeof parsed.byScope === "object") {
            existing = { byScope: parsed.byScope };
          }
        } catch {}
      }
      existing.byScope[scopeKey] = {
        syncedAt: this.channelsLastSync || nowSec(),
        channels: [...this.channels],
        meta: [...this.channelMeta.values()],
      };
      fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(CHANNELS_CACHE_PATH, JSON.stringify(existing), { mode: 0o600 });
    } catch {}
  }

  clearDirectoryCache() {
    this.channelsLastSync = 0;
    this.hasCachedMeta = false;
    this.channelMeta.clear();
    try {
      fs.rmSync(CHANNELS_CACHE_PATH, { force: true });
    } catch {}
  }

  ingestChannel(ev) {
    const meta = extractChannelMeta(ev);
    if (!meta) return { isNew: false, metaChanged: false, id: null, meta: null };
    const isNew = !this.channels.has(meta.id);
    if (isNew) this.channels.add(meta.id);
    const prev = this.channelMeta.get(meta.id);
    const merged = prev ? { ...prev, ...meta } : meta;
    const metaChanged = !sameChannelMeta(prev, merged);
    if (metaChanged) this.channelMeta.set(meta.id, merged);
    return { isNew, metaChanged, id: meta.id, meta: merged };
  }

  async loadDirectory(sinceSec = 0) {
    let until;
    let maxCreated = this.channelsLastSync;
    const newlyAdded = [];
    const updatedMeta = [];
    for (let page = 0; page < 50; page++) {
      if (this.status !== "live") return;
      const filter = { kinds: [39000], limit: PAGE };
      if (sinceSec > 0) filter.since = sinceSec;
      if (until !== undefined) filter.until = until;
      let evs = await this.query(filter, { max: PAGE, timeoutMs: 20_000 });
      for (let retry = 0; page === 0 && sinceSec === 0 && evs.length === 0 && retry < 2; retry++) {
        evs = await this.query({ kinds: [39000], limit: PAGE }, { max: PAGE, timeoutMs: 12_000 });
      }
      for (const e of evs) {
        if (e.created_at > maxCreated) maxCreated = e.created_at;
        const res = this.ingestChannel(e);
        if (res.isNew && res.id) newlyAdded.push(res.id);
        if (res.metaChanged && res.meta) updatedMeta.push(res.meta);
      }
      if (evs.length < PAGE) break;
      const oldest = Math.min(...evs.map((e) => e.created_at));
      until = oldest === until ? oldest - 1 : oldest;
    }
    this.channelsLastSync = Math.max(maxCreated, nowSec());
    this.hasCachedMeta = this.channelMeta.size > 0;
    this.saveCachedDirectory();
    if (updatedMeta.length > 0 && this.status === "live") {
      this.emitDirectory(sinceSec === 0 ? [...this.channelMeta.values()] : updatedMeta, sinceSec === 0);
    }
    if (sinceSec > 0 && newlyAdded.length > 0 && this.status === "live") {
      const onEvent = (e) => this.onLive(e);
      const since = nowSec();
      for (let i = 0; i < newlyAdded.length; i += H_PER_SUB) {
        this.subscribe("live-ch", [{ kinds: LIVE_CHANNEL_KINDS, "#h": newlyAdded.slice(i, i + H_PER_SUB), since }], { onEvent });
      }
    }
  }

  goLive() {
    const since = nowSec();
    const ids = [...this.channels];
    const onEvent = (e) => this.onLive(e);
    for (let i = 0; i < ids.length; i += H_PER_SUB) {
      this.subscribe("live-ch", [{ kinds: LIVE_CHANNEL_KINDS, "#h": ids.slice(i, i + H_PER_SUB), since }], { onEvent });
    }
    this.subscribe("live-global", [{ kinds: LIVE_GLOBAL_KINDS, since }], { onEvent });
    if (this.pubkey) {
      // Kindless #p=[self] subscription with limit: 0 (no historical pull, no `since` cutoff)
      // catches every live P-gated event addressed to you — including NIP-59 kind:1059 gift wraps
      // whose created_at timestamps are intentionally fuzzed in the past, plus observer frames
      // (24200), turn metrics (44200), membership notices (44100/44101), DM visibility (30622),
      // agent engrams (30174), and any future #p-addressed kind.
      this.subscribe("live-me-p", [{ "#p": [this.pubkey], limit: 0 }], { onEvent });
      // Author-only & private self-authored kinds (reminders, push leases, private agents, engrams).
      this.subscribe("live-me-author", [{ kinds: LIVE_AUTHOR_ONLY_KINDS, authors: [this.pubkey], limit: 0 }], { onEvent });
    }
  }

  resetLiveIds() {
    this.seen.clear();
    this.liveIdRing.length = 0;
    this.nextLiveId = 0;
  }

  onLive(e) {
    if (this.seen.has(e.id)) return;
    // Match the bridge FIFO without repeatedly iterating past deleted Set entries.
    if (this.liveIdRing.length === LIVE_ID_CAP) this.seen.delete(this.liveIdRing[this.nextLiveId]);
    this.liveIdRing[this.nextLiveId] = e.id;
    this.nextLiveId = (this.nextLiveId + 1) % LIVE_ID_CAP;
    this.seen.add(e.id);
    if (e.kind === 39000) {
      const res = this.ingestChannel(e);
      if (res.isNew && res.id) {
        this.subscribe("live-ch", [{ kinds: LIVE_CHANNEL_KINDS, "#h": [res.id], since: nowSec() }], {
          onEvent: (ev) => this.onLive(ev),
        });
      }
      if (res.metaChanged && res.meta) {
        this.emitDirectory([res.meta], false);
      }
    }
    this.liveQueue.push(trimEventForIpc(e));
    if (this.liveQueue.length >= 200) {
      this.flushLive();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flushLive(), 60);
    }
  }

  flushLive() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.liveQueue.length) return;
    const batch = this.liveQueue.splice(0, this.liveQueue.length);
    emit({ type: "events", events: batch });
  }
}

const firehose = new Firehose();

// Native desktop export helpers (Finder Save dialog, remembered last folder, chunked atomic writes, reveal in Finder)
const activeSaves = new Map();
let saveTmpSeq = 0;

function isExistingDir(dirPath) {
  if (!dirPath || typeof dirPath !== "string") return false;
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function loadLastSaveDir() {
  try {
    if (fs.existsSync(EXPORT_PREFS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(EXPORT_PREFS_PATH, "utf8"));
      if (isExistingDir(parsed?.lastSaveDir)) {
        return parsed.lastSaveDir;
      }
    }
  } catch {
    // ignore corrupt/unreadable prefs
  }
  const home = os.homedir();
  const downloads = path.join(home, "Downloads");
  if (isExistingDir(downloads)) return downloads;
  const desktop = path.join(home, "Desktop");
  if (isExistingDir(desktop)) return desktop;
  return home;
}

function saveLastSaveDir(dirPath) {
  if (!dirPath || typeof dirPath !== "string") return;
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(EXPORT_PREFS_PATH, JSON.stringify({ lastSaveDir: dirPath }), { mode: 0o600 });
  } catch {
    // ignore preference write failure
  }
}

function sanitizeExportFilename(raw) {
  const base = path.basename(String(raw || "buzz-vizz-export.mp4")).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-");
  return base && base !== "." && base !== ".." ? base : "buzz-vizz-export.mp4";
}

function pickSaveDestination(filename, promptText) {
  const safeName = sanitizeExportFilename(filename);
  const defaultDir = loadLastSaveDir();
  const prompt = typeof promptText === "string" && promptText.trim() ? promptText.trim() : "Save Buzz Vizz export";

  if (process.platform === "darwin") {
    const { execFile } = require("node:child_process");
    const script = [
      "on run argv",
      "  set defaultName to item 1 of argv",
      "  set defaultDir to item 2 of argv",
      "  set promptText to item 3 of argv",
      "  activate",
      '  if defaultDir is not "" then',
      "    set chosenFile to choose file name with prompt promptText default name defaultName default location (POSIX file defaultDir)",
      "  else",
      "    set chosenFile to choose file name with prompt promptText default name defaultName",
      "  end if",
      "  return POSIX path of chosenFile",
      "end run",
    ].join("\n");
    return new Promise((resolve, reject) => {
      execFile(
        "osascript",
        ["-e", script, "--", safeName, defaultDir, prompt],
        { maxBuffer: 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            const errText = `${stderr || ""} ${err.message || ""}`;
            if (errText.includes("-128") || errText.toLowerCase().includes("user canceled")) {
              resolve({ canceled: true });
              return;
            }
            reject(new Error((stderr || err.message || "Could not open Finder save dialog").trim()));
            return;
          }
          let chosenPath = String(stdout || "").trim();
          if (!chosenPath) {
            resolve({ canceled: true });
            return;
          }
          const wantedExt = path.extname(safeName);
          if (wantedExt && !path.extname(chosenPath)) {
            chosenPath += wantedExt;
          }
          resolve({ canceled: false, path: chosenPath });
        },
      );
    });
  }

  // Non-macOS fallback: save into remembered folder with non-colliding filename
  const ext = path.extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;
  let candidate = path.join(defaultDir, safeName);
  let suffix = 1;
  while (fs.existsSync(candidate) && suffix < 1000) {
    candidate = path.join(defaultDir, `${stem}-${suffix}${ext}`);
    suffix += 1;
  }
  return Promise.resolve({ canceled: false, path: candidate });
}

function cleanupSaveSession(id) {
  const s = activeSaves.get(id);
  if (!s) return;
  activeSaves.delete(id);
  try {
    if (s.fd !== null) fs.closeSync(s.fd);
  } catch {
    // ignore close error
  }
  s.fd = null;
  try {
    if (s.tmpPath && fs.existsSync(s.tmpPath)) fs.unlinkSync(s.tmpPath);
  } catch {
    // ignore temp unlink error
  }
}

function revealPathInOs(targetPath) {
  if (!targetPath || typeof targetPath !== "string" || !fs.existsSync(targetPath)) {
    return Promise.reject(new Error("Saved file no longer exists at that location."));
  }
  const { execFile } = require("node:child_process");
  let cmd = "open";
  let args = ["-R", targetPath];
  if (process.platform === "win32") {
    cmd = "explorer";
    args = [`/select,${targetPath}`];
  } else if (process.platform !== "darwin") {
    cmd = "xdg-open";
    args = [path.dirname(targetPath)];
  }
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err) => {
      if (err) {
        reject(new Error(err.message || "Could not reveal file."));
        return;
      }
      resolve();
    });
  });
}

onCommand(async (msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.cmd === "start") {
    await firehose.start(msg.relay, msg.viewer);
  } else if (msg.cmd === "pair") {
    await firehose.pair(msg.relay);
  } else if (msg.cmd === "unpair") {
    firehose.unpair();
  } else if (msg.cmd === "clearCache") {
    firehose.clearDirectoryCache();
    emit({ type: "cacheCleared" });
  } else if (msg.cmd === "setBotPubkeys") {
    firehose.setBotPubkeys(msg.pubkeys);
  } else if (msg.cmd === "cancelQuery" && typeof msg.id === "string") {
    firehose.cancelQuery(msg.id);
  } else if (msg.cmd === "saveFilePick" && typeof msg.id === "string") {
    try {
      const picked = await pickSaveDestination(msg.filename, msg.prompt);
      if (picked.canceled) {
        emit({ type: "saveFilePickResult", id: msg.id, canceled: true });
      } else {
        emit({ type: "saveFilePickResult", id: msg.id, canceled: false, path: picked.path });
      }
    } catch (e) {
      emit({
        type: "saveFilePickError",
        id: msg.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  } else if (msg.cmd === "saveFileStart" && typeof msg.id === "string") {
    try {
      const finalPath = typeof msg.path === "string" ? msg.path : "";
      if (!finalPath) throw new Error("Missing destination file path.");
      const dir = path.dirname(finalPath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = path.join(dir, `.${path.basename(finalPath)}.bv-tmp-${process.pid}-${Date.now()}-${++saveTmpSeq}`);
      const fd = fs.openSync(tmpPath, "w");
      activeSaves.set(msg.id, {
        fd,
        tmpPath,
        finalPath,
        startedAt: typeof msg.startedAt === "number" && Number.isFinite(msg.startedAt) ? msg.startedAt : null,
        endedAt: typeof msg.endedAt === "number" && Number.isFinite(msg.endedAt) ? msg.endedAt : null,
      });
      emit({ type: "saveFileAck", id: msg.id });
    } catch (e) {
      cleanupSaveSession(msg.id);
      emit({
        type: "saveFileError",
        id: msg.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  } else if (msg.cmd === "saveFileChunk" && typeof msg.id === "string") {
    const s = activeSaves.get(msg.id);
    if (!s || s.fd === null) {
      emit({ type: "saveFileError", id: msg.id, error: "No active save session." });
      return;
    }
    try {
      const buf = Buffer.from(String(msg.b64 || ""), "base64");
      let offset = 0;
      while (offset < buf.length) {
        const written = fs.writeSync(s.fd, buf, offset, buf.length - offset);
        if (written <= 0) throw new Error("Short file write.");
        offset += written;
      }
      emit({ type: "saveFileAck", id: msg.id });
    } catch (e) {
      cleanupSaveSession(msg.id);
      emit({
        type: "saveFileError",
        id: msg.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  } else if (msg.cmd === "saveFileFinish" && typeof msg.id === "string") {
    const s = activeSaves.get(msg.id);
    if (!s || s.fd === null) {
      emit({ type: "saveFileError", id: msg.id, error: "No active save session." });
      return;
    }
    activeSaves.delete(msg.id);
    try {
      fs.closeSync(s.fd);
      s.fd = null;
      if (s.endedAt !== null) {
        const mtime = new Date(s.endedAt);
        const atime = new Date(s.startedAt !== null ? s.startedAt : s.endedAt);
        try {
          fs.utimesSync(s.tmpPath, atime, mtime);
        } catch {
          // ignore filesystem timestamp restrictions
        }
      }
      fs.renameSync(s.tmpPath, s.finalPath);
      const dir = path.dirname(s.finalPath);
      saveLastSaveDir(dir);
      emit({
        type: "saveFileDone",
        id: msg.id,
        path: s.finalPath,
        dir,
        name: path.basename(s.finalPath),
      });
    } catch (e) {
      try {
        if (s.fd !== null) fs.closeSync(s.fd);
      } catch {
        // ignore
      }
      try {
        if (s.tmpPath && fs.existsSync(s.tmpPath)) fs.unlinkSync(s.tmpPath);
      } catch {
        // ignore
      }
      emit({
        type: "saveFileError",
        id: msg.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  } else if (msg.cmd === "saveFileAbort" && typeof msg.id === "string") {
    cleanupSaveSession(msg.id);
    emit({ type: "saveFileAck", id: msg.id });
  } else if (msg.cmd === "revealFile" && typeof msg.id === "string") {
    try {
      await revealPathInOs(msg.path);
      emit({ type: "revealFileResult", id: msg.id, ok: true });
    } catch (e) {
      emit({
        type: "revealFileError",
        id: msg.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  } else if (msg.cmd === "query") {
    const id = msg.id;
    try {
      if (msg.stream === true) {
        await firehose.query(msg.filter || {}, {
          max: msg.max,
          timeoutMs: msg.timeoutMs,
          queryId: id,
          projection: msg.projection,
          onPage: (events) => emit({ type: "queryPage", id, events }),
        });
        emit({ type: "queryDone", id });
      } else {
        const events = await firehose.query(msg.filter || {}, {
          max: msg.max,
          timeoutMs: msg.timeoutMs,
          queryId: id,
          projection: msg.projection,
        });
        emit({ type: "queryResult", id, events });
      }
    } catch (e) {
      emit({ type: "queryError", id, error: e instanceof Error ? e.message : String(e) });
    }
  } else if (msg.cmd === "aggregateDays") {
    const id = msg.id;
    try {
      await firehose.aggregateDays({
        queryId: id,
        days: msg.days,
        salt: typeof msg.salt === "string" ? msg.salt : "",
        botPubkeys: Array.isArray(msg.botPubkeys) ? msg.botPubkeys : null,
        timeoutMs: typeof msg.timeoutMs === "number" ? msg.timeoutMs : 15_000,
      });
      emit({ type: "aggregateDone", id });
    } catch (e) {
      emit({ type: "aggregateError", id, error: e instanceof Error ? e.message : String(e) });
    }
  }
});

// Wait for the host to send `{ cmd: "start", relay }` with the active community's relay URL.
