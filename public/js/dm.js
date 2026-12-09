/* App DM — 《Gánh hát ô hợp》 */
(() => {
  const { esc, nl, fmt, signed, store, toast } = G;
  const KEY = "ghoh.dm.rooms";
  const app = document.getElementById("app");
  const pad = document.getElementById("pad");

  const S = {
    screen: "loading", code: null, token: null, conn: null, view: null, online: true,
    tab: store.get("ghoh.dm.tab", "flow"), panel: null,
    reason: "Đạo diễn thưởng", step: 50,
    media: new Set(), mediaChecked: false,
    flow: {}, open: {},
  };
  const rooms = () => store.get(KEY, {});
  const saveRoom = (code, token) => { const r = rooms(); r[code] = { token, t: Date.now() }; store.set(KEY, r); };
  const dropRoom = (code) => { const r = rooms(); delete r[code]; store.set(KEY, r); };
  const C = () => G.C;
  const V = () => S.view;
  const P = (cid) => V().players.find((p) => p.id === cid);
  const opened = (sid) => V().opened.includes(sid);
  const game = (k) => V().games[k];
  const joined = () => V().players.filter((p) => p.joined);
  const render = G.makeRenderer(app, view);

  /* ================================================================ âm thanh */
  const audio = { el: new Audio(), label: null, kind: null, vol: store.get("ghoh.dm.vol", 0.9) };
  audio.el.loop = true;
  audio.el.volume = audio.vol;
  function playFile(file, label, kind = "bgm") {
    if (S.mediaChecked && !S.media.has(file)) toast(`Thiếu file ${file} — chép file nhạc vào thư mục public/${file}`, "err");
    const el = audio.el;
    el.pause();
    el.src = file; el.currentTime = 0; el.volume = audio.vol;
    el.loop = kind === "bgm" || kind === "emo";
    el.play().catch(() => toast("Trình duyệt chặn phát nhạc — chạm vào màn hình rồi thử lại.", "err"));
    audio.label = label; audio.kind = kind;
    drawNp(); drawPad();
  }
  function stopAudio() {
    const el = audio.el;
    const v0 = el.volume; let k = 0;
    const iv = setInterval(() => { k++; el.volume = Math.max(0, v0 * (1 - k / 6)); if (k >= 6) { clearInterval(iv); el.pause(); el.volume = audio.vol; } }, 40);
    audio.label = null; audio.kind = null; drawNp(); drawPad();
  }
  const playBgm = (n) => { const b = C().bgm.find((x) => x.n === Number(n)); if (b) playFile(b.file, `BGM ${b.n} · ${b.name}`); };
  audio.el.addEventListener("ended", () => { audio.label = null; drawNp(); });
  function drawNp() {
    let np = document.getElementById("np");
    if (!audio.label || S.screen !== "live") { np && np.remove(); return; }
    if (!np) { np = document.createElement("div"); np.id = "np"; np.className = "np"; document.body.appendChild(np); }
    np.innerHTML = `<div class="in"><div class="eq"><i></i><i></i><i></i></div><div class="grow">${esc(audio.label)}</div>
      <button class="btn sm dark" data-np="stop">${G.ICONS.stop} Dừng</button></div>`;
  }
  document.body.addEventListener("click", (e) => { if (e.target.closest("[data-np=stop]")) stopAudio(); });

  /* bảng giám đốc âm nhạc — đưa máy cho người chơi */
  function openPad() { pad.classList.remove("hide"); drawPad(); }
  function drawPad() {
    if (pad.classList.contains("hide")) return;
    pad.innerHTML = `<div class="title">GIÁM ĐỐC ÂM NHẠC — chạm để đổi cảm xúc</div>
      ${C().emotions.map((e) => `<button class="blk ${audio.label === e.name ? "on" : ""}" style="background:${e.color}" data-emo="${e.id}">${esc(e.name)}<small>${esc(e.hint)}</small></button>`).join("")}
      <div class="bar"><button class="btn dark" data-emo="stop">${G.ICONS.stop} Dừng nhạc</button><button class="btn ghost" style="color:#F6EDDC" data-emo="close">Trả máy cho DM</button></div>`;
  }
  pad.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-emo]");
    if (!b) return;
    const id = b.dataset.emo;
    if (id === "stop") return stopAudio();
    if (id === "close") { if (await G.confirmBox("Thoát bảng giám đốc âm nhạc?", "Chỉ DM mới nên bấm nút này.", "Thoát")) pad.classList.add("hide"); return; }
    const em = C().emotions.find((x) => x.id === id);
    playFile(em.file, em.name, "emo");
  });

  /* ================================================================ khởi động */
  async function boot() {
    await G.loadContent();
    S.screen = "home";
    const q = new URLSearchParams(location.search).get("room");
    if (q && rooms()[q]) return connect(q, rooms()[q].token);
    render(true);
  }

  async function checkMedia() {
    try {
      const r = await G.api("/api/media");
      S.media = new Set(r.files); S.mediaChecked = true;
    } catch { /* bỏ qua */ }
  }

  function connect(code, token) {
    S.code = code; S.token = token; S.screen = "live"; S.view = null;
    S.flow = store.get("ghoh.dm.flow." + code, {});
    history.replaceState(null, "", "/dm?room=" + code);
    render(true);
    checkMedia();
    S.conn && S.conn.close();
    S.conn = new G.Conn({ as: "dm", code, token }, {
      onState: (v) => { S.view = v; if (!S.panel) S.panel = v.stage; render(); },
      onStatus: (ok) => { S.online = ok; drawConn(); },
      onFatal: (err) => { toast(err, "err"); dropRoom(code); S.screen = "home"; S.prefill = code; history.replaceState(null, "", "/dm"); render(true); },
    });
  }
  function drawConn() {
    let bar = document.getElementById("connbar");
    if (S.online || S.screen !== "live") { bar && bar.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.id = "connbar"; bar.className = "conn-bar"; document.body.appendChild(bar); }
    bar.textContent = "Mất kết nối máy chủ — đang kết nối lại…";
  }

  /* ================================================================ màn hình */
  function view() {
    if (S.screen === "loading" || (S.screen === "live" && !S.view)) return `<div class="spin"></div>`;
    if (S.screen === "home") return homeScreen();
    return liveScreen();
  }

  function homeScreen() {
    const list = Object.entries(rooms()).sort((a, b) => b[1].t - a[1].t);
    return `<div class="dm-top"><div class="in"><div class="brand"><img src="img/logo-light.png" alt=""><span class="t but">Gánh hát ô hợp · DM</span></div></div></div>
    <div class="wrap stack">
      <div class="card ink stack">
        <h2 class="but" style="font-size:28px;color:var(--son)">Mở game mới</h2>
        <p class="small muted" style="margin:0">Đặt một mã PIN riêng cho DM (4–8 số). Dùng PIN này để vào lại phòng trên máy khác hoặc đổi DM giữa chừng.</p>
        <input id="pin1" class="field" type="password" inputmode="numeric" maxlength="8" placeholder="Mã PIN DM">
        <input id="pin2" class="field" type="password" inputmode="numeric" maxlength="8" placeholder="Nhập lại mã PIN">
        <button class="btn block" data-a="create">Tạo phòng</button>
      </div>
      ${list.length ? `<div class="card"><div class="sec-title" style="margin-top:0">Phòng trên máy này</div>
        ${list.map(([code, r]) => `<div class="row" style="padding:8px 0;border-bottom:1px dashed var(--vien)"><div class="grow"><b style="font-size:20px;letter-spacing:2px">${esc(code)}</b>
          <div class="tiny muted">${new Date(r.t).toLocaleString("vi-VN")}</div></div>
          <button class="btn ghost sm" data-a="forget" data-code="${esc(code)}">Xóa</button><button class="btn sm" data-a="resume" data-code="${esc(code)}">Vào lại</button></div>`).join("")}</div>` : ""}
      <div class="card stack">
        <h3>Vào lại phòng bằng mã PIN</h3>
        <input id="rcode" class="field code-input" inputmode="numeric" maxlength="8" placeholder="Mã phòng" value="${esc(S.prefill || "")}">
        <input id="rpin" class="field" type="password" inputmode="numeric" maxlength="8" placeholder="Mã PIN DM">
        <button class="btn dark block" data-a="login">Vào phòng</button>
      </div>
      <p class="center small muted">Người chơi vào tại <b>${esc(location.host)}/play</b> · <a href="/print">In mã QR cho kịch bản & thẻ quảng cáo</a></p>
    </div>`;
  }

  function liveScreen() {
    const v = V();
    const on = v.players.filter((p) => p.online).length;
    const tabs = [["flow", "Kịch bản", G.ICONS.script], ["ctrl", "Chủ trì", G.ICONS.ctrl], ["fans", "Fan", G.ICONS.fans], ["music", "Âm thanh", G.ICONS.music], ["room", "Phòng", G.ICONS.room]];
    let body = "";
    if (S.tab === "flow") body = flowTab();
    else if (S.tab === "ctrl") body = ctrlTab();
    else if (S.tab === "fans") body = fansTab();
    else if (S.tab === "music") body = musicTab();
    else body = roomTab();
    setTimeout(drawNp, 0);
    return `<div class="dm-top"><div class="in"><div class="brand"><img src="img/logo-light.png" alt=""></div>
      <div class="small"><b>${esc(C().stageMap[v.stage].name)}</b><div class="tiny" style="opacity:.7">${on}/6 người chơi online${v.closed ? " · ĐÃ ĐÓNG" : ""}</div></div>
      <div class="code"><span>Mã phòng</span><b>${esc(v.code)}</b></div></div></div>
      <div class="wrap wide has-tabbar has-np">${body}</div>
      <nav class="tabbar dm">${tabs.map(([id, l, ic]) => `<button class="${S.tab === id ? "on" : ""}" data-a="tab" data-tab="${id}">${ic}<span>${l}</span></button>`).join("")}</nav>`;
  }

  /* ---------------------------------------------------------------- Kịch bản */
  const stepKey = (ai, si) => `${ai}.${si}`;
  function flowTab() {
    const flow = C().flow;
    let curSet = false;
    return `<div class="row" style="margin-top:4px"><div class="grow small muted">Đi từ trên xuống. Chạm vào tiêu đề để đánh dấu đã xong.</div>
      <button class="btn ghost sm" data-a="jumpcur">Tới bước đang làm</button></div>` +
      flow.map((act, ai) => `<div class="act-h"><span class="but">${esc(act.act)}</span>${act.time ? `<span class="small muted">${esc(act.time)}</span>` : ""}</div>` +
        act.steps.map((st, si) => {
          const k = stepKey(ai, si), done = !!S.flow[k];
          const cur = !done && !curSet; if (cur) curSet = true;
          return `<div class="step ${done ? "done" : ""} ${cur ? "cur" : ""}" id="step-${k.replace(".", "-")}">
            <div class="st" data-a="toggle" data-k="${k}"><span class="ck">${done ? "✓" : ""}</span><div class="grow tt">${esc(st.title)}</div></div>
            ${!done || S.open[k] ? stepBody(st) : `<div class="tiny muted" style="margin:4px 0 0 32px;cursor:pointer" data-a="peek" data-k="${k}">Xem lại</div>`}
          </div>`;
        }).join("")).join("");
  }

  function stepBody(st) {
    const acts = [];
    if (st.bgm) {
      const b = C().bgm.find((x) => x.n === st.bgm);
      const miss = S.mediaChecked && !S.media.has(b.file);
      acts.push(`<button class="btn dark sm" data-a="bgm" data-n="${b.n}">${G.ICONS.play} BGM ${b.n} · ${esc(b.name)}</button>${miss ? `<span class="miss">thiếu file</span>` : ""}`);
    }
    if (st.stage) {
      acts.push(opened(st.stage)
        ? `<button class="btn ghost sm" data-a="panel" data-s="${st.stage}">✓ Đã mở — xem bảng</button>`
        : `<button class="btn sm" data-a="openstage" data-s="${st.stage}">Mở: ${esc(C().stageMap[st.stage].name)}</button>`);
    }
    if (st.action === "zombie") acts.push(`<button class="btn sm" data-a="zombie" ${opened("fans") ? "" : "disabled"}>Xóa ${fmt(C().config.zombieFans)} fan ảo của Huyện lệnh</button>`);
    if (st.action === "bestDrinker") {
      const b = V().notes.bestDrinker;
      acts.push(b ? `<button class="btn green sm" data-a="rewardDrinker">+50 fan cho ${esc(G.charName(b))}</button>` : `<span class="small muted">Chưa chọn người mời rượu xuất sắc ở Màn 1 — có thể cộng tay ở tab Fan.</span>`);
    }
    if (st.action === "close") acts.push(`<button class="btn sm" data-a="tab" data-tab="room">Tới tab Phòng để đóng game</button>`);
    let extra = "";
    if (st.pickBest) {
      extra = `<div class="row" style="margin-top:10px"><span class="small"><b>Người mời rượu xuất sắc:</b></span>
        <select class="sel-sm" data-a="bestDrinker"><option value="">— chọn —</option>${C().characters.map((c) => `<option value="${c.id}" ${V().notes.bestDrinker === c.id ? "selected" : ""}>${esc(G.roleName(P(c.id).role))} (${esc(c.short)})</option>`).join("")}</select></div>`;
    }
    if (st.showRoles) extra = `<div class="stack" style="margin-top:10px">${C().roles.map((r) => `<div class="small"><b style="color:var(--son)">${esc(r.name)}:</b> ${esc(r.pitch)}</div>`).join("")}</div>`;
    if (st.showConflicts) extra = `<details style="margin-top:10px"><summary class="small"><b>12 mâu thuẫn & câu dẫn</b></summary><ol class="small" style="padding-left:18px">${C().conflicts.map((c) => `<li style="margin-bottom:6px">${esc(c.fact)}<br><i style="color:var(--son)">“${esc(c.lead)}”</i></li>`).join("")}</ol></details>`;
    if (st.showFinal) extra = finalTable();
    return `${st.say ? `<div class="say">${nl(st.say)}</div>` : ""}${st.note ? `<div class="note">${esc(st.note)}</div>` : ""}${extra}${acts.length ? `<div class="acts">${acts.join("")}</div>` : ""}`;
  }

  function finalTable() {
    const g = game("swap2");
    const picks = g && g.done ? g.picks : null;
    return `<div style="margin-top:10px">${picks ? "" : `<div class="small" style="color:var(--giam)">Chưa đổi vai lần 2 — bảng dưới theo vai hiện tại.</div>`}
      <table class="ptable small"><tr><th>Người chơi</th><th>Kịch bản cuối</th><th>Đạo cụ bí mật</th></tr>
      ${C().characters.map((c) => { const r = C().roleMap[picks ? picks[c.id] : P(c.id).role]; return `<tr><td>${esc(c.short)}</td><td><b>${esc(r.name)}</b> → ${esc(r.finalName)}</td><td>${esc(r.prop)}</td></tr>`; }).join("")}</table></div>`;
  }

  /* ---------------------------------------------------------------- Chủ trì */
  function ctrlTab() {
    const v = V();
    const list = C().stages.map((s) => {
      const op = opened(s.id);
      return `<div class="stage-row ${S.panel === s.id ? "cur" : ""}"><span class="ac">${esc(s.act)}</span><span class="nm">${esc(s.name)}</span>
        ${op ? `<button class="btn ghost sm" data-a="panel" data-s="${s.id}">${S.panel === s.id ? "Đang xem" : "Xem"}</button>` : `<button class="btn sm" data-a="openstage" data-s="${s.id}" ${v.closed ? "disabled" : ""}>Mở</button>`}</div>`;
    }).join("");
    const sid = S.panel || v.stage;
    return `<div class="ctrl-wrap" style="margin-top:8px"><div class="card stage-list" style="padding:0"><div class="ctrl-head" style="border-radius:var(--r) var(--r) 0 0">Điều khiển giai đoạn</div>${list}</div>
      <div class="stack">${panel(sid)}</div></div>`;
  }

  function panel(sid) {
    const name = C().stageMap[sid].name;
    const head = `<div class="ctrl-head">${esc(name)}</div>`;
    if (!opened(sid)) return head + `<div class="card">Giai đoạn chưa mở. <button class="btn sm" data-a="openstage" data-s="${sid}">Mở ngay</button></div>`;
    const fn = { lobby: pLobby, fans: pFans, g2: pG2, rumors: pRumors, g3: pG3, g4: pG4, swap1: () => pSwap(1), swap2: () => pSwap(2), g5: pG5, adrev: pAdrev, awards: pAwards, ending: pEnding }[sid];
    return head + fn();
  }

  function playersStatus() {
    return `<table class="ptable">${V().players.map((p) => `<tr><td style="width:56px">${G.avatar(p.id, { online: p.online })}</td>
      <td><b>${esc(G.charName(p.id))}</b><div class="tiny muted">${esc(G.roleName(p.role))}</div></td>
      <td>${p.joined ? (p.online ? `<span class="stamp green">Online</span>` : `<span class="stamp gray">Offline</span>`) : `<span class="stamp line">Chưa vào</span>`}</td>
      <td class="num" style="text-align:right">${p.joined ? fmt(p.fans) + " fan" : ""}</td></tr>`).join("")}</table>`;
  }

  function pLobby() {
    const url = `${location.origin}/play?room=${V().code}`;
    setTimeout(() => G.qr(G.$("#qr-lobby"), url, 170), 0);
    return `<div class="card stack center"><div>Người chơi mở <b>${esc(location.host)}/play</b> và nhập mã phòng</div>
      <div class="but" style="font-size:44px;letter-spacing:8px;color:var(--son)">${esc(V().code)}</div>
      <div class="qrbox"><div id="qr-lobby"></div></div><div class="tiny muted">Hoặc quét mã QR này</div></div>
      <div class="card">${playersStatus()}</div>
      <div class="card small muted">App người chơi đang ở “sảnh chờ” — chỉ hiện vai của họ, không lộ gì về đoàn phim. Mạng xã hội chỉ mở khi bạn bấm <b>Công bố fan</b> ở Màn 2.</div>`;
  }

  function pFans() {
    const v = V();
    const feed = [...v.feed].sort((a, b) => b.t - a.t);
    return `<div class="card">${playersStatus()}</div>
      <div class="card stack"><div class="row wrap"><button class="btn sm" data-a="zombie">Xóa ${fmt(C().config.zombieFans)} fan ảo (Huyện lệnh)</button>
        ${v.notes.bestDrinker ? `<button class="btn green sm" data-a="rewardDrinker">+50 fan mời rượu: ${esc(G.charName(v.notes.bestDrinker))}</button>` : ""}</div>
        <div class="small muted">Chưa đăng bài khai máy: ${joined().filter((p) => v.drafts[p.id]).map((p) => esc(C().charMap[p.id].short)).join(", ") || "không còn ai"}</div>
        <div class="small muted">Trợ lực đã nhận: ${joined().map((p) => `${esc(C().charMap[p.id].short)} ${v.share[p.id]}/${C().config.shareMax}`).join(" · ")}</div></div>
      <div class="sec-title">Bảng tin (like để tặng fan: +${C().config.fanPerLike}/like)</div>
      ${feed.map((p) => `<div class="card row" style="margin-bottom:8px">${p.author === "director" ? `<span class="stamp">Đạo diễn</span>` : G.avatar(p.author, { size: "sm" })}
        <div class="grow small">${esc(p.caption).slice(0, 110)}…<div class="tiny muted">${p.likes.length} like</div></div>
        ${p.author === "director" ? "" : `<button class="btn sm ${p.likes.includes("director") ? "ghost" : ""}" data-a="like" data-id="${p.id}">${p.likes.includes("director") ? "Bỏ like" : "Like"}</button>`}</div>`).join("") || `<div class="card small muted">Chưa có bài.</div>`}`;
  }

  function counterRows(counts, act, per) {
    return `<table class="ptable">${C().characters.map((c) => `<tr><td style="width:56px">${G.avatar(c.id, { online: P(c.id).online })}</td>
      <td><b>${esc(G.roleName(P(c.id).role))}</b><div class="tiny muted">${esc(c.name)}</div></td>
      <td><span class="stepper"><button data-a="${act}" data-c="${c.id}" data-d="-1">−1</button><span class="v">${counts[c.id] || 0}</span><button data-a="${act}" data-c="${c.id}" data-d="1">+1</button></span></td>
      <td class="num small up">+${fmt((counts[c.id] || 0) * per)}</td></tr>`).join("")}</table>`;
  }

  function pG2() {
    const g = game("g2");
    return `<div class="card">${counterRows(g.counts, "g2c", C().config.g2PerCorrect)}
      <div class="small muted" style="margin:8px 0">Mỗi lần trả lời đúng (tên phim hoặc điểm lộ lỗi) = +${C().config.g2PerCorrect} fan. Nhiều người cùng đúng thì đều +1.</div>
      <button class="btn block" data-a="g2settle" ${g.settled ? "disabled" : ""}>${g.settled ? "Đã phát fan" : "Phát fan"}</button></div>
      <div class="card"><b>Đáp án 10 thẻ</b><table class="ans" style="width:100%;margin-top:6px">${C().bloopers.map((b) => `<tr><td><b>P${b.n}</b></td><td>《${esc(b.film)}》</td><td>${esc(b.fault)}</td></tr>`).join("")}</table></div>
      <div class="card small muted">Nhớ cộng +50 fan cho người ghi điểm ở tab Fan.</div>`;
  }

  function pRumors() {
    const g = game("rumors");
    return `<div class="card small muted">Mỗi người nhận 2 tin ngẫu nhiên. Không cộng/trừ fan giữa chừng — kết thúc phần chia sẻ, cộng 50–200 fan cho 1–3 người ở tab Fan.</div>` +
      C().characters.map((c) => `<div class="card"><div class="row">${G.avatar(c.id)}<b>${esc(c.name)}</b><span class="stamp line">${esc(G.roleName(P(c.id).role))}</span></div>
        ${(g.assign[c.id] || []).map((rid) => { const r = C().rumorMap[rid]; return `<div style="margin-top:10px"><div class="small"><b>[${esc(r.from)}]</b> ${r.about ? "nói về " + esc(C().charMap[r.about].short) : "tin lạ"}</div>
          <div class="say">${esc(r.reply)}</div></div>`; }).join("")}</div>`).join("");
  }

  function pG3() {
    const g = game("g3");
    if (!g.formed) {
      return `<div class="card stack"><div class="small">Người chơi tự bắt cặp. Chọn cùng số cho 2 người cùng nhóm rồi bấm <b>Lập nhóm</b> — mỗi người sẽ nhận một video riêng.</div>
        <table class="ptable">${C().characters.map((c) => `<tr><td style="width:56px">${G.avatar(c.id)}</td><td><b>${esc(G.roleName(P(c.id).role))}</b><div class="tiny muted">${esc(c.name)}</div></td>
          <td><div class="chips">${[1, 2, 3].map((n) => `<button class="chip ${g.groups[c.id] === String(n) ? "on" : ""}" data-a="g3g" data-c="${c.id}" data-g="${n}">Nhóm ${n}</button>`).join("")}</div></td></tr>`).join("")}</table>
        <button class="btn block" data-a="g3form">Lập nhóm & gửi video</button></div>`;
    }
    const per = C().config.g3PerCorrect;
    return `<div class="card"><table class="ptable">${[1, 2, 3].map((n) => {
        const mem = C().characters.filter((c) => g.groups[c.id] === String(n));
        return `<tr><td><b>Nhóm ${n}</b><div class="tiny muted">${mem.map((c) => esc(c.short)).join(" & ")}</div>
          <div class="tiny">${mem.map((c) => { const m = C().mimes.find((x) => x.n === g.clips[c.id]); return `Đoạn ${m.n}: 《${esc(m.film)}》`; }).join("<br>")}</div></td>
          <td><span class="stepper"><button data-a="g3c" data-g="${n}" data-d="-1">−1</button><span class="v">${g.counts[n]}</span><button data-a="g3c" data-g="${n}" data-d="1">+1</button></span></td>
          <td class="small up num">+${fmt(g.counts[n] * per)}/người</td></tr>`;
      }).join("")}</table>
      <div class="small muted" style="margin:8px 0">Đếm số lần nhóm ĐOÁN đúng (tên phim / cảnh). Thưởng cho nhóm DIỄN được đoán đúng cả hai (+${per}/người) thì cộng tay ở tab Fan.</div>
      <button class="btn block" data-a="g3settle" ${g.settled ? "disabled" : ""}>${g.settled ? "Đã phát fan" : "Phát fan"}</button></div>
      <div class="card"><b>6 đoạn kịch câm</b><table class="ans" style="width:100%">${C().mimes.map((m) => `<tr><td><b>${m.n}</b></td><td>《${esc(m.film)}》</td><td>${esc(m.scene)}</td></tr>`).join("")}</table></div>`;
  }

  function pG4() {
    const g = game("g4");
    const counts = Object.fromEntries(C().characters.map((c) => [c.id, Object.keys(g.assign[c.id] || {}).length]));
    return `<div class="card stack"><div class="small">Ghi lại vai của từng người (mỗi người 2 vai ở 2 vở). Sửa được tới khi kết toán.</div>
      <div class="g4grid"><table class="ptable"><tr><th></th>${C().plays.map((p) => `<th>${esc(p.name)}</th>`).join("")}</tr>
      ${C().characters.map((c) => `<tr><td>${G.avatar(c.id, { size: "sm" })}<div class="tiny" style="margin-top:6px">${counts[c.id]}/2</div></td>${C().plays.map((pl) => {
        const cur = g.assign[c.id]?.[pl.id] || "";
        const used = new Set(C().characters.filter((o) => o.id !== c.id).map((o) => g.assign[o.id]?.[pl.id]).filter(Boolean));
        return `<td><select class="sel-sm" data-a="g4set" data-c="${c.id}" data-p="${pl.id}" ${g.settled ? "disabled" : ""}><option value="">—</option>
          ${pl.roles.map((r) => `<option value="${r.id}" ${cur === r.id ? "selected" : ""} ${used.has(r.id) ? "disabled" : ""}>${esc(r.name)} (+${r.fans})</option>`).join("")}</select></td>`;
      }).join("")}</tr>`).join("")}</table></div>
      <div class="row wrap"><button class="btn caramel grow" data-a="pad">Chuyển BGM cảm xúc (đưa máy)</button>
      <button class="btn grow" data-a="g4settle" ${g.settled ? "disabled" : ""}>${g.settled ? "Đã kết toán" : "Kết toán & phát fan"}</button></div></div>
      ${C().plays.map((pl) => `<div class="card"><div class="row"><b class="grow">${esc(pl.name)}</b><button class="btn dark sm" data-a="bgm" data-n="${pl.bgm}">${G.ICONS.play} BGM ${pl.bgm}</button></div>
        <div class="small muted">Đạo cụ: ${esc(pl.props)} · Đưa máy cho giám đốc âm nhạc: ${esc(pl.switchAt)}</div>
        <div class="small" style="margin-top:6px">${pl.roles.map((r) => `<div><b>${esc(r.name)}</b> (+${r.fans}): ${esc(r.praise)}</div>`).join("")}</div></div>`).join("")}
      <div class="card small muted">Thưởng tay ở tab Fan: thêm cảnh hay +200–500 · người quay phim & giám đốc âm nhạc +200 mỗi người.</div>`;
  }

  function pSwap(rnd) {
    const g = game(`swap${rnd}`);
    const cur = g.done ? null : g.order[g.idx];
    const taken = new Set(Object.values(g.picks));
    return `<div class="card stack"><div class="row"><div class="grow">${g.done ? `<b class="up">Đã chọn xong — nhắc mọi người bấm Đăng bài.</b>` : `Đang chọn: <b>${esc(G.charName(cur))}</b>`}</div>
      ${g.done ? "" : `<div class="but num" style="font-size:30px;color:var(--son)" data-deadline="${g.deadline}"></div>`}</div>
      <table class="ptable">${g.order.map((cid, i) => `<tr ${cid === cur ? 'style="background:color-mix(in srgb,var(--son) 10%,transparent)"' : ""}><td>${i + 1}</td><td>${G.avatar(cid, { size: "sm", online: P(cid).online })}</td>
        <td><b>${esc(G.charName(cid))}</b><div class="tiny muted">${fmt(P(cid).fans)} fan</div></td><td>${g.picks[cid] ? `<span class="stamp">${esc(G.roleName(g.picks[cid]))}</span>` : cid === cur ? "đang chọn…" : ""}</td></tr>`).join("")}</table>
      ${g.done ? "" : `<div class="small muted">Chọn hộ người đang tới lượt (nếu họ nhờ):</div><div class="chips">${C().roles.map((r) => `<button class="chip" data-a="force" data-r="${r.id}" ${taken.has(r.id) ? "disabled style='opacity:.35'" : ""}>${esc(r.name)}</button>`).join("")}
        <button class="chip" data-a="force" data-r="">Ngẫu nhiên ngay</button></div>`}</div>
      ${rnd === 2 && g.done ? `<div class="card"><b>Phát kịch bản cuối & đạo cụ</b>${finalTable()}</div>` : ""}`;
  }

  function pG5() {
    const g = game("g5");
    const claimed = Object.values(g.ads).flat().length;
    const free = C().ads.filter((a) => !Object.values(g.ads).flat().includes(a.code));
    let body = `<div class="card stack"><div class="small">Người chơi quét QR trên thẻ hoặc nhập mã. Có thể gán hộ ở đây. Đã nhận <b>${claimed}/12</b>.</div>
      <table class="ptable">${C().characters.map((c) => `<tr><td style="width:46px">${G.avatar(c.id, { size: "sm", online: P(c.id).online })}</td><td><b>${esc(G.roleName(P(c.id).role))}</b><div class="tiny muted">${esc(c.short)}</div></td>
        <td>${g.ads[c.id].map((code) => `<span class="chip" style="display:inline-block;margin:2px">${esc(C().adMap[code].brand)} ${g.confirmed ? "" : `<a href="#" data-a="unassign" data-c="${c.id}" data-code="${code}">✕</a>`}</span>`).join("")}
        ${!g.confirmed && g.ads[c.id].length < 2 ? `<select class="sel-sm" data-a="assign" data-c="${c.id}"><option value="">+ gán</option>${free.map((a) => `<option value="${a.code}">${a.code} ${esc(a.brand)}</option>`).join("")}</select>` : ""}</td></tr>`).join("")}</table>
      ${g.confirmed ? "" : `<button class="btn block" data-a="g5confirm">Xác nhận chèn (${claimed}/12)</button>`}
      ${g.confirmed && !g.settled ? `<button class="btn green block" data-a="g5settle">Kết toán (sau khi diễn xong)</button>` : ""}
      ${g.settled ? `<div class="up small"><b>Đã kết toán — người chơi đăng bài quảng cáo.</b></div>` : ""}</div>`;
    body += `<div class="card"><div class="row"><b class="grow">Kịch bản Màn 4 (DM đọc tường thuật)</b><button class="btn dark sm" data-a="bgm" data-n="12">${G.ICONS.play} BGM 12</button></div>
      <div class="small muted">Vị trí đứng (trái → phải từ máy quay): Sư gia | Huyện lệnh | Ông chủ | Ăn mày | Trạng sư | Bộ khoái</div>
      <div style="margin-top:10px">${C().act4Script.map((x) => {
        if (x.t === "n") return `<p style="margin:0 0 8px"><b><u>${esc(x.x)}</u></b></p>`;
        if (x.t === "l") return `<p style="margin:0 0 8px" class="small"><b style="color:var(--son)">${esc(x.who)}:</b> ${esc(x.x)}</p>`;
        const s = g.slots[String(x.slot)];
        return `<p style="margin:0 0 10px"><span class="slot-tag">[${x.slot}]</span> ${s ? `<b>${esc(C().adMap[s.code].brand)}</b> — ${esc(G.roleName(P(s.charId).role))} (${esc(C().charMap[s.charId].short)})` : `<span class="muted small">chưa gán</span>`}</p>`;
      }).join("")}</div></div>`;
    return body;
  }

  function pAdrev() {
    const g = game("adrev");
    return `<div class="card"><div class="small muted">Đã tự động cộng fan cho mọi người.</div><table class="ptable">${joined().map((p) => `<tr><td>${G.avatar(p.id, { size: "sm" })}</td><td><b>${esc(G.charName(p.id))}</b></td>
      <td class="up num">+${fmt(g.amounts[p.id] || 0)}</td><td class="num"><b>${fmt(p.fans)}</b> fan</td></tr>`).join("")}</table></div>`;
  }

  function pAwards() {
    const g = game("awards");
    const T = C().awardsText;
    const opt = (gender, cur) => `<option value="">—</option>` + C().characters.filter((c) => !gender || c.gender === gender).map((c) => `<option value="${c.id}" ${cur === c.id ? "selected" : ""}>${esc(c.name)} · ${fmt(P(c.id).fans)} fan</option>`).join("");
    const winners = new Set([g.female, g.male, g.actor, ...g.abstract].filter(Boolean));
    const red = joined().filter((p) => !winners.has(p.id));
    const sel = (field, gender) => `<select class="field" data-a="award" data-f="${field}" ${g.settled ? "disabled" : ""}>${opt(gender, g[field])}</select>`;
    return `<div class="card stack">
      <div><label class="lbl">${esc(T.female.title)} (tự động: nữ nhiều fan nhất)</label>${sel("female", "nữ")}<div class="say">${esc(T.female.quote)}</div></div>
      <div><label class="lbl">${esc(T.male.title)} (tự động: nam nhiều fan nhất)</label>${sel("male", "nam")}<div class="say">${esc(T.male.quote)}</div></div>
      <div><label class="lbl">${esc(T.actor.title)} (cố định: Tưởng Văn Minh)</label>${sel("actor", "")}<div class="say">${esc(T.actor.quote)}</div></div>
      <div><label class="lbl">${esc(T.abstract.title)} (DM chọn tối đa 2 người)</label>
        <div class="chips">${C().characters.map((c) => `<button class="chip ${g.abstract.includes(c.id) ? "on" : ""}" data-a="abstract" data-c="${c.id}" ${g.settled ? "disabled" : ""}>${esc(c.short)}</button>`).join("")}</div>
        <div class="say">${esc(T.abstract.quote)}</div></div>
      <div><label class="lbl">${esc(T.redcarpet.title)} — đi Cannes cùng đạo diễn (không cần đọc ra)</label>
        <div>${red.map((p) => `<span class="stamp gold" style="margin:2px">${esc(G.charName(p.id))}</span>`).join("") || `<span class="small muted">Không còn ai</span>`}</div></div>
      ${g.settled ? `<div class="up"><b>Đã kết toán — người chơi đăng bài đóng máy.</b></div>` : `<div class="small" style="color:var(--giam)"><b>ĐỪNG bấm kết toán</b> cho tới khi trao xong tất cả giải, chụp ảnh và công bố người đi Cannes.</div>
      <button class="btn block" data-a="awardsettle">Kết toán</button>`}</div>`;
  }

  function pEnding() {
    const v = V();
    return `<div class="card"><table class="ptable">${joined().map((p) => `<tr><td>${G.avatar(p.id, { size: "sm" })}</td><td><b>${esc(G.charName(p.id))}</b>
      <div class="tiny muted">${v.ugc[p.id] ? "Đã tạo trang nhân vật chính: “" + esc(v.ugc[p.id].name) + " #" + esc(v.ugc[p.id].slogan) + "”" : "Chưa tạo ảnh"}</div></td>
      <td>${v.feedback[p.id] ? `<span class="stamp gold">${"★".repeat(v.feedback[p.id].stars)}</span>` : ""}</td></tr>`).join("")}</table></div>
      ${Object.entries(v.feedback).filter(([, f]) => f.text).map(([cid, f]) => `<div class="card small"><b>${esc(G.charName(cid))}:</b> ${esc(f.text)}</div>`).join("")}
      <div class="card stack"><div class="small">Kết thúc buổi chơi: bấm <b>Đóng game</b> — điện thoại người chơi hiện màn đánh giá. Sau khi đóng không mở lại được.</div>
      <button class="btn block" data-a="close" ${v.closed ? "disabled" : ""}>${v.closed ? "Đã đóng game" : "Đóng game"}</button></div>`;
  }

  /* ---------------------------------------------------------------- Fan */
  function fansTab() {
    const v = V();
    const reasons = ["Đạo diễn thưởng", "Người ghi điểm", "Lời đồn & Trả đũa", "Nhóm diễn được đoán đúng", "Thêm cảnh hay", "Quay phim / Âm nhạc", "Lời khen của fan", "Đạo diễn phạt"];
    const ledger = [...v.ledger].reverse().slice(0, 60);
    return `<div class="card stack" style="margin-top:8px">
      <div><label class="lbl">Lý do (hiện trong tin nhắn của người chơi)</label><div class="chips">${reasons.map((r) => `<button class="chip ${S.reason === r ? "on" : ""}" data-a="reason" data-r="${esc(r)}">${esc(r)}</button>`).join("")}</div></div>
      <div><label class="lbl">Bước cộng/trừ</label><div class="chips">${[50, 100, 150, 200, 300, 500].map((n) => `<button class="chip ${S.step === n ? "on" : ""}" data-a="stepv" data-n="${n}">${n}</button>`).join("")}</div></div>
      <table class="ptable">${C().characters.map((c) => { const p = P(c.id); return `<tr><td style="width:56px">${G.avatar(c.id, { online: p.online })}</td>
        <td><b>${esc(G.roleName(p.role))}</b><div class="tiny muted">${esc(c.name)}</div></td>
        <td style="text-align:right">${p.joined ? `<span class="stepper"><button data-a="fan" data-c="${c.id}" data-d="-1">−${S.step}</button>
          <input type="number" inputmode="numeric" value="${p.fans}" data-a="fanset" data-c="${c.id}"><button data-a="fan" data-c="${c.id}" data-d="1">+${S.step}</button></span>` : `<span class="small muted">chưa vào</span>`}</td></tr>`; }).join("")}</table>
      <div class="tiny muted">Sửa thẳng con số rồi bấm Enter để đặt số fan mới (vd. xóa 3 chữ số đầu của 10033).</div></div>
      <div class="sec-title">Nhật ký fan <button class="btn ghost sm" style="margin-left:auto" data-a="undo">Hoàn tác thao tác gần nhất</button></div>
      <div class="card ledger">${ledger.map((l) => `<div class="li ${l.undone ? "undone" : ""}"><span class="tiny muted" style="width:44px">${new Date(l.t * 1000).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span>
        <b style="width:84px">${esc(C().charMap[l.charId].short)}</b><span class="grow">${esc(l.reason)}</span><b class="num ${l.delta > 0 ? "up" : "down"}">${signed(l.delta)}</b></div>`).join("") || `<span class="muted small">Chưa có.</span>`}</div>`;
  }

  /* ---------------------------------------------------------------- Âm thanh */
  function musicTab() {
    const row = (file, n, name, sub, attrs) => {
      const on = audio.label && audio.label.includes(name);
      const miss = S.mediaChecked && !S.media.has(file);
      return `<div class="bgm-row ${on ? "on" : ""}"><span class="n">${n}</span><div class="grow"><b>${esc(name)}</b> <span class="tiny muted">${esc(sub || "")}</span>${miss ? `<div class="miss">Thiếu file: public/${esc(file)}</div>` : ""}</div>
        <button class="btn sm ${on ? "dark" : ""}" ${attrs}>${on ? G.ICONS.stop : G.ICONS.play}</button></div>`;
    };
    return `<div class="card stack" style="margin-top:8px"><div class="row"><b class="grow">Âm lượng</b><input type="range" min="0" max="1" step="0.05" value="${audio.vol}" data-a="vol" style="width:55%"></div>
      <div class="row"><button class="btn caramel grow" data-a="pad">Bảng giám đốc âm nhạc (Trò 4)</button><button class="btn dark grow" data-a="stopall">${G.ICONS.stop} Dừng</button></div></div>
      <div class="sec-title">Âm cảm xúc</div><div class="card">${C().emotions.map((e) => row(e.file, "♪", e.name, e.hint, `data-a="emo" data-id="${e.id}"`)).join("")}</div>
      <div class="sec-title">Nhạc nền BGM 1–20</div><div class="card">${C().bgm.map((b) => row(b.file, b.n, `BGM ${b.n} · ${b.name}`, b.zh, `data-a="bgmt" data-n="${b.n}"`)).join("")}</div>`;
  }

  /* ---------------------------------------------------------------- Phòng */
  function roomTab() {
    const v = V();
    const url = `${location.origin}/play?room=${v.code}`;
    setTimeout(() => G.qr(G.$("#qr-room"), url, 160), 0);
    const dark = document.documentElement.dataset.theme === "dark";
    return `<div class="card center stack" style="margin-top:8px"><div class="small muted">Mã phòng</div>
      <div class="but" style="font-size:44px;letter-spacing:8px;color:var(--son)">${esc(v.code)}</div>
      <div class="qrbox"><div id="qr-room"></div></div><div class="small"><a href="${esc(url)}" target="_blank">${esc(url)}</a></div>
      <div class="tiny muted">Vào lại phòng trên máy khác: mở ${esc(location.host)}/dm → “Vào lại phòng” → mã phòng + PIN DM.</div></div>
      <div class="sec-title">Người chơi</div>
      <div class="card"><table class="ptable">${v.players.map((p) => `<tr><td style="width:56px">${G.avatar(p.id, { online: p.online })}</td>
        <td><b>${esc(G.charName(p.id))}</b><div class="tiny muted">${esc(G.roleName(p.role))}${p.joined ? " · " + fmt(p.fans) + " fan" : ""}</div></td>
        <td>${p.online ? `<span class="stamp green">Online</span>` : p.claimed ? `<span class="stamp gray">Offline</span>` : p.joined ? `<span class="stamp line">Trống máy</span>` : `<span class="stamp line">Chưa vào</span>`}</td>
        <td style="text-align:right">${p.claimed ? `<button class="btn ghost sm" data-a="release" data-c="${p.id}">Giải phóng</button>` : ""}</td></tr>`).join("")}</table>
        <div class="tiny muted" style="margin-top:8px">Khách bị out: chỉ cần mở lại link, nhập mã phòng, chọn đúng nhân vật cũ. Nếu máy cũ vẫn đang giữ vai (online) mà khách đổi sang máy khác, bấm <b>Giải phóng</b> để máy mới vào được — dữ liệu fan, tin nhắn vẫn giữ nguyên.</div></div>
      <div class="sec-title">Khác</div>
      <div class="card stack"><div class="row wrap"><a class="btn ghost sm" href="/print" target="_blank">In mã QR (kịch bản & thẻ quảng cáo)</a>
        <button class="btn ghost sm" data-a="theme">${dark ? "Giao diện sáng" : "Giao diện tối"}</button>
        <button class="btn ghost sm" data-a="leave">Rời phòng (về màn hình chính)</button></div>
        <button class="btn block" data-a="close" ${v.closed ? "disabled" : ""}>${v.closed ? "Đã đóng game" : "Đóng game"}</button></div>`;
  }

  /* ================================================================ sự kiện */
  setInterval(() => G.$$("[data-deadline]").forEach((el) => {
    const dl = Number(el.dataset.deadline);
    el.textContent = dl && S.conn ? Math.max(0, Math.ceil(dl - S.conn.now())) + "s" : "";
  }), 500);

  app.addEventListener("click", (e) => {
    const el = e.target.closest("[data-a]");
    if (!el || el.tagName === "SELECT" || el.tagName === "INPUT") return;
    if (el.tagName === "A") e.preventDefault();
    act(el.dataset.a, el);
  });
  app.addEventListener("change", (e) => {
    const el = e.target.closest("[data-a]");
    if (!el) return;
    if (el.tagName === "SELECT" || el.tagName === "INPUT") act(el.dataset.a, el);
  });
  app.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("input[data-a=fanset]")) e.target.blur();
    if (e.key === "Enter" && e.target.id === "rpin") act("login");
    if (e.key === "Enter" && e.target.id === "pin2") act("create");
  });
  app.addEventListener("input", (e) => {
    if (e.target.matches("[data-a=vol]")) { audio.vol = Number(e.target.value); audio.el.volume = audio.vol; store.set("ghoh.dm.vol", audio.vol); }
  });

  const run = (name, args, ok) => G.run(S.conn, name, args, ok);

  async function act(a, el) {
    const d = el?.dataset || {};
    switch (a) {
      /* trang chủ DM */
      case "create": {
        const p1 = G.$("#pin1").value.trim(), p2 = G.$("#pin2").value.trim();
        if (!/^\d{4,8}$/.test(p1)) return toast("PIN gồm 4–8 chữ số.", "err");
        if (p1 !== p2) return toast("Hai lần nhập PIN không khớp.", "err");
        try { const r = await G.api("/api/rooms", { pin: p1 }); saveRoom(r.code, r.dmToken); toast("Đã tạo phòng " + r.code, "ok"); S.tab = "flow"; connect(r.code, r.dmToken); }
        catch (e) { toast(e.message, "err"); }
        return;
      }
      case "login": {
        const code = G.$("#rcode").value.trim(), pin = G.$("#rpin").value.trim();
        try { const r = await G.api(`/api/rooms/${code}/dm`, { pin }); saveRoom(r.code, r.dmToken); connect(r.code, r.dmToken); }
        catch (e) { toast(e.message, "err"); }
        return;
      }
      case "resume": return connect(d.code, rooms()[d.code].token);
      case "forget": dropRoom(d.code); return render(true);
      case "leave": S.conn && S.conn.close(); stopAudio(); S.screen = "home"; S.view = null; history.replaceState(null, "", "/dm"); return render(true);
      case "theme": {
        const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = t; store.set("ghoh.dm.theme", t); return render(true);
      }
      /* điều hướng */
      case "tab": S.tab = d.tab; store.set("ghoh.dm.tab", d.tab); render(true); return window.scrollTo(0, 0);
      case "panel": S.panel = d.s; S.tab = "ctrl"; render(true); return window.scrollTo(0, 0);
      case "toggle": S.flow[d.k] = !S.flow[d.k]; delete S.open[d.k]; store.set("ghoh.dm.flow." + S.code, S.flow); return render(true);
      case "peek": S.open[d.k] = true; return render(true);
      case "jumpcur": { const el2 = G.$(".step.cur"); el2 && el2.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
      /* giai đoạn */
      case "openstage": {
        const s = C().stageMap[d.s];
        if (!(await G.confirmBox(`Mở “${s.name}”?`, "Thao tác này cập nhật ngay trên điện thoại của người chơi.", "Mở giai đoạn"))) return;
        if (await run("open_stage", { stage: d.s }, "Đã mở " + s.name)) { S.panel = d.s; if (S.tab !== "flow") S.tab = "ctrl"; render(true); }
        return;
      }
      case "zombie":
        if (!(await G.confirmBox("Xóa fan ảo?", `Trừ ${fmt(C().config.zombieFans)} fan của người đang đóng Huyện lệnh.`, "Xóa fan ảo"))) return;
        return run("zombie", {}, "Đã xóa fan ảo");
      case "bestDrinker": return run("best_drinker", { charId: el.value || null });
      case "rewardDrinker": return run("reward_best_drinker", {}, "Đã cộng 50 fan");
      case "like": return run("like", { postId: d.id });
      case "g2c": return run("g2_count", { charId: d.c, d: Number(d.d) });
      case "g2settle": if (await G.confirmBox("Phát fan Trò chơi 2?", "Chỉ phát được một lần.", "Phát fan")) run("g2_settle", {}, "Đã phát fan"); return;
      case "g3g": return run("g3_group", { charId: d.c, group: Number(d.g) });
      case "g3form": return run("g3_form", {}, "Đã lập nhóm & gửi video");
      case "g3c": return run("g3_count", { group: d.g, d: Number(d.d) });
      case "g3settle": if (await G.confirmBox("Phát fan Trò chơi 3?", "Chỉ phát được một lần.", "Phát fan")) run("g3_settle", {}, "Đã phát fan"); return;
      case "g4set": return run("g4_set", { charId: d.c, play: d.p, role: el.value || null });
      case "g4settle": if (await G.confirmBox("Xác nhận tất cả các nhóm đã diễn xong?", "Hệ thống sẽ cộng fan theo vai đã ghi.", "Xác nhận phát")) run("g4_settle", {}, "Đã phát fan"); return;
      case "pad": return openPad();
      case "force": return run("swap_force", { role: d.r || null });
      case "assign": return el.value && run("g5_assign", { charId: d.c, code: el.value });
      case "unassign": return run("g5_unassign", { charId: d.c, code: d.code });
      case "g5confirm": if (await G.confirmBox("Xác nhận chèn quảng cáo?", "Kịch bản có quảng cáo sẽ gửi tới mọi người. Sau đó không đổi quảng cáo được nữa.", "Xác nhận chèn")) run("g5_confirm", {}, "Đã chèn quảng cáo"); return;
      case "g5settle": return run("g5_settle", {}, "Đã kết toán");
      case "award": return run("awards_set", { field: d.f, value: el.value || null });
      case "abstract": {
        const cur = game("awards").abstract;
        let next = cur.includes(d.c) ? cur.filter((x) => x !== d.c) : [...cur, d.c];
        if (next.length > 2) { toast("Tối đa 2 người.", "err"); next = next.slice(-2); }
        return run("awards_set", { field: "abstract", value: next });
      }
      case "awardsettle": if (await G.confirmBox("Kết toán giải thưởng?", "Đã trao xong tất cả giải và công bố người đi Cannes chưa?", "Kết toán")) run("awards_settle", {}, "Đã kết toán"); return;
      case "close":
        if (await G.confirmBox("Đóng game?", "Điện thoại người chơi sẽ hiện màn đánh giá. Sau khi đóng không thể mở lại.", "Đóng game", true)) run("close", {}, "Đã đóng game");
        return;
      case "release":
        if (await G.confirmBox("Giải phóng nhân vật?", `${G.charName(d.c)} sẽ bị thoát khỏi máy hiện tại. Dữ liệu vẫn giữ nguyên, có thể vào lại từ máy khác.`, "Giải phóng")) run("release", { charId: d.c }, "Đã giải phóng");
        return;
      /* fan */
      case "reason": S.reason = d.r; return render(true);
      case "stepv": S.step = Number(d.n); return render(true);
      case "fan": return run("fan_adjust", { charId: d.c, delta: Number(d.d) * S.step, reason: S.reason });
      case "fanset": {
        const val = parseInt(el.value, 10);
        if (Number.isNaN(val)) return render(true);
        if (val === P(d.c).fans) return;
        return run("fan_set", { charId: d.c, value: val, reason: S.reason });
      }
      case "undo": if (await G.confirmBox("Hoàn tác?", "Hoàn tác thao tác fan gần nhất.", "Hoàn tác")) run("undo", {}, "Đã hoàn tác"); return;
      /* âm thanh */
      case "bgm": return playBgm(d.n);
      case "bgmt": {
        const b = C().bgm.find((x) => x.n === Number(d.n));
        if (audio.label && audio.label.includes(`BGM ${b.n} ·`)) stopAudio(); else playBgm(d.n);
        return render(true);
      }
      case "emo": {
        const em = C().emotions.find((x) => x.id === d.id);
        if (audio.label === em.name) stopAudio(); else playFile(em.file, em.name, "emo");
        return render(true);
      }
      case "stopall": stopAudio(); return render(true);
    }
  }

  boot();
})();
