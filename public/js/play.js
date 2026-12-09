/* App người chơi — 《Gánh hát ô hợp》 */
(() => {
  const { esc, nl, fmt, store, toast } = G;
  const SKEY = "ghoh.player.sessions";
  const app = document.getElementById("app");
  const params = new URLSearchParams(location.search);

  const S = {
    screen: "loading",       // code | pick | live
    code: params.get("room") || "",
    preChar: params.get("c"),
    room: null,              // dữ liệu công khai khi chọn vai
    sel: null,
    conn: null, view: null, online: true,
    tab: "home", thread: null,
    seenDrafts: new Set(store.get("ghoh.seenDrafts", [])),
    modal: null,             // composer | ad | ugc | swapinfo
    ugcPhoto: 0, ugcName: null, ugcSlogan: null,
    stars: 5,
  };
  if (params.get("ad")) store.set("ghoh.pendingAd", params.get("ad").toUpperCase());

  const sessions = () => store.get(SKEY, {});
  const saveSession = (code, token, charId) => { const s = sessions(); s[code] = { token, charId, t: Date.now() }; store.set(SKEY, s); store.set("ghoh.player.last", code); };
  const dropSession = (code) => { const s = sessions(); delete s[code]; store.set(SKEY, s); };

  const render = G.makeRenderer(app, view);
  const C = () => G.C;
  const me = () => S.view?.me;
  const P = (cid) => S.view?.players.find((p) => p.id === cid);

  /* ================================================================ khởi động */
  async function boot() {
    await G.loadContent();
    const last = store.get("ghoh.player.last");
    const code = S.code || last;
    const sess = code && sessions()[code];
    if (sess && (!S.code || S.code === code)) { S.code = code; connect(sess); }
    else if (S.code) await openRoom(S.code);
    else { S.screen = "code"; render(true); }
  }

  async function openRoom(code) {
    try {
      const r = await G.api(`/api/rooms/${encodeURIComponent(code)}`);
      S.code = r.code; S.room = r; S.screen = "pick";
      const sess = sessions()[r.code];
      S.sel = sess?.charId || (S.preChar && C().charMap[S.preChar] ? S.preChar : null);
      render(true);
    } catch (e) { toast(e.message, "err"); S.screen = "code"; render(true); }
  }

  async function join(charId) {
    const sess = sessions()[S.code];
    try {
      const r = await G.api(`/api/rooms/${S.code}/join`, { charId, token: sess?.charId === charId ? sess.token : (sess?.token || null) });
      saveSession(S.code, r.token, charId);
      connect({ token: r.token, charId });
    } catch (e) {
      toast(e.message, "err");
      openRoom(S.code);
    }
  }

  function connect(sess) {
    S.screen = "live"; S.view = null; render(true);
    S.conn && S.conn.close();
    S.conn = new G.Conn({ as: "player", code: S.code, token: sess.token }, {
      onState: (v) => { const first = !S.view; S.view = v; afterState(first); render(); },
      onStatus: (ok) => { S.online = ok; drawConn(); },
      onFatal: (err) => {
        if (err === "relogin") { dropSession(S.code); toast("Phiên đăng nhập đã hết, chọn lại nhân vật của bạn nhé."); openRoom(S.code); }
        else { toast(err, "err"); dropSession(S.code); S.screen = "code"; render(true); }
      },
      onKicked: () => { dropSession(S.code); toast("Đạo diễn đã giải phóng nhân vật trên máy này.", "err"); openRoom(S.code); },
    });
  }

  function drawConn() {
    let bar = document.getElementById("connbar");
    if (S.online || S.screen !== "live") { bar && bar.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.id = "connbar"; bar.className = "conn-bar"; document.body.appendChild(bar); }
    bar.textContent = "Mất kết nối — đang kết nối lại…";
  }

  function afterState(first) {
    const v = S.view;
    // tự nhận quảng cáo nếu quét QR thẻ trước đó
    const pend = store.get("ghoh.pendingAd");
    if (pend && v.games.g5 && !v.games.g5.confirmed) {
      store.set("ghoh.pendingAd", null);
      G.run(S.conn, "claim_ad", { code: pend }, "Đã nhận quảng cáo " + pend);
    }
    // tự mở khung đăng bài khi có sự kiện mới
    const fresh = (v.drafts || []).find((d) => !S.seenDrafts.has(d.id));
    if (fresh && !S.modal && !activeSwap()) { S.modal = "composer"; S.draftId = fresh.id; }
    if (first && v.social && S.tab === "home") window.scrollTo(0, 0);
  }

  function activeSwap() {
    const g = S.view?.games || {};
    return [g.swap2, g.swap1].find((x) => x && !x.done) || null;
  }

  /* ================================================================ màn hình */
  function view() {
    if (S.screen === "loading" || (S.screen === "live" && !S.view)) return `<div class="spin"></div>`;
    if (S.screen === "code") return codeScreen();
    if (S.screen === "pick") return pickScreen();
    const v = S.view;
    if (v.closed) return closedScreen();
    if (!v.social) return lobbyScreen();
    return shell();
  }

  function header(extra = "") {
    return `<div class="topbar"><div class="in p-head">
      <div class="brand"><img src="img/logo-red.png" alt="草台班子"><span class="t">Gánh hát ô hợp</span></div>
      <div class="code">${extra}</div></div></div>`;
  }

  function codeScreen() {
    return `${header()}<div class="wrap stack">
      <div class="hero"><img src="img/poster.jpg" alt=""><div class="cap"><div class="t">Đại hí sắp khai màn</div>
      <div class="small">Nhập mã phòng do DM cung cấp để vào đoàn.</div></div></div>
      <div class="card stack">
        <label class="lbl" for="code">Mã phòng</label>
        <input id="code" class="field code-input" inputmode="numeric" maxlength="8" placeholder="••••••••" value="${esc(S.code)}" autocomplete="off">
        <button class="btn block" data-a="enter">Vào phòng</button>
      </div>
      ${Object.keys(sessions()).length ? `<div class="card"><div class="lbl">Phòng đã vào trên máy này</div>
        ${Object.entries(sessions()).sort((a, b) => b[1].t - a[1].t).slice(0, 4).map(([code, s]) => `
          <div class="row" style="padding:6px 0">${G.avatar(s.charId, { size: "sm", tag: false })}
          <div class="grow"><b>${esc(G.charName(s.charId))}</b><div class="tiny muted">Phòng ${esc(code)}</div></div>
          <button class="btn sm" data-a="resume" data-code="${esc(code)}">Vào lại</button></div>`).join("")}
      </div>` : ""}
    </div>`;
  }

  function pickScreen() {
    const r = S.room;
    const mine = sessions()[S.code]?.charId;
    const cards = C().characters.map((c) => {
      const p = r.players.find((x) => x.id === c.id);
      const role = C().roleMap[p.role] || C().roleMap[c.startRole];
      let st = `<span class="stamp green">Trống</span>`;
      let busy = false;
      if (mine === c.id) st = `<span class="stamp">Của bạn</span>`;
      else if (p.online) { st = `<span class="stamp gray">Đang chơi</span>`; busy = true; }
      else if (p.joined) st = `<span class="stamp line">Vào lại</span>`;
      return `<button class="role-card ${busy ? "busy" : ""} ${S.sel === c.id ? "sel" : ""}" data-a="sel" data-c="${c.id}">
        <img src="img/roles/${c.startRole}.jpg" alt=""><span class="st">${st}</span>
        <div class="meta"><div class="rn">${esc(C().roleMap[c.startRole].name)}</div><div class="cn">${esc(c.name)}</div>
        ${p.joined && role.id !== c.startRole ? `<div class="tiny muted">Đang đóng: ${esc(role.name)}</div>` : ""}</div></button>`;
    }).join("");
    const sel = S.sel && C().charMap[S.sel];
    return `${header(`Phòng<br><b style="color:var(--muc);font-size:16px">${esc(S.code)}</b>`)}<div class="wrap">
      <h2 class="but" style="font-size:28px;color:var(--son)">Chọn nhân vật của bạn</h2>
      <p class="small muted" style="margin-top:4px">Ba nam · ba nữ. Lỡ thoát ra? Chọn lại đúng nhân vật cũ là vào tiếp, dữ liệu vẫn còn nguyên.</p>
      <div class="role-grid">${cards}</div>
      ${sel ? `<div class="card stack" style="margin-top:14px">
        <div class="row">${G.avatar(sel.id, { size: "lg" })}<div class="grow"><div class="but" style="font-size:24px;color:var(--son)">${esc(C().roleMap[sel.startRole].name)}</div>
        <div><b>${esc(sel.name)}</b></div></div></div>
        <p class="small" style="margin:0">${esc(C().roleMap[sel.startRole].pitch)}</p>
        <button class="btn block" data-a="join">Vào vai ${esc(C().roleMap[sel.startRole].name)}</button></div>` : ""}
      <div class="center" style="margin:16px 0"><button class="btn ghost sm" data-a="other">Nhập mã phòng khác</button></div>
    </div>`;
  }

  function lobbyScreen() {
    const v = S.view, c = C().charMap[me()], role = C().roleMap[P(me()).role];
    return `${header(`Phòng<br><b style="color:var(--muc);font-size:16px">${esc(v.code)}</b>`)}<div class="wrap stack">
      <div class="lobby-poster"><img src="img/roles/${role.id}.jpg" alt=""></div>
      <div class="card center stack">
        <div class="small muted">Vai của bạn</div>
        <div class="but" style="font-size:34px;color:var(--son);line-height:1">${esc(role.name)}</div>
        <div><b>${esc(c.name)}</b></div>
        <p class="small" style="margin:0">${esc(role.pitch)}</p>
      </div>
      <div class="card center">
        <div class="but" style="font-size:22px">Huyện nha Tiêu Dao</div>
        <div class="waiting"><i></i><i></i><i></i></div>
        <div class="small muted">Đọc kịch bản và nhập vai thật tốt! Màn hình này sẽ tự cập nhật khi tới lúc.</div>
        <div class="fan-strip" style="justify-content:center;margin-top:12px">${v.players.map((p) => `<div class="fan-chip ${p.joined ? "" : "off"}">${G.avatar(p.id, { online: p.online })}</div>`).join("")}</div>
      </div>
      <div class="center"><button class="btn ghost sm" data-a="logout">Đổi nhân vật / thoát trên máy này</button></div>
    </div>`;
  }

  function shell() {
    const v = S.view;
    const unread = (v.messages || []).filter((m) => !m.read).length;
    const drafts = (v.drafts || []).length;
    const tabs = [["home", "Trang chủ", G.ICONS.home, 0], ["msg", "Tin nhắn", G.ICONS.msg, unread], ["post", "Đăng bài", G.ICONS.post, drafts], ["me", "Của tôi", G.ICONS.me, 0]];
    let body = "";
    if (S.tab === "home") body = homeTab();
    else if (S.tab === "msg") body = S.thread ? threadView() : msgTab();
    else if (S.tab === "post") body = postTab();
    else body = meTab();
    const sw = activeSwap();
    return `${header(`Phòng ${esc(v.code)}<br><b style="color:var(--son);font-size:15px">${fmt(P(me()).fans)} fan</b>`)}
      <div class="wrap has-tabbar">${sw ? swapPanel(sw) : ""}${body}</div>
      <nav class="tabbar">${tabs.map(([id, label, icon, n]) => `<button class="${S.tab === id ? "on" : ""}" data-a="tab" data-tab="${id}">${icon}<span>${label}</span>${n ? `<span class="badge">${n}</span>` : ""}</button>`).join("")}</nav>
      ${modalView()}`;
  }

  /* ---------------------------------------------------------------- Trang chủ */
  function homeTab() {
    const v = S.view;
    const ending = v.opened.includes("ending");
    const feed = [...v.feed].sort((a, b) => b.t - a.t);
    return `<div class="fan-strip">${v.players.map((p) => `<div class="fan-chip ${p.id === me() ? "me" : ""} ${p.joined ? "" : "off"}">
        ${G.avatar(p.id, { online: p.online })}<span class="n">${p.joined ? fmt(p.fans) : "—"}</span></div>`).join("")}</div>
      ${ending ? `<div class="banner" style="margin-bottom:14px"><div class="grow"><div class="but">Trang nhân vật chính</div>
        <div class="small">Tự tạo ảnh kỷ niệm của riêng bạn trong gánh hát ô hợp này.</div></div>
        <button class="btn caramel sm" data-a="ugc">Tạo ngay</button></div>` : ""}
      <div class="card row" style="margin-bottom:14px;padding:12px 14px">
        <div class="grow"><b>Chia sẻ để bạn bè trợ lực</b><div class="tiny muted">Mỗi lượt trợ lực +${C().config.shareBonus} fan · đã có ${v.share}/${C().config.shareMax}</div></div>
        <button class="btn caramel sm" data-a="share" ${v.share >= C().config.shareMax ? "disabled" : ""}>Chia sẻ</button></div>
      ${feed.length ? feed.map(postCard).join("") : `<div class="card center muted">Chưa có bài đăng nào.</div>`}`;
  }

  function postCard(p) {
    const isDir = p.author === "director";
    const liked = p.likes.includes(me());
    const mine = p.author === me();
    const who = isDir ? `<div class="dir-av">${clapper()}</div>` : G.avatar(p.author);
    const role = !isDir && p.role ? `<span class="stamp line">${esc(G.roleName(p.role))}</span>` : `<span class="stamp">Đạo diễn</span>`;
    let media = "";
    if (p.extra?.ads?.length) media = `<div class="ad-grid">${p.extra.ads.map(adCard).join("")}</div>`;
    else if (p.img) media = `<img class="pimg" src="${esc(p.img)}" alt="" loading="lazy">`;
    if (p.extra?.titles?.length) media += `<div class="badges" style="padding:8px 12px 0;justify-content:flex-start">${p.extra.titles.map((t) => `<span class="stamp gold">🏆 ${esc(t)}</span>`).join("")}</div>`;
    return `<article class="post"><div class="ph">${who}<div class="grow"><div class="who">${esc(G.charName(p.author))}</div>
      <div class="row" style="gap:6px">${role}<span class="tiny muted">${G.timeAgo(p.t, S.view.serverNow)}</span></div></div></div>
      ${media}<div class="pc">${caption(p.caption)}</div>
      <div class="pf"><button class="like-btn ${liked ? "on" : ""}" data-a="like" data-id="${p.id}" ${mine ? "disabled" : ""}>${liked ? G.ICONS.heart : G.ICONS.heartO}<span>${p.likes.length}</span></button>
      <span class="tiny muted grow">${p.likes.length ? "Thích bởi " + p.likes.map((x) => esc(x === "director" ? "Đạo diễn" : C().charMap[x]?.short)).join(", ") : mine ? "" : "Like để tặng fan cho bạn diễn!"}</span></div></article>`;
  }
  const caption = (s) => esc(s).replace(/(#[^\s#]+)/g, '<span class="hash">$1</span>');
  const clapper = () => `<svg viewBox="0 0 32 32"><rect x="4" y="12" width="24" height="16" rx="2" fill="#F6EDDC"/><path d="M4 8l23-5 1 6-23 5z" fill="#F6EDDC"/><path d="M9 7l3 5M15 6l3 5M21 4l3 5" stroke="#2A1A12" stroke-width="2.2"/></svg>`;
  const adCard = (code) => { const a = C().adMap[code]; if (!a) return ""; return `<div class="ad-card" style="background:linear-gradient(135deg, ${a.color}, #2A1A12)"><div class="p">${esc(a.product)}</div><div class="b">${esc(a.brand)}</div><div class="s">${esc(a.slogan)}</div></div>`; };

  /* ---------------------------------------------------------------- Tin nhắn */
  function threadMeta(th, msgs) {
    if (th === "director") return { name: "Đạo diễn", av: `<div class="dir-av">${clapper()}</div>` };
    if (th === "fanbot") return { name: "Trợ lý fan nền tảng", av: `<div class="npc-av" style="background:var(--son)">${G.ICONS.fans.replace("<svg", '<svg width="24" height="24"')}</div>` };
    const sender = msgs[0]?.sender || "Hàng xóm";
    const colors = ["#8E6430", "#3A5BA0", "#6B8E23", "#7A6A9A", "#2A7F8F", "#A8321C"];
    const col = colors[[...sender].reduce((a, ch) => a + ch.charCodeAt(0), 0) % colors.length];
    return { name: sender, av: `<div class="npc-av" style="background:${col}">${esc(sender.trim()[0] || "?")}</div>` };
  }

  function threads() {
    const map = new Map();
    for (const m of S.view.messages) { if (!map.has(m.thread)) map.set(m.thread, []); map.get(m.thread).push(m); }
    return [...map.entries()].sort((a, b) => b[1][b[1].length - 1].t - a[1][a[1].length - 1].t);
  }

  function msgTab() {
    const ts = threads();
    const g5 = S.view.games.g5;
    return `${g5 && !g5.confirmed ? `<div class="card row" style="margin-bottom:12px"><div class="grow"><b>Thẻ quảng cáo</b><div class="tiny muted">Đã nhận ${g5.mine.length}/2</div></div><button class="btn sm" data-a="adinput">Nhập mã quảng cáo</button></div>` : ""}
      <div class="card" style="padding:4px 12px">${ts.length ? ts.map(([th, ms]) => {
        const meta = threadMeta(th, ms), last = ms[ms.length - 1], un = ms.filter((m) => !m.read).length;
        return `<div class="thread" data-a="open" data-th="${esc(th)}">${meta.av}<div class="grow"><div class="row"><b class="grow">${esc(meta.name)}</b><span class="tiny muted">${G.timeAgo(last.t, S.view.serverNow)}</span></div>
          <div class="last">${esc(preview(last))}</div></div>${un ? `<span class="badge">${un}</span>` : ""}</div>`;
      }).join("") : `<p class="center muted">Chưa có tin nhắn.</p>`}</div>`;
  }
  const preview = (m) => ({ video: "[Video] ", cast: "[Bảng chọn vai] ", ad: "[Quảng cáo] ", script: "[Kịch bản] " }[m.kind] || "") + (m.text || "");

  function threadView() {
    const ms = S.view.messages.filter((m) => m.thread === S.thread);
    const meta = threadMeta(S.thread, ms);
    return `<div class="row" style="margin-bottom:12px"><button class="icon-btn" data-a="back">${G.ICONS.back}</button>${meta.av}<b class="grow">${esc(meta.name)}</b></div>
      <div class="chat">${ms.map(bubble).join("")}</div>`;
  }

  function bubble(m) {
    const t = `<div class="t">${G.timeAgo(m.t, S.view.serverNow)}</div>`;
    if (m.kind === "fan") return `<div class="bub fan ${m.data.delta < 0 ? "neg" : ""}">${esc(m.text)}${t}</div>`;
    if (m.kind === "video") {
      return `<div class="bub"><b>${esc(m.data.title || m.text)}</b>${m.data.secret ? `<div class="small" style="color:var(--son)">Nội dung: ${esc(m.data.secret)}</div>` : ""}
        <video controls playsinline preload="metadata" src="${esc(m.data.src)}" onerror="this.outerHTML='<div class=vid-miss>Video chưa được cài trên máy chủ. Nhờ DM mở video giúp nhé!</div>'"></video>${t}</div>`;
    }
    if (m.kind === "cast") {
      const sw = activeSwap();
      return `<div class="bub">${nl(m.text)}<table class="cast-table">${C().roles.map((r) => `<tr><td><b>${esc(r.name)}</b></td><td class="up num" style="text-align:right">+${fmt(m.data.bonus[r.id])} fan</td></tr>`).join("")}</table>
        ${sw && sw.round === m.data.round ? `<div class="small" style="margin-top:6px;color:var(--son)">Bảng chọn vai đang mở ở đầu trang.</div>` : ""}${t}</div>`;
    }
    if (m.kind === "ad") return `<div class="bub">${adCard(m.data.code)}<div class="small" style="margin-top:6px">Mã thẻ: <b>${esc(m.data.code)}</b>. Đến vị trí chèn thì nhìn ống kính và đọc thật lố!</div>${t}</div>`;
    if (m.kind === "script") return `<div class="bub" style="max-width:100%"><b>${esc(m.text)}</b><div class="script" style="margin-top:8px">${scriptHtml(m.data.script === "act4full")}</div>${t}</div>`;
    return `<div class="bub">${nl(m.text)}${t}</div>`;
  }

  function scriptHtml(full) {
    const g5 = S.view.games.g5 || {};
    const slots = full ? g5.slots || {} : {};
    return C().act4Script.map((x) => {
      if (x.t === "n") return `<p class="n">${esc(x.x)}</p>`;
      if (x.t === "l") return `<p class="l"><b>${esc(x.who)}:</b> ${esc(x.x)}</p>`;
      const s = slots[String(x.slot)];
      if (!s) return `<span class="slot">[${x.slot}] — chèn quảng cáo</span>`;
      const a = C().adMap[s.code];
      return `<span class="slot ${s.charId === me() ? "mine" : ""}">[${x.slot}] ${esc(a.brand)} — ${esc(C().charMap[s.charId].short)}${s.charId === me() ? " (BẠN)" : ""}<br><span class="small" style="font-weight:500">“${esc(a.slogan)}”</span></span>`;
    }).join("");
  }

  /* ---------------------------------------------------------------- Đăng bài */
  function postTab() {
    const ds = S.view.drafts || [];
    if (!ds.length) return `<div class="card center stack"><div class="but" style="font-size:24px;color:var(--son)">Chưa có sự kiện mới</div>
      <p class="small muted">Khi đoàn phim đến một mốc sự kiện (khai máy, đổi vai, quảng cáo, đóng máy…), bài đăng sẽ xuất hiện ở đây để bạn đăng cho fan xem.</p></div>`;
    return ds.map((d) => `<div class="card stack composer" style="margin-bottom:14px"><div class="lbl">Biên tập bài đăng</div>${draftMedia(d)}<div>${caption(d.caption)}</div>
      <button class="btn caramel block" data-a="publish" data-id="${d.id}">Đăng bài</button></div>`).join("");
  }
  const draftMedia = (d) => (d.extra?.ads?.length ? `<div class="stack">${d.extra.ads.map(adCard).join("")}</div>` : d.img ? `<img src="${esc(d.img)}" alt="">` : "") +
    (d.extra?.titles ? `<div class="badges">${d.extra.titles.map((t) => `<span class="stamp gold">🏆 ${esc(t)}</span>`).join("")}</div>` : "");

  /* ---------------------------------------------------------------- Của tôi */
  function meTab() {
    const v = S.view, c = C().charMap[me()], p = P(me()), role = C().roleMap[p.role];
    const myPosts = v.feed.filter((x) => x.author === me()).sort((a, b) => b.t - a.t);
    const g5 = v.games.g5;
    return `<div class="card profile"><div class="av lg" style="margin-left:auto;margin-right:auto"><img src="${G.avatarSrc(me())}" alt=""><span class="tag">${esc(c.short)}</span></div>
        <div class="but" style="font-size:26px">${esc(c.name)}</div>
        <div class="row" style="justify-content:center;margin:6px 0 12px"><span class="stamp">${esc(role.name)}</span></div>
        <div class="big-fans">${fmt(p.fans)}</div><div class="small muted">fan</div>
        ${p.badges?.length ? `<div class="badges">${p.badges.map((b) => `<span class="stamp gold">🏆 ${esc(b)}</span>`).join("")}</div>` : ""}
      </div>
      ${g5 ? `<div class="sec-title">Quảng cáo của tôi</div><div class="stack">${g5.mine.map(adCard).join("") || `<div class="card small muted">Chưa nhận quảng cáo nào.</div>`}
        ${!g5.confirmed ? `<button class="btn block" data-a="adinput">Nhập mã / quét thẻ quảng cáo</button>` : ""}</div>` : ""}
      <div class="sec-title">Bài đã đăng</div>
      ${myPosts.length ? myPosts.map(postCard).join("") : `<div class="card small muted center">Chưa đăng bài nào.</div>`}
      <div class="center" style="margin:22px 0"><button class="btn ghost sm" data-a="logout">Thoát trên máy này</button>
      <div class="tiny muted" style="margin-top:6px">Thoát xong vẫn vào lại được bằng mã phòng ${esc(v.code)} và chọn đúng nhân vật.</div></div>`;
  }

  /* ---------------------------------------------------------------- Đổi vai */
  function swapPanel(g) {
    const cur = g.order[g.idx];
    const myTurn = cur === me();
    const taken = new Set(Object.values(g.picks));
    const bonus = C().castBonus;
    return `<div class="swap" style="margin-bottom:16px">
      <div class="row"><div class="grow"><div class="but" style="font-size:24px;color:var(--son)">Đổi “nhân vật” lần ${g.round}</div>
      <div class="small">${myTurn ? "<b>Đến lượt bạn chọn!</b>" : `${esc(G.charName(cur))} đang chọn…`}</div></div>
      <div class="timer" data-deadline="${g.deadline}">${secsLeft(g.deadline)}</div></div>
      <div class="order">${g.order.map((cid, i) => `<div class="o ${i === g.idx ? "cur" : ""} ${g.picks[cid] ? "done" : ""}">${G.avatar(cid, { size: "sm" })}
        <span>${g.picks[cid] ? `<b>${esc(G.roleName(g.picks[cid]))}</b>` : `${i + 1}`}</span></div>`).join("")}</div>
      <div class="pick-grid">${C().roles.map((r) => `<button class="pick" data-a="pick" data-r="${r.id}" ${!myTurn || taken.has(r.id) ? "disabled" : ""}>
        <img src="img/roles/${r.id}.jpg" alt=""><div class="nm">${esc(r.name)}</div><div class="bn">+${fmt(bonus[r.id])} fan</div></button>`).join("")}</div>
      <div class="tiny muted" style="margin-top:8px">Người ít fan nhất chọn trước. Hết giờ hệ thống sẽ chọn ngẫu nhiên.</div></div>`;
  }
  const secsLeft = (dl) => (dl ? Math.max(0, Math.ceil(dl - S.conn.now())) + "s" : "");
  setInterval(() => G.$$("[data-deadline]").forEach((el) => { el.textContent = secsLeft(Number(el.dataset.deadline)); }), 500);

  /* ---------------------------------------------------------------- Kết thúc */
  function closedScreen() {
    const fb = S.view.feedback;
    return `${header()}<div class="wrap stack">
      <div class="hero"><img src="img/poster.jpg" alt=""><div class="cap"><div class="t">Đóng máy đại cát!</div><div class="small">Cảm ơn bạn đã cùng đoàn phim 《Gánh hát ô hợp》.</div></div></div>
      <div class="card stack center">
        ${fb ? `<div class="but" style="font-size:24px;color:var(--son)">Cảm ơn đánh giá của bạn!</div><div class="stars">${"★".repeat(fb.stars)}</div>` : `
        <div class="but" style="font-size:24px">Bạn thấy buổi hôm nay thế nào?</div>
        <div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button data-a="star" data-n="${n}" class="${n <= S.stars ? "on" : ""}">★</button>`).join("")}</div>
        <textarea id="fbtext" class="field" rows="3" placeholder="Vài lời gửi DM và đoàn phim…"></textarea>
        <button class="btn block" data-a="feedback">Gửi đánh giá</button>`}
      </div>
      ${S.view.opened.includes("ending") ? `<button class="btn caramel block" data-a="ugc">Tạo ảnh nhân vật chính</button>` : ""}
      <button class="btn ghost block" data-a="logout">Thoát</button>
    </div>${modalView()}`;
  }

  /* ---------------------------------------------------------------- Modal */
  function modalView() {
    if (S.modal === "composer") {
      const d = (S.view.drafts || []).find((x) => x.id === S.draftId);
      if (!d) { S.modal = null; return ""; }
      return `<div class="modal-bg"><div class="modal stack composer"><div class="but" style="font-size:24px;color:var(--son)">Sự kiện mới của đoàn phim!</div>
        ${draftMedia(d)}<div>${caption(d.caption)}</div>
        <div class="row"><button class="btn ghost grow" data-a="later">Để sau</button><button class="btn caramel grow" data-a="publish" data-id="${d.id}">Đăng bài</button></div></div></div>`;
    }
    if (S.modal === "ad") {
      return `<div class="modal-bg" data-a="closeModal"><div class="modal stack" data-stop="1"><div class="but" style="font-size:24px;color:var(--son)">Nhập mã quảng cáo</div>
        <p class="small muted" style="margin:0">Quét QR trên thẻ bằng camera điện thoại, hoặc gõ mã in trên thẻ (vd. QC07 hoặc 7).</p>
        <input id="adcode" class="field code-input" style="letter-spacing:4px" maxlength="5" placeholder="QC01" autocomplete="off">
        <div class="row"><button class="btn ghost grow" data-a="closeModal">Đóng</button><button class="btn grow" data-a="claimad">Nhận quảng cáo</button></div></div></div>`;
    }
    if (S.modal === "ugc") return ugcView();
    return "";
  }

  /* ---------------------------------------------------------------- UGC vĩ thanh */
  function ugcPhotos() {
    const v = S.view, p = P(me());
    const roles = [C().charMap[me()].startRole, v.games.swap1?.picks?.[me()], v.games.swap2?.picks?.[me()], p.role].filter(Boolean);
    const imgs = [...new Set(roles)].map((r) => `img/roles/${r}.jpg`);
    imgs.push("img/poster.jpg");
    return imgs;
  }
  function ugcView() {
    const u = S.view.ugc || {};
    if (S.ugcName == null) S.ugcName = u.name || C().charMap[me()].name;
    if (S.ugcSlogan == null) S.ugcSlogan = u.slogan || "Dũng khí trở thành nhân vật chính";
    setTimeout(drawUgc, 0);
    return `<div class="modal-bg"><div class="modal stack"><div class="but" style="font-size:24px;color:var(--son)">Trang nhân vật chính</div>
      <canvas id="ugc" class="ugc-prev" width="900" height="1400"></canvas>
      <div class="ugc-nav"><button class="btn ghost sm" data-a="uprev">◀ Ảnh trước</button><span class="small muted">${S.ugcPhoto % ugcPhotos().length + 1}/${ugcPhotos().length}</span><button class="btn ghost sm" data-a="unext">Ảnh sau ▶</button></div>
      <label class="lbl">Tên</label><input id="uname" data-live="1" class="field" maxlength="40" value="${esc(S.ugcName)}">
      <label class="lbl"># Câu khẩu hiệu</label><input id="uslogan" data-live="1" class="field" maxlength="80" value="${esc(S.ugcSlogan)}">
      <div class="row"><button class="btn ghost grow" data-a="closeModal">Đóng</button><button class="btn caramel grow" data-a="usave">Lưu ảnh</button></div>
      <div id="ugcout"></div></div></div>`;
  }
  const imgCache = {};
  const loadImg = (src) => imgCache[src] || (imgCache[src] = new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }));
  async function drawUgc() {
    const cv = document.getElementById("ugc");
    if (!cv) return;
    const x = cv.getContext("2d"), W = cv.width, H = cv.height;
    const photos = ugcPhotos();
    const [photo, logo] = await Promise.all([loadImg(photos[S.ugcPhoto % photos.length]), loadImg("img/logo-red.png")]);
    x.fillStyle = "#F6EDDC"; x.fillRect(0, 0, W, H);
    x.fillStyle = "#D2452A"; x.fillRect(0, 0, W, 24); x.fillRect(0, H - 24, W, 24); x.fillRect(0, 0, 24, H); x.fillRect(W - 24, 0, 24, H);
    x.strokeStyle = "#2A1A12"; x.lineWidth = 6; x.strokeRect(50, 50, W - 100, H - 100);
    if (photo) {
      const bw = W - 140, bh = 900, r = Math.max(bw / photo.width, bh / photo.height);
      const sw = bw / r, sh = bh / r;
      x.save(); x.beginPath(); x.rect(70, 70, bw, bh); x.clip();
      x.drawImage(photo, (photo.width - sw) / 2, 0, sw, sh, 70, 70, bw, bh); x.restore();
      x.strokeStyle = "#2A1A12"; x.lineWidth = 4; x.strokeRect(70, 70, bw, bh);
    }
    if (logo) x.drawImage(logo, W - 250, 1000, 160, 160 * logo.height / logo.width);
    x.fillStyle = "#2A1A12"; x.textBaseline = "top";
    x.font = "800 64px 'Be Vietnam Pro', sans-serif";
    wrap(x, S.ugcName || "", 90, 1000, W - 370, 72, 2);
    x.fillStyle = "#D2452A"; x.font = "700 36px 'Be Vietnam Pro', sans-serif";
    wrap(x, "#" + (S.ugcSlogan || ""), 90, 1160, W - 370, 46, 2);
    const badges = P(me()).badges || [];
    x.fillStyle = "#8E6430"; x.font = "700 30px 'Be Vietnam Pro', sans-serif";
    x.fillText((badges.length ? "🏆 " + badges.join(" · ") : "Diễn viên đoàn phim 《Gánh hát ô hợp》"), 90, 1270);
    x.fillStyle = "#5A4A3F"; x.font = "500 24px 'Be Vietnam Pro', sans-serif";
    x.fillText("Gánh hát ô hợp · Đóng máy đại cát · Cannes hẹn gặp!", 90, 1318);
  }
  function wrap(x, text, X, Y, maxW, lh, maxLines) {
    const words = text.split(" "); let line = "", n = 0;
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (x.measureText(t).width > maxW && line) { x.fillText(line, X, Y + n * lh); line = w; if (++n >= maxLines) return; }
      else line = t;
    }
    if (line) x.fillText(line, X, Y + n * lh);
  }

  /* ================================================================ sự kiện */
  app.addEventListener("input", (e) => {
    if (e.target.id === "uname") { S.ugcName = e.target.value; drawUgc(); }
    if (e.target.id === "uslogan") { S.ugcSlogan = e.target.value; drawUgc(); }
    if (e.target.id === "code") e.target.value = e.target.value.replace(/\D/g, "");
  });
  app.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    if (e.target.id === "code") act("enter");
    if (e.target.id === "adcode") act("claimad");
  });
  app.addEventListener("click", (e) => {
    const el = e.target.closest("[data-a]");
    if (!el) return;
    if (el.dataset.a === "closeModal" && e.target.closest("[data-stop]") && !e.target.closest("button")) return;
    act(el.dataset.a, el);
  });

  async function act(a, el) {
    const d = el?.dataset || {};
    switch (a) {
      case "enter": {
        const code = (G.$("#code")?.value || "").trim();
        if (!/^(?:\d{6}|\d{8})$/.test(code)) return toast("Mã phòng gồm 8 chữ số.", "err");
        return openRoom(code);
      }
      case "resume": { S.code = d.code; return connect(sessions()[d.code]); }
      case "sel": S.sel = d.c; return render(true);
      case "join": return join(S.sel);
      case "other": S.code = ""; S.screen = "code"; return render(true);
      case "logout": {
        if (!(await G.confirmBox("Thoát trên máy này?", "Bạn có thể vào lại bất cứ lúc nào bằng mã phòng và chọn đúng nhân vật của mình.", "Thoát"))) return;
        const code = S.code; S.conn && S.conn.close(); dropSession(code); S.view = null; return openRoom(code);
      }
      case "tab": S.tab = d.tab; S.thread = null; render(true); return window.scrollTo(0, 0);
      case "open": S.thread = d.th; render(true); window.scrollTo(0, 0); return G.run(S.conn, "read", { thread: d.th });
      case "back": S.thread = null; return render(true);
      case "like": return G.run(S.conn, "like", { postId: d.id });
      case "publish": {
        S.seenDrafts.add(d.id); store.set("ghoh.seenDrafts", [...S.seenDrafts].slice(-50));
        const ok = await G.run(S.conn, "publish", { draftId: d.id }, "Đã đăng bài!");
        if (ok) { S.modal = null; S.tab = "home"; render(true); window.scrollTo(0, 0); }
        return;
      }
      case "later": S.seenDrafts.add(S.draftId); store.set("ghoh.seenDrafts", [...S.seenDrafts].slice(-50)); S.modal = null; return render(true);
      case "pick": {
        const r = C().roleMap[d.r];
        if (!(await G.confirmBox(`Chọn ${r.name}?`, `Fan của ${r.name} sẽ theo dõi bạn: +${fmt(C().castBonus[r.id])} fan.`, "Chọn vai này"))) return;
        return G.run(S.conn, "swap_pick", { role: d.r }, "Đã chọn " + r.name);
      }
      case "adinput": S.modal = "ad"; render(true); return setTimeout(() => G.$("#adcode")?.focus(), 50);
      case "claimad": {
        const code = G.$("#adcode")?.value || "";
        if (await G.run(S.conn, "claim_ad", { code }, "Đã nhận quảng cáo!")) { S.modal = null; S.tab = "msg"; S.thread = "director"; render(true); }
        return;
      }
      case "closeModal": S.modal = null; return render(true);
      case "share": {
        const url = `${location.origin}/h?room=${S.view.code}&c=${me()}`;
        const text = `Trợ lực cho mình trong đoàn phim 《Gánh hát ô hợp》 với! Bấm một cái là được ❤`;
        try {
          if (navigator.share) await navigator.share({ title: "Gánh hát ô hợp", text, url });
          else { await navigator.clipboard.writeText(url); toast("Đã chép link — gửi cho bạn bè nhé!", "ok"); }
        } catch { /* người dùng hủy */ }
        return;
      }
      case "ugc": S.modal = "ugc"; S.ugcName = null; S.ugcSlogan = null; return render(true);
      case "uprev": S.ugcPhoto = (S.ugcPhoto + ugcPhotos().length - 1) % ugcPhotos().length; return render(true);
      case "unext": S.ugcPhoto = (S.ugcPhoto + 1) % ugcPhotos().length; return render(true);
      case "usave": {
        await drawUgc();
        const cv = document.getElementById("ugc");
        G.run(S.conn, "ugc", { name: S.ugcName, slogan: S.ugcSlogan, photo: S.ugcPhoto });
        const url = cv.toDataURL("image/png");
        const a2 = document.createElement("a"); a2.href = url; a2.download = `ganh-hat-o-hop-${me()}.png`; a2.click();
        const out = document.getElementById("ugcout");
        if (out) out.innerHTML = `<p class="small muted center">Nếu ảnh chưa tự tải về: nhấn giữ ảnh dưới đây để lưu.</p><img src="${url}" style="border-radius:12px">`;
        return;
      }
      case "star": S.stars = Number(d.n); return render(true);
      case "feedback": return G.run(S.conn, "feedback", { stars: S.stars, text: G.$("#fbtext")?.value || "" }, "Cảm ơn bạn!");
    }
  }

  boot();
})();
