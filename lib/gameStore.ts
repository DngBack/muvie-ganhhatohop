import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { createHash, randomBytes, randomInt } from "node:crypto";
import gameContent from "@/content/game.json";

const content = gameContent as {
  characters: any[]; roles: any[]; plays: any[]; rumors: any[]; mimes: any[]; stages: any[]; ads: any[];
  awardsText: Record<string, { title: string; quote?: string }>;
  [key: string]: any;
};

export type RoomState = Record<string, any> & {
  code: string; updatedAt: number; ledger: any[]; feed: any[];
  players: Record<string, any>; games: Record<string, any>; opened: Record<string, any>;
  messages: Record<string, any[]>; drafts: Record<string, any[]>; share: Record<string, any[]>;
  roleOf: Record<string, string>; badges: Record<string, any[]>;
};

/** Lỗi luật chơi: thông báo được hiển thị nguyên văn cho người dùng. */
export class GameError extends Error {}

const NOT_CONFIGURED = "Supabase chưa được cấu hình trên server.";
/** Lý do ghi sổ cho fan khởi điểm; lệnh hoàn tác bỏ qua các dòng này. */
const START_FANS = "Fan ban đầu";
const ONLINE_SECONDS = 45;
export type Seen = Record<string, number>;

function admin() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error(NOT_CONFIGURED);
  return supabase;
}

/** Ghi nhận máy `who` (charId hoặc "dm") vừa hoạt động; trả về bảng thời điểm hoạt động gần nhất. */
// Trạng thái online chỉ để hiển thị: lỗi ở đây (vd. chưa chạy migration) không được làm hỏng request.
export async function touchPresence(code: string, who: string): Promise<Seen> {
  try {
    const { data, error } = await admin().rpc("touch_game_room", { room_code: code, who });
    if (error) throw error;
    return (data as Seen) || {};
  } catch (e) {
    console.warn("Presence unavailable (run migration 202612100001_room_presence.sql)", (e as Error).message);
    return {};
  }
}

export async function readPresence(code: string): Promise<Seen> {
  try {
    const { data, error } = await admin().from("game_rooms").select("seen").eq("code", code).maybeSingle();
    if (error) throw error;
    return ((data as { seen?: Seen } | null)?.seen) || {};
  } catch {
    return {};
  }
}

export function onlineIds(seen: Seen): Set<string> {
  const now = Date.now() / 1000;
  return new Set(Object.entries(seen).filter(([, t]) => now - Number(t) < ONLINE_SECONDS).map(([who]) => who));
}

/** Danh sách người chơi công khai (dùng cho màn chọn vai và bảng DM). */
export function publicPlayers(state: RoomState, online: Set<string>) {
  return content.characters.map((c) => {
    const p = state.players[c.id];
    return { id: c.id, joined: !!p, claimed: !!p?.token, online: !!p?.token && online.has(c.id), fans: p?.fans ?? null, role: state.roleOf[c.id], badges: state.badges[c.id] || [] };
  });
}

export async function getRoom(code: string): Promise<RoomState | null> {
  const supabase = admin();
  const { data, error } = await supabase.rpc("mutate_game_room", { room_code: code, payload: { mode: "read" } });
  if (error) throw error;
  if (!data) return null;
  const state = data as RoomState;
  if (Date.now() / 1000 - Number(state.updatedAt || 0) > 3 * 24 * 3600) {
    await supabase.from("game_rooms").delete().eq("code", code);
    return null;
  }
  return state;
}

export async function requireRoomToken(state: RoomState, token: string | null) {
  if (!token) return null;
  if ((state.dmTokens || []).includes(token)) return { kind: "dm" as const, charId: null };
  for (const [charId, player] of Object.entries(state.players || {}) as Array<[string, any]>) {
    if (player.token === token) return { kind: "player" as const, charId };
  }
  return null;
}

async function broadcastRoomState(state: RoomState) {
  const supabase = admin();
  const updated = Number(state.updatedAt || Date.now() / 1000);
  const tokens = [...(state.dmTokens || []), ...Object.values(state.players || {}).map((p: any) => p.token).filter(Boolean)];
  const results = await Promise.all(tokens.map(async (token) => {
    const channel = supabase.channel(`room:${state.code}:${token}`, { config: { private: true } });
    try { return await channel.httpSend("state", { updatedAt: updated }); }
    finally { await supabase.removeChannel(channel); }
  }));
  for (const result of results) if (!result.success) console.error("Realtime broadcast failed", result.error);
}

function id(prefix: string) { return `${prefix}${randomBytes(4).toString("hex")}`; }
function error(message: string): never { throw new GameError(message); }
function player(state: RoomState, cid: string) { return state.players[cid]; }
function fans(state: RoomState, cid: string) { return Number(player(state, cid)?.fans || 0); }
function addFans(state: RoomState, changes: Array<[string, number]>, reason: string, notify = true, batch = id("b")) {
  for (const [cid, raw] of changes) {
    const delta = Number(raw);
    if (!player(state, cid) || !delta) continue;
    state.players[cid].fans += delta;
    state.ledger.push({ id: id("l"), t: Date.now() / 1000, charId: cid, delta, reason, batch, undone: false });
    if (notify) message(state, cid, "fanbot", "fan", `${reason}: ${delta > 0 ? "+" : ""}${delta.toLocaleString("vi-VN")} fan. Tổng hiện tại: ${fans(state, cid).toLocaleString("vi-VN")} fan.`, { delta });
  }
}
function message(state: RoomState, cid: string, thread: string, kind: string, text = "", data = {}, sender: string | null = null) {
  state.messages[cid].push({ id: id("m"), t: Date.now() / 1000, thread, kind, text, data, sender, read: false });
}
function draft(state: RoomState, cid: string, kind: string, img: string | null, caption: string, extra = {}) {
  state.drafts[cid] = state.drafts[cid].filter((x: any) => x.kind !== kind);
  state.drafts[cid].push({ id: id("d"), kind, img, caption, extra, t: Date.now() / 1000 });
}
/** Kích hoạt tài khoản đoàn phim cho người chơi (giống `_welcome` của engine Python). */
function welcome(state: RoomState, cid: string) {
  draft(state, cid, "fans", content.posts.fans.img, content.posts.fans.caption);
  message(state, cid, "director", "text", "Chào mừng bạn đến với đoàn phim 《Gánh hát ô hợp》! Tài khoản của bạn sẽ cập nhật theo tiến trình bộ phim. Nhớ like cho đạo diễn nhé!");
  message(state, cid, "fanbot", "text", `Tài khoản đã kích hoạt. Số fan hiện tại: ${fans(state, cid).toLocaleString("vi-VN")} fan.`);
}

/** Người chơi nhận vai hoặc vào lại vai. Trả về token của máy. */
export function joinRoom(state: RoomState, charId: string, token: string | null, online: Set<string>) {
  if (state.closed) error("Phòng này đã đóng game.");
  const character = content.characters.find((c) => c.id === charId);
  if (!character) error("Nhân vật không tồn tại.");
  const own = playerByToken(state, token);
  if (own && own !== charId) error("Máy này đang vào vai khác trong phòng. Hãy thoát vai cũ trước.");
  const p = state.players[charId];
  if (!p) {
    state.players[charId] = { id: charId, token: randomBytes(24).toString("base64url"), fans: 0, joinedAt: Date.now() / 1000 };
    addFans(state, [[charId, character.startFans]], START_FANS, false);
    if (state.opened.fans) welcome(state, charId);
    return state.players[charId].token as string;
  }
  if (p.token && p.token === token) return token;
  if (p.token && online.has(charId)) error("Nhân vật này đang có người dùng. Nếu đó là máy cũ của bạn, hãy nhờ DM bấm “Giải phóng” trong tab Phòng.");
  // Vào lại trên máy mới: cấp token mới, giữ nguyên dữ liệu.
  p.token = randomBytes(24).toString("base64url");
  return p.token as string;
}
function game(state: RoomState, key: string) { const g = state.games[key]; if (!g) error("Giai đoạn này chưa được mở."); return g; }
function top(state: RoomState, gender: string) {
  const candidates = content.characters.filter((c) => c.gender === gender && state.players[c.id]);
  return candidates.sort((a, b) => fans(state, b.id) - fans(state, a.id))[0]?.id || null;
}
function awardTitles(state: RoomState, cid: string) {
  const g = state.games.awards; if (!g) return [];
  const t = content.awardsText;
  const titles = ["female", "male", "actor"].filter((k) => g[k] === cid).map((k) => t[k].title);
  if (g.abstract.includes(cid)) titles.push(t.abstract.title);
  if (!titles.length) titles.push(t.redcarpet.title);
  return titles;
}

export function makeView(state: RoomState, role: "dm" | "player", charId: string | null, online: Set<string> = new Set()) {
  const players = publicPlayers(state, online);
  const base: any = { code: state.code, stage: state.stage, opened: Object.keys(state.opened), closed: state.closed, serverNow: Date.now() / 1000, players, role };
  if (role === "dm") return Object.assign(base, {
    notes: state.notes, ledger: state.ledger.slice(-200), feed: state.feed, games: state.games,
    drafts: Object.fromEntries(Object.entries(state.drafts).map(([k, v]: any) => [k, v.length])),
    share: Object.fromEntries(Object.entries(state.share).map(([k, v]: any) => [k, v.length])),
    feedback: state.feedback, ugc: state.ugc,
  });
  if (!charId || !state.players[charId]) error("Phiên đăng nhập không hợp lệ.");
  const pub: any = {};
  if (state.games.g3) { const g = state.games.g3; pub.g3 = { group: g.groups[charId], formed: g.formed, mates: Object.keys(g.groups).filter((c) => c !== charId && g.groups[c] && g.groups[c] === g.groups[charId]) }; }
  if (state.games.g4) pub.g4 = { mine: state.games.g4.assign[charId] || {} };
  for (const rnd of [1, 2]) if (state.games[`swap${rnd}`]) pub[`swap${rnd}`] = state.games[`swap${rnd}`];
  if (state.games.g5) { const g = state.games.g5; pub.g5 = { mine: g.ads[charId] || [], confirmed: g.confirmed, settled: g.settled, slots: g.confirmed ? g.slots : {} }; }
  if (state.games.awards?.settled) pub.awards = state.games.awards;
  return Object.assign(base, {
    me: charId, social: !!state.opened.fans, feed: state.opened.fans ? state.feed : [],
    messages: state.opened.fans ? state.messages[charId] : [], drafts: state.opened.fans ? state.drafts[charId] : [],
    games: pub, share: state.share[charId].length, ugc: state.ugc[charId] || null, feedback: state.feedback[charId] || null,
  });
}

export function applyAction(state: RoomState, kind: "dm" | "player", charId: string | null, name: string, a: any) {
  const ts = Date.now() / 1000;
  const joined = content.characters.map((c) => c.id).filter((c) => state.players[c]);
  const action = (valid: boolean, msg: string) => { if (!valid) error(msg); };
  if (kind === "player" && state.closed && name !== "feedback") error("Phòng đã đóng game.");
  if (kind === "dm") {
    switch (name) {
      case "release": action(!!state.players[a.charId], "Người chơi chưa vào phòng."); state.players[a.charId].token = null; return;
      case "open_stage": {
        action(content.stages.some((s) => s.id === a.stage), "Giai đoạn không tồn tại."); action(!state.closed, "Phòng đã đóng.");
        if (state.opened[a.stage]) { state.stage = a.stage; return; }
        state.opened[a.stage] = ts; state.stage = a.stage;
        switch (a.stage) {
          case "fans": state.feed.push({ id: id("p"), t: ts, author: "director", img: "img/poster.jpg", caption: content.posts.fans.caption, likes: [], kind: "director" }); for (const c of joined) welcome(state, c); break;
          case "g2": state.games.g2 = { counts: Object.fromEntries(content.characters.map(c=>[c.id,0])), settled:false }; break;
          case "rumors": { const pool=[...content.rumors]; const assign:Record<string,string[]>={}; for(const c of content.characters){ const picks=pool.filter(r=>r.about!==c.id).slice(0,2); assign[c.id]=picks.map(r=>r.id); for(const r of picks){pool.splice(pool.indexOf(r),1);message(state,c.id,`rumor:${r.id}`,"text",r.text,{},r.from);} } state.games.rumors={assign}; break; }
          case "g3": state.games.g3={ groups:Object.fromEntries(content.characters.map(c=>[c.id,null])),formed:false,counts:{"1":0,"2":0,"3":0},settled:false,clips:{} }; break;
          case "g4": state.games.g4={assign:Object.fromEntries(content.characters.map(c=>[c.id,{}])),settled:false}; for(const c of joined) for(const pl of content.plays) message(state,c,"director","video",pl.name,{src:pl.video,title:pl.name}); break;
          case "swap1": case "swap2": { const rnd=a.stage==="swap1"?1:2; const order=content.characters.map(c=>c.id).sort((x,y)=>fans(state,x)-fans(state,y)); const g:any=state.games[`swap${rnd}`]={round:rnd,order,idx:0,picks:{},done:false,deadline:ts+content.config.swapSeconds}; for(const c of order) if(!state.players[c])g.picks[c]=content.roles.find((r:any)=>!Object.values(g.picks).includes(r.id))?.id; while(g.idx<order.length&&g.picks[order[g.idx]])g.idx++; g.done=g.idx>=order.length; break; }
          case "g5": state.games.g5={ads:Object.fromEntries(content.characters.map(c=>[c.id,[]])),order:[],slots:{},confirmed:false,settled:false}; break;
          case "adrev": { const amounts=Object.fromEntries(joined.map(c=>[c,Math.floor((content.config.adRevenueMin+Math.random()*(content.config.adRevenueMax-content.config.adRevenueMin+1))/10)*10]));state.games.adrev={amounts};addFans(state,Object.entries(amounts) as Array<[string,number]>,"Doanh thu quảng cáo — Kim chủ đẩy lượt xem");break; }
          case "awards": state.games.awards={female:top(state,"nữ"),male:top(state,"nam"),actor:"vanminh",abstract:[],settled:false};break;
          case "ending": for(const c of joined)message(state,c,"director","text","Hành trình này tuy đã kết thúc, nhưng câu chuyện thuộc về các bạn vẫn còn tiếp tục!");break;
        } return;
      }
      case "fan_adjust": case "fan_set": { action(!!state.players[a.charId],"Người chơi này chưa vào phòng."); const d=name==="fan_set"?Number(a.value)-fans(state,a.charId):Number(a.delta); addFans(state,[[a.charId,d]],a.reason||"Đạo diễn điều chỉnh"); return; }
      case "zombie": { const c=content.characters.find(x=>state.roleOf[x.id]==="huyenlenh")?.id||"truong";addFans(state,[[c,-content.config.zombieFans]],"Xóa fan ảo (zombie fan)");return; }
      case "best_drinker": state.notes.bestDrinker=a.charId||null;return;
      case "reward_best_drinker": action(!!state.notes.bestDrinker,"Chưa chọn người mời rượu xuất sắc.");addFans(state,[[state.notes.bestDrinker,50]],"Fan ủng hộ màn mời rượu");return;
      case "undo": {const last=[...state.ledger].reverse().find(x=>!x.undone&&x.reason!==START_FANS&&!x.reason.startsWith("Hoàn tác"));action(!!last,"Không còn thao tác nào để hoàn tác.");const batch=state.ledger.filter(x=>x.batch===last.batch&&!x.undone);for(const x of batch)x.undone=true;addFans(state,batch.map(x=>[x.charId,-x.delta]),`Hoàn tác: ${batch[0].reason}`);return;}
      case "g2_count": {const g=game(state,"g2");g.counts[a.charId]=Math.max(0,(g.counts[a.charId]||0)+Number(a.d));return;}
      case "g2_settle": {const g=game(state,"g2");action(!g.settled,"Trò chơi 2 đã phát fan rồi.");addFans(state,Object.entries(g.counts).map(([c,n])=>[c,Number(n)*content.config.g2PerCorrect]),"Trò chơi 2: Đố cảnh lộ lỗi");g.settled=true;return;}
      case "g3_group": {const g=game(state,"g3");action(!g.formed,"Đã lập nhóm rồi.");g.groups[a.charId]=a.group?String(a.group):null;return;}
      case "g3_form": {const g=game(state,"g3");action(!g.formed,"Đã lập nhóm rồi.");const counts={"1":0,"2":0,"3":0};for(const c of content.characters){const gr=g.groups[c.id];action(["1","2","3"].includes(String(gr)),`Chưa chọn nhóm cho ${c.name}.`);counts[gr as keyof typeof counts]++;}action(Object.values(counts).every(n=>n===2),"Mỗi nhóm phải có đúng 2 người.");const mimeContent=content.mimes; for(const c of content.characters){const gr=g.groups[c.id],idx=content.characters.filter(x=>g.groups[x.id]===gr).findIndex(x=>x.id===c.id),clip=mimeContent[(Number(gr)-1)*2+idx];g.clips[c.id]=clip.n;message(state,c.id,"director","text",`Bạn ở NHÓM ${gr}. Hãy xem đoạn phim cùng bạn diễn.`);message(state,c.id,"director","video",`Đoạn ${clip.n}`,{src:clip.video,title:`Kịch câm — đoạn ${clip.n}`,secret:`${clip.film} — ${clip.scene}`});}g.formed=true;return;}
      case "g3_count": {const g=game(state,"g3");g.counts[String(a.group)]=Math.max(0,(g.counts[String(a.group)]||0)+Number(a.d));return;}
      case "g3_settle": {const g=game(state,"g3");action(g.formed,"Chưa lập nhóm.");action(!g.settled,"Trò chơi 3 đã phát fan rồi.");addFans(state,Object.entries(g.groups).filter(([,gr])=>gr).map(([c,gr])=>[c,Number(g.counts[gr as string])*content.config.g3PerCorrect]),"Trò chơi 3: Kịch câm");g.settled=true;return;}
      case "g4_set": {const g=game(state,"g4");action(!g.settled,"Trò chơi 4 đã kết toán.");const pl=content.plays.find(p=>p.id===a.play);action(!!pl,"Vở diễn không tồn tại.");if(a.role){action(pl.roles.some((r:any)=>r.id===a.role),"Vai không thuộc vở này.");action(!Object.entries(g.assign).some(([c,m]:any)=>c!==a.charId&&m[a.play]===a.role),"Vai này đã giao cho người khác.");g.assign[a.charId][a.play]=a.role;}else delete g.assign[a.charId][a.play];return;}
      case "g4_settle": {const g=game(state,"g4");action(!g.settled,"Trò chơi 4 đã kết toán.");const changes=Object.entries(g.assign).map(([c,m]:any)=>[c,Object.entries(m).reduce((sum,[p,r])=>sum+Number(content.plays.find((x:any)=>x.id===p)?.roles.find((role:any)=>role.id===r)?.fans||0),0)] as [string,number]);addFans(state,changes,"Trò chơi 4: Diễn kịch bản theo vai");g.settled=true;return;}
      case "swap_force": {const rnd=state.games.swap2&&!state.games.swap2.done?2:1,g=state.games[`swap${rnd}`];action(!!g&&!g.done,"Hiện không có lượt đổi vai.");const cid=g.order[g.idx],free=content.roles.filter(r=>!Object.values(g.picks).includes(r.id));const role=a.role||free[Math.floor(Math.random()*free.length)]?.id;action(free.some(r=>r.id===role),"Vai này đã có người chọn.");g.picks[cid]=role;g.idx++;while(g.idx<g.order.length&&g.picks[g.order[g.idx]])g.idx++;addFans(state,[[cid,content.castBonus[role]]],`Đổi vai lần ${rnd}: fan của ${content.roles.find(r=>r.id===role).name} theo dõi bạn`);if(g.idx>=g.order.length){g.done=true;for(const [c,r] of (Object.entries(g.picks) as Array<[string,string]>)){state.roleOf[c]=r;if(state.players[c])draft(state,c,"swap",`img/roles/${r}.jpg`,content.posts.swap.caption.replace("{role}",content.roles.find(x=>x.id===r).name),{role:r});}}return;}
      case "g5_assign": case "g5_unassign": {const g=game(state,"g5");let code=String(a.code||"").trim().toUpperCase().replaceAll(" ","");if(/^\d+$/.test(code))code=`QC${String(Number(code)).padStart(2,"0")}`;action(!!content.ads.find((x:any)=>x.code===code),"Mã quảng cáo không đúng.");action(!g.confirmed,"Đạo diễn đã chốt quảng cáo rồi.");if(name==="g5_unassign"){g.ads[a.charId]=g.ads[a.charId].filter((c:string)=>c!==code);g.order=g.order.filter((c:string)=>c!==code);return;}const owner=Object.entries(g.ads).find(([,xs]:any)=>xs.includes(code));action(!owner,"Quảng cáo này đã được nhận.");action(g.ads[a.charId].length<2,"Mỗi người chỉ được 2 quảng cáo.");g.ads[a.charId].push(code);g.order.push(code);const ad=content.ads.find((x:any)=>x.code===code);message(state,a.charId,"director","ad",`${ad.brand} — ${ad.slogan}`,{code});return;}
      case "g5_confirm": {const g=game(state,"g5");action(!g.confirmed,"Đã chốt quảng cáo rồi.");action(g.order.length>0,"Chưa có ai quét quảng cáo.");const owner=Object.fromEntries(Object.entries(g.ads).flatMap(([c,xs]:any)=>xs.map((x:any)=>[x,c])));g.slots=Object.fromEntries(g.order.slice(0,12).map((code:string,i:number)=>[String(i+1),{code,charId:owner[code]}]));g.confirmed=true;return;}
      case "g5_settle": {const g=game(state,"g5");action(g.confirmed,"Hãy xác nhận chèn trước.");action(!g.settled,"Đã kết toán rồi.");g.settled=true;for(const [c,xs] of Object.entries(g.ads) as any){if(state.players[c]&&xs.length){const brands=xs.map((x:string)=>content.ads.find(y=>y.code===x).brand).join(" & ");draft(state,c,"ad",null,content.posts.ad.caption.replace("{brands}",brands),{ads:xs});}}return;}
      case "awards_set": {const g=game(state,"awards");action(!g.settled,"Đã kết toán giải thưởng.");if(a.field==="abstract")g.abstract=(a.value||[]).filter((c:string)=>content.characters.some(x=>x.id===c)).slice(0,2);else if(["female","male","actor"].includes(a.field))g[a.field]=content.characters.some((c:any)=>c.id===a.value)?a.value:null;else error("Giải không hợp lệ.");return;}
      case "awards_settle": {const g=game(state,"awards");action(!g.settled,"Đã kết toán.");g.settled=true;for(const c of joined){const titles=awardTitles(state,c);state.badges[c]=titles;draft(state,c,"award",`img/roles/${state.roleOf[c]}.jpg`,content.posts.award.caption.replace("{title}",titles.join(" · ")),{titles});message(state,c,"director","text",`Danh hiệu của bạn: ${titles.join(" · ")}.`);}return;}
      case "like": like(state,"director",a.postId);return;
      case "close": state.closed=true;state.closedAt=ts;return;
      default: error("Thao tác không hợp lệ.");
    }
  }
  if (!charId) error("Phiên người chơi không hợp lệ.");
  switch(name){
    case "publish": {const list=state.drafts[charId],dr=list.find(x=>x.id===a.draftId);action(!!dr,"Bài nháp không còn.");state.drafts[charId]=list.filter(x=>x.id!==a.draftId);state.feed.push({id:id("p"),t:ts,author:charId,img:dr.img,caption:dr.caption,likes:[],kind:dr.kind,extra:dr.extra,role:state.roleOf[charId]});return;}
    case "like": like(state,charId,a.postId);return;
    case "read": for(const m of state.messages[charId])if(m.thread===a.thread)m.read=true;return;
    case "swap_pick": {const g=state.games.swap2&&!state.games.swap2.done?state.games.swap2:state.games.swap1;action(!!g&&!g.done,"Hiện không có lượt đổi vai.");action(g.order[g.idx]===charId,"Chưa tới lượt bạn chọn.");const free=content.roles.filter(r=>!Object.values(g.picks).includes(r.id));action(free.some(r=>r.id===a.role),"Vai này đã có người chọn.");g.picks[charId]=a.role;g.idx++;while(g.idx<g.order.length&&g.picks[g.order[g.idx]])g.idx++;addFans(state,[[charId,content.castBonus[a.role]]],`Đổi vai lần ${g.round}: fan theo dõi bạn`);if(g.idx>=g.order.length){g.done=true;for(const [c,r] of (Object.entries(g.picks) as Array<[string,string]>)){state.roleOf[c]=r;if(state.players[c]){const role=content.roles.find(x=>x.id===r)?.name||r;draft(state,c,"swap",`img/roles/${r}.jpg`,content.posts.swap.caption.replace("{role}",role),{role:r});if(g.round===2)message(state,c,"director","text",`Vai cuối của bạn: ${role}. Hãy đến gặp đạo diễn nhận kịch bản cuối và đạo cụ bí mật.`);}}}return;}
    case "claim_ad": {applyAction(state,"dm",null,"g5_assign",{charId,code:a.code});return;}
    case "ugc": state.ugc[charId]={name:String(a.name||"").slice(0,40),slogan:String(a.slogan||"").slice(0,80),photo:Number(a.photo||0)};return;
    case "feedback": state.feedback[charId]={stars:Math.max(1,Math.min(5,Number(a.stars)||5)),text:String(a.text||"").slice(0,500),t:ts};return;
    default:error("Thao tác không hợp lệ.");
  }
}

function like(state: RoomState, who: string, postId: string) {
  const post=state.feed.find(x=>x.id===postId); if(!post) error("Bài đăng không tồn tại.");
  if(post.author===who) error("Không tự like bài của mình được nha!");
  const at=post.likes.indexOf(who); if(at>=0){post.likes.splice(at,1);if(state.players[post.author])addFans(state,[[post.author,-content.config.fanPerLike]],"Bị bỏ like",false);}else{post.likes.push(who);if(state.players[post.author])addFans(state,[[post.author,content.config.fanPerLike]],`${who==="director"?"Đạo diễn":content.characters.find(c=>c.id===who)?.name} đã like bài của bạn`);}
}

export function playerByToken(state: RoomState, token: string | null) {
  if (!token) return null;
  return (Object.entries(state.players) as Array<[string, any]>).find(([, p]) => p.token === token)?.[0] || null;
}

/** Đọc phòng cho một máy, đồng thời ghi nhận máy đó đang online (nhịp tim). */
export async function loadView(code: string, token: string) {
  const state = await getRoom(code);
  if (!state) return null;
  const auth = await requireRoomToken(state, token);
  if (!auth) return null;
  const online = onlineIds(await touchPresence(code, auth.charId ?? "dm"));
  return { state, auth, view: makeView(state, auth.kind, auth.charId, online) };
}

/** Bạn bè trợ lực qua trang /h. Trả về số lượt đã nhận. */
export function applyHelp(state: RoomState, charId: string, helperId: string) {
  if (!state.players[charId]) error("Người chơi chưa vào phòng.");
  if (!state.opened.fans) error("Đoàn phim chưa mở tài khoản.");
  const list: string[] = state.share[charId] || [];
  if (list.includes(helperId)) error("Bạn đã trợ lực cho người này rồi.");
  if (list.length >= content.config.shareMax) error("Người này đã nhận đủ lượt trợ lực rồi.");
  list.push(helperId);
  state.share[charId] = list;
  addFans(state, [[charId, content.config.shareBonus]], `Bạn bè trợ lực (lần ${list.length})`);
  return list.length;
}

export async function withLockedRoom<T>(code: string, work: (state: RoomState) => Promise<T> | T, token = "", context: Record<string, any> = {}): Promise<T | null> {
  const supabase = admin();
  for (let attempt = 0; attempt < 5; attempt++) {
    const state = await getRoom(code);
    if (!state) return null;
    const expectedUpdatedAt = state.updatedAt;
    const result = await work(state);
    state.updatedAt = Math.max(Date.now() / 1000, expectedUpdatedAt + 0.001);
    const { data, error } = await supabase.rpc("mutate_game_room", {
      room_code: code,
      payload: { mode: "mutate", token, state, expectedUpdatedAt, ...context },
    });
    if (error) throw error;
    if (data?.conflict) continue;
    if (!data) return null;
    await broadcastRoomState(state);
    return result;
  }
  throw new GameError("Phòng đang có nhiều thao tác cùng lúc. Vui lòng thử lại.");
}

export function hashPin(salt: string, pin: string) {
  return createHash("sha256").update(`${salt}:${pin}`).digest("hex");
}

export function makeRoom(code: string, pin: string, dmToken: string): RoomState {
  const salt = randomBytes(8).toString("hex");
  const now = Date.now() / 1000;
  const ids = content.characters.map((c: any) => c.id);
  const roleOf = Object.fromEntries(content.characters.map((c: any) => [c.id, c.startRole]));
  return {
    code, createdAt: now, updatedAt: now, pinSalt: salt, pinHash: hashPin(salt, pin), dmTokens: [dmToken],
    stage: "lobby", opened: { lobby: now }, closed: false, notes: { bestDrinker: null },
    players: {}, ledger: [], messages: Object.fromEntries(ids.map((id: string) => [id, []])),
    drafts: Object.fromEntries(ids.map((id: string) => [id, []])), feed: [],
    share: Object.fromEntries(ids.map((id: string) => [id, []])), games: {}, ugc: {}, feedback: {},
    badges: Object.fromEntries(ids.map((id: string) => [id, []])), roleOf,
  };
}

/** Tạo phòng mới với mã 8 chữ số ngẫu nhiên; thử lại khi trùng mã. */
export async function createRoom(pin: string) {
  const supabase = admin();
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = String(randomInt(10_000_000, 100_000_000));
    const dmToken = randomBytes(24).toString("base64url");
    const { error: createError } = await supabase.rpc("mutate_game_room", { room_code: code, payload: { mode: "create", state: makeRoom(code, pin, dmToken) } });
    if (createError?.code === "23505") continue;
    if (createError) throw createError;
    return { code, dmToken };
  }
  throw new Error("ROOM_CODE_EXHAUSTED");
}
