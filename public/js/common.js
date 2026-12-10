/* Tiện ích dùng chung cho app DM và app người chơi */
const G = {};
window.G = G;

G.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
G.nl = (s) => G.esc(s).replace(/\n/g, "<br>");
G.fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("vi-VN"));
G.signed = (n) => (n > 0 ? "+" : "") + G.fmt(n);
G.$ = (sel, root = document) => root.querySelector(sel);
G.$$ = (sel, root = document) => [...root.querySelectorAll(sel)];

G.store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* bỏ qua */ } },
};

G.toast = (msg, type = "") => {
  let box = document.getElementById("toast");
  if (!box) { box = document.createElement("div"); box.id = "toast"; document.body.appendChild(box); }
  const el = document.createElement("div");
  el.className = "toast " + type;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), type === "err" ? 4200 : 2600);
};

G.api = async (path, body) => {
  const res = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, error: "Lỗi máy chủ." }));
  if (!data.ok) throw new Error(data.error || "Có lỗi xảy ra.");
  return data;
};

G.loadContent = async () => {
  const res = await fetch("/content.json");
  const C = await res.json();
  C.charMap = Object.fromEntries(C.characters.map((c) => [c.id, c]));
  C.roleMap = Object.fromEntries(C.roles.map((r) => [r.id, r]));
  C.stageMap = Object.fromEntries(C.stages.map((s) => [s.id, s]));
  C.adMap = Object.fromEntries(C.ads.map((a) => [a.code, a]));
  C.playMap = Object.fromEntries(C.plays.map((p) => [p.id, p]));
  C.rumorMap = Object.fromEntries(C.rumors.map((r) => [r.id, r]));
  G.C = C;
  return C;
};

G.avatarSrc = (cid) => `img/avatars/${G.C.charMap[cid].startRole}.jpg`;
G.avatar = (cid, { size = "", online = null, tag = true } = {}) => {
  const c = G.C.charMap[cid];
  return `<div class="av ${size}"><img src="${G.avatarSrc(cid)}" alt="">${tag ? `<span class="tag">${G.esc(c.short)}</span>` : ""}${online == null ? "" : `<span class="dot ${online ? "on" : ""}"></span>`}</div>`;
};
G.roleName = (rid) => G.C.roleMap[rid]?.name || rid;
G.charName = (cid) => (cid === "director" ? "Đạo diễn" : G.C.charMap[cid]?.name || cid);

G.timeAgo = (t, serverNow) => {
  const s = Math.max(0, Math.round((serverNow || Date.now() / 1000) - t));
  if (s < 60) return "vừa xong";
  if (s < 3600) return Math.floor(s / 60) + " phút trước";
  return Math.floor(s / 3600) + " giờ trước";
};

/* ---------- Kết nối thời gian thực, tự nối lại ---------- */
G.Conn = class {
  constructor(params, { onState, onFatal, onKicked, onStatus }) {
    this.params = params; this.onState = onState; this.onFatal = onFatal || ((message) => G.toast(message, "err")); this.onKicked = onKicked || (() => {});
    this.onStatus = onStatus || (() => {});
    this.pending = new Map(); this.seq = 0; this.retry = 0; this.closed = false; this.offset = 0;
    this.open();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible" || this.closed) return;
      if (this.channel) this.refresh(); else this.open();
    });
    // Nhịp tim: báo server máy này còn online và gia hạn JWT realtime (hết hạn sau 5 phút).
    this.beat = setInterval(() => {
      if (!this.closed && this.channel && document.visibilityState === "visible") this.refresh();
    }, 20000);
  }
  open() {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.onStatus(false);
    this.closed = false;
    if (!window.supabase?.createClient) {
      this.closed = true;
      this.onFatal("Chưa tải được thư viện kết nối realtime.");
      return;
    }
    const url = document.querySelector('meta[name="supabase-url"]')?.content;
    const key = document.querySelector('meta[name="supabase-anon-key"]')?.content;
    if (!url || !key) {
      this.closed = true;
      this.onFatal("Chưa cấu hình Supabase cho ứng dụng.");
      return;
    }
    this.client ||= window.supabase.createClient(url, key);
    this.refresh();
  }
  async refresh() {
    if (this.closed) return;
    try {
      const q = new URLSearchParams({ token: this.params.token });
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.params.code)}/state?${q}`, { cache: "no-store" });
      const data = await res.json();
      if (!data.ok) {
        this.closed = true;
        if (res.status === 401 || res.status === 404) this.onFatal(this.params.as === "player" ? "relogin" : data.error);
        else this.onFatal(data.error || "Không tải được phòng.");
        return;
      }
      if (!data.realtimeToken) { this.closed = true; this.onFatal("Không được cấp quyền realtime."); return; }
      await this.client.realtime.setAuth(data.realtimeToken);
      this.offset = data.view.serverNow - Date.now() / 1000;
      if (this.params.as === "player") this.params.charId ||= data.view.me;
      this.onState(data.view);
      if (!this.channel) {
        this.channel = this.client.channel(`room:${this.params.code}:${this.params.token}`, { config: { private: true } });
        this.channel.on("broadcast", { event: "state" }, () => this.refresh());
        this.channel.subscribe((status) => {
          if (status === "SUBSCRIBED") { this.retry = 0; this.onStatus(true); }
          else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
            this.onStatus(false);
            const failedChannel = this.channel;
            this.channel = null;
            if (failedChannel) this.client?.removeChannel(failedChannel);
            if (!this.closed) this.timer = setTimeout(() => this.open(), Math.min(8000, 600 * 2 ** this.retry++));
          }
        });
        return;
      }
      this.onStatus(true);
    } catch {
      this.onStatus(false);
      if (!this.closed) this.timer = setTimeout(() => this.refresh(), Math.min(8000, 600 * 2 ** this.retry++));
    }
  }
  now() { return Date.now() / 1000 + this.offset; }
  async act(name, args = {}) {
    if (this.closed) throw new Error("Đang mất kết nối, đợi chút rồi thử lại.");
    const id = ++this.seq;
    const res = await fetch(`/api/rooms/${encodeURIComponent(this.params.code)}/action`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.params.token}` },
      body: JSON.stringify({ id, name, args }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "Thao tác thất bại.");
    if (data.view) { this.offset = data.view.serverNow - Date.now() / 1000; this.onState(data.view); }
    return data;
  }
  close() { this.closed = true; clearTimeout(this.timer); clearInterval(this.beat);this.channel && this.client?.removeChannel(this.channel); }
};

/* Gọi act và hiện lỗi bằng toast */
G.run = async (conn, name, args, okMsg) => {
  try { await conn.act(name, args); if (okMsg) G.toast(okMsg, "ok"); return true; }
  catch (e) { G.toast(e.message, "err"); return false; }
};

/* Render an toàn: hoãn khi người dùng đang gõ hoặc đang xem video */
G.makeRenderer = (root, fn) => {
  let pending = false;
  const busy = () => {
    const a = document.activeElement;
    if (a && root.contains(a) && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT")) return true;
    return G.$$("video", root).some((v) => !v.paused && !v.ended);
  };
  const render = (force) => {
    if (!force && busy()) { pending = true; return; }
    pending = false;
    const y = window.scrollY;
    const keep = {};
    G.$$("[data-keep]", root).forEach((el) => { keep[el.dataset.keep] = el.scrollTop; });
    root.innerHTML = fn();
    G.$$("[data-keep]", root).forEach((el) => { if (keep[el.dataset.keep] != null) el.scrollTop = keep[el.dataset.keep]; });
    window.scrollTo(0, y);
  };
  root.addEventListener("focusout", () => setTimeout(() => pending && render(), 50));
  root.addEventListener("pause", () => pending && render(), true);
  root.addEventListener("ended", () => pending && render(), true);
  return render;
};

G.confirmBox = (title, text, okLabel = "Đồng ý", danger = false) => new Promise((resolve) => {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal"><h3 class="but" style="font-size:22px;color:var(--son)">${G.esc(title)}</h3>
    <p>${G.nl(text)}</p><div class="row"><button class="btn ghost grow" data-x="0">Hủy</button>
    <button class="btn grow ${danger ? "" : "green"}" data-x="1">${G.esc(okLabel)}</button></div></div>`;
  bg.addEventListener("click", (e) => {
    const x = e.target.closest("[data-x]");
    if (x || e.target === bg) { bg.remove(); resolve(x?.dataset.x === "1"); }
  });
  document.body.appendChild(bg);
});

G.qr = (el, text, size = 180) => {
  if (!el) return;
  el.innerHTML = "";
  if (window.QRCode) {
    new window.QRCode(el, { text, width: size, height: size, colorDark: "#2A1A12", colorLight: "#FFFAF0", correctLevel: window.QRCode.CorrectLevel.M });
  } else {
    el.innerHTML = `<div class="small muted">(Không tải được thư viện QR — dùng đường link)</div>`;
  }
};

G.ICONS = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>',
  msg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
  post: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  me: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  script: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h12l4 4v12H4z"/><path d="M8 10h8M8 14h8M8 18h5"/></svg>',
  ctrl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  fans: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/></svg>',
  music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  room: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></svg>',
  heart: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 21l-8.8-8.6a5.5 5.5 0 0 1 7.8-7.8L12 5.7l1-1.1a5.5 5.5 0 0 1 7.8 7.8z"/></svg>',
  heartO: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21l-8.8-8.6a5.5 5.5 0 0 1 7.8-7.8L12 5.7l1-1.1a5.5 5.5 0 0 1 7.8 7.8z"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M15 18l-6-6 6-6"/></svg>',
};
