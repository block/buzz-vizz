// Bundled Node firehose worker for Buzz Vizz (zero external dependencies; uses Node's built-in WebSocket + fetch).
// Executed by the SHA-256 verified stdin bootstrap; receives `onCommand(fn)` and `emit(obj)` from the bootstrap.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const PROVIDERS_DIR = path.join(os.homedir(), ".buzz-foundation", "credential-providers");
const STORE_DIR = path.join(os.homedir(), ".buzz-vizz");
const STORE_PATH = path.join(STORE_DIR, "pairing.json");
const CHANNELS_CACHE_PATH = path.join(STORE_DIR, "channels-cache.json");
const CLIENT_NAME = "Buzz Vizz";

const LIVE_CHANNEL_KINDS = [
  // Chat, threads, reactions, deletions, file metadata, reports
  9, 7, 5, 1111, 1063, 1984,
  // Ephemeral channel signals (typing, huddle reaction bursts)
  20002, 24810,
  // NIP-29 membership, moderation, solo roles & channel state
  9000, 9001, 9002, 9005, 9007, 9008, 9009, 9021, 9022,
  9040, 9041, 9042, 9043, 9044, 9050,
  39003, 39005, 39008, 39009,
  // Stream v2, edits, pins, bookmarks, scheduled, reminders, diffs, system, canvas, pin list
  40002, 40003, 40004, 40005, 40006, 40007, 40008, 40010, 40011, 40099, 40100, 30623,
  // DM lifecycle
  41001, 41010, 41011, 41012,
  // Agent jobs
  43001, 43002, 43003, 43004, 43005, 43006,
  // Forum & NIP-AR artifacts (+ removal)
  45001, 45002, 45003, 45010, 45011,
  // Workflows
  30620, 46001, 46002, 46003, 46004, 46005, 46006, 46007,
  46010, 46011, 46012, 46020, 46030, 46031,
  // Audit & huddles
  48001, 48100, 48101, 48102, 48103, 48104, 48106,
  // NIP-34 Git & multi-repo projects
  1617, 1618, 1619, 1621, 1630, 1631, 1632, 1633, 30617, 30618, 30621,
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

const nowSec = () => Math.floor(Date.now() / 1000);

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
    this.channelsLastSync = 0;
    this.seen = new Set();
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
      this.channelsLastSync = 0;
      this.seen.clear();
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
    this.channelsLastSync = 0;
    this.seen.clear();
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

  async query(filter, { max = PAGE, timeoutMs = 25_000, queryId = null } = {}) {
    if (this.status !== "live") throw new Error(`Firehose not live (${this.status})`);
    const out = new Map();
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
      while (out.size < hardMax) {
        if (cancelledReason) throw new Error(cancelledReason);
        const remaining = hardMax - out.size;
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
            onEvent: (e) => events.push(trimEventForIpc(e)),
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
        for (const e of got) {
          if (e.created_at < oldest) oldest = e.created_at;
          if (!out.has(e.id)) {
            out.set(e.id, e);
            fresh++;
          }
        }
        if (got.length < pageFilter.limit || fresh === 0 || !Number.isFinite(oldest) || out.size >= hardMax) break;
        until = oldest === until ? oldest - 1 : oldest;
        if (filter.since !== undefined && until < filter.since) break;
      }
      return [...out.values()].sort((a, b) => b.created_at - a.created_at);
    } finally {
      cancelCurrentPage = null;
      if (queryId) this.activeQueries.delete(queryId);
    }
  }

  async afterAuth() {
    const seeded = this.loadCachedDirectory();
    if (seeded && this.channels.size > 0) {
      // Subscribe immediately from local channel cache (<100ms), then refresh incrementally.
      this.goLive();
      this.setStatus("live");
      try {
        await this.loadDirectory(Math.max(0, this.channelsLastSync - 60));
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
      };
      fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(CHANNELS_CACHE_PATH, JSON.stringify(existing), { mode: 0o600 });
    } catch {}
  }

  clearDirectoryCache() {
    this.channelsLastSync = 0;
    try {
      fs.rmSync(CHANNELS_CACHE_PATH, { force: true });
    } catch {}
  }

  ingestChannel(ev) {
    const d = ev.tags.find((t) => t[0] === "d")?.[1];
    if (!d || this.channels.has(d)) return false;
    this.channels.add(d);
    return true;
  }

  async loadDirectory(sinceSec = 0) {
    let until;
    let maxCreated = this.channelsLastSync;
    const newlyAdded = [];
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
        if (this.ingestChannel(e)) {
          const d = e.tags.find((t) => t[0] === "d")?.[1];
          if (d) newlyAdded.push(d);
        }
      }
      if (evs.length < PAGE) break;
      const oldest = Math.min(...evs.map((e) => e.created_at));
      until = oldest === until ? oldest - 1 : oldest;
    }
    this.channelsLastSync = Math.max(maxCreated, nowSec());
    this.saveCachedDirectory();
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

  onLive(e) {
    if (this.seen.has(e.id)) return;
    this.seen.add(e.id);
    if (this.seen.size > 50_000) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    if (e.kind === 39000 && this.ingestChannel(e)) {
      const d = e.tags.find((t) => t[0] === "d")?.[1];
      if (d) {
        this.subscribe("live-ch", [{ kinds: LIVE_CHANNEL_KINDS, "#h": [d], since: nowSec() }], {
          onEvent: (ev) => this.onLive(ev),
        });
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
  } else if (msg.cmd === "cancelQuery" && typeof msg.id === "string") {
    firehose.cancelQuery(msg.id);
  } else if (msg.cmd === "query") {
    const id = msg.id;
    try {
      const events = await firehose.query(msg.filter || {}, {
        max: msg.max,
        timeoutMs: msg.timeoutMs,
        queryId: id,
      });
      emit({ type: "queryResult", id, events });
    } catch (e) {
      emit({ type: "queryError", id, error: e instanceof Error ? e.message : String(e) });
    }
  }
});

// Wait for the host to send `{ cmd: "start", relay }` with the active community's relay URL.
