/*!
 * game-tweaks.js — 玩法反馈回路（不改源码、不加任何界面）
 *
 *  ① 心动值参与抽卡权重        按 status 栏里的「心动值」实时加权
 *  ② 惩罚池接事件（211 张复活） 击落 / 放过 → 下一张强制抽惩罚
 *  ③ 三幕结构                  回合数决定星级上限
 *  ⑤ 放过要付代价              点「放过」记一次债
 *  ⑧ 部位去重                  最近 3 张的部位降权
 *  ⑪ 整屏跟 heat 升温          body 上挂 --tw-heat
 */
(function () {
  "use strict";
  var A = window.App;
  if (!A || !A.FlightDraw) { console.warn("[tweaks] 需要 App.FlightDraw"); return; }

  var FD = A.FlightDraw;
  var CARDS = window.CARDS || {};
  var KEY = "v97.tweaks";

  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || "{}");
      s.debt = s.debt || 0;
      s.recent = s.recent || [];
      s.log = s.log || [];
      return s;
    } catch (e) { return { debt: 0, recent: [], log: [] }; }
  }
  var S = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } }

  /* ---------- 读状态栏 ---------- */
  function readStatus() {
    var el = document.querySelector('[data-test="status"]');
    var t = el ? (el.textContent || "") : "";
    var heat = /心动值\s*(\d+)/.exec(t);
    var round = /第\s*(\d+)\s*回合/.exec(t);
    return { heat: heat ? Number(heat[1]) : 0, round: round ? Number(round[1]) : 1, text: t };
  }

  /* ---------- 三幕：回合 → 星级上限 ---------- */
  function actCap(round) {
    if (round <= 3) return 3;      // 试探：开局就有 3 星，不再温吞
    if (round <= 10) return 5;     // 加压：全开
    return 5;
  }

  /* ---------- 起飞：掷不到 6 时最多再摇 3 次，摇到 6 就先起飞 ---------- */
  var FIGHT = window.App.Flight;
  var origRoll = FIGHT && FIGHT.roll;
  var origLegal = FIGHT && FIGHT.legalMoves;

  function hangarHas(state) {
    var ps = state && state.pieces;
    if (!ps) return false;
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      if (!p) continue;
      if (p.playerId !== state.turn && p.player !== state.turn) continue;
      if (p.steps === -1 || p.steps == null) return true;
    }
    return false;
  }

  var TWSTAT = { rolls: 0, boosted: 0 };
  window.__twStats = TWSTAT;
  if (origRoll) {
    FIGHT.roll = function (state) {
      TWSTAT.rolls++;
      var first = origRoll.call(FIGHT, state);
      try {
        if (!first || !first.ok) return first;
        if (Number(first.state && first.state.die) === 6) return first;
        if (!hangarHas(first.state)) return first;
        for (var i = 0; i < 3; i++) {
          var clone = JSON.parse(JSON.stringify(state));
          clone.rng = ((Number(clone.rng) || 1) * 1103515245 + 12345 + (i + 1) * 2654435761) >>> 0;
          var r = origRoll.call(FIGHT, clone);
          if (r && r.ok && Number(r.state && r.state.die) === 6) {
            TWSTAT.boosted++;
            if (window.App.UI && App.UI.toast) App.UI.toast("起飞 · 再掷一次");
            return r;
          }
        }
      } catch (e) { }
      return first;
    };
  }

  /* ---------- 部位 ---------- */
  var ZONES = [
    [/下面|私处|里面|进入|插入|顶|骑|坐上去|后入|磨蹭|夹住/, "genital"],
    [/含|舔|吞|深喉|嘴|唇|舌|吮|吻|亲/, "mouth"],
    [/胸|乳|奶/, "chest"],
    [/臀|腰|大腿|内侧|胯|腿|膝/, "waist"],
    [/后颈|颈|脖|锁骨/, "neck"],
    [/背|肩|脊/, "back"],
    [/指尖|手背|手腕|手心|手指|掌|指/, "hands"],
    [/抱|搂|靠|贴|枕|依偎|怀里/, "contact"],
    [/耳|鬓/, "ear"]
  ];
  function zoneOf(text) {
    for (var i = 0; i < ZONES.length; i++) if (ZONES[i][0].test(text)) return ZONES[i][1];
    return "body";
  }

  /* ---------- 惩罚卡 ---------- */
  function punishCard() {
    var pool = CARDS.punish || [];
    if (!pool.length) return null;
    var pick = pool[Math.floor(Math.random() * pool.length)];
    return { id: pick.id, text: pick.text, star: pick.star, tags: pick.tags || [], pool: "punish", type: "punish" };
  }

  /* ---------- 接管抽卡 ---------- */
  var origTake = FD.take;
  FD.take = function (state, kind) {
    var st = readStatus();
    var cap = actCap(st.round);

    /* ② 有债先还 */
    if (S.debt > 0 && kind !== "ending") {
      S.debt--;
      save();
      var p = punishCard();
      if (p) { S.recent = [zoneOf(p.text)].concat(S.recent).slice(0, 3); save(); return { state: state, card: p }; }
    }

    var res = origTake.call(FD, state, kind);
    if (!res || !res.card) return res;

    /* ③ 星级超上限 → 用不同 rng 再抽，最多 5 次 */
    var tries = 0;
    while (Number(res.card.star || 1) > cap && tries < 5) {
      tries++;
      var clone = JSON.parse(JSON.stringify(state || {}));
      clone.rng = ((clone.rng || 1) * 1103515245 + 12345 + tries * 7919) >>> 0;
      var r2 = origTake.call(FD, clone, kind);
      if (r2 && r2.card) res = r2;
    }

    /* ① 心动值加权：heat 低时，高星卡再摇一次（降档）；heat 高时，低星卡再摇一次（升档） */
    var star = Number(res.card.star || 1);
    if (st.heat < 30 && star >= 4 && Math.random() < 0.5) {
      res = reroll(state, kind, res, function (c) { return Number(c.star || 1) <= 3; });
    } else if (st.heat >= 60 && star <= 2 && Math.random() < 0.5) {
      res = reroll(state, kind, res, function (c) { return Number(c.star || 1) >= 3; });
    }

    /* ⑧ 部位去重：最近 3 张碰过的部位，再摇一次 */
    var z = zoneOf(res.card.text || "");
    if (S.recent.indexOf(z) >= 0 && Math.random() < 0.7) {
      res = reroll(state, kind, res, function (c) { return S.recent.indexOf(zoneOf(c.text || "")) < 0; });
    }

    S.recent = [zoneOf(res.card.text || "")].concat(S.recent).slice(0, 3);
    save();
    return res;
  };

  function reroll(state, kind, keep, ok) {
    for (var i = 0; i < 4; i++) {
      var clone = JSON.parse(JSON.stringify(state || {}));
      clone.rng = ((clone.rng || 1) * 1103515245 + 12345 + (i + 1) * 104729) >>> 0;
      var r = origTake.call(FD, clone, kind);
      if (r && r.card && ok(r.card)) return r;
    }
    return keep;
  }

  /* ---------- ⑥ 拉长一局：4 架飞机 + 更多卡 ---------- */
  var origNew = FD.newGame
    ? FD.newGame
    : (window.App.Flight ? window.App.Flight.newGame : null);

  if (window.App.Flight && origNew) {
    var F2 = window.App.Flight;
    var QUICK = { cards: 10, heat: 70 };
    var LONG = { cards: 16, heat: 110 };
    F2.newGame = function (opts) {
      var o = Object.assign({}, opts || {});
      var plan = (o.mode === "quick") ? QUICK : LONG;
      o.mode = "long";              // 校验要求：4 架必须配 long
      o.planeCount = 4;
      o.targetCards = plan.cards;
      o.targetHeat = plan.heat;
      return origNew.call(F2, o);
    };
  }

  /* 开局页文案跟着改，别让"2 架飞机"骗人 */
  /* 只改叶子节点，绝不覆盖有子元素的容器（上一版把整页拍平了） */
  function fixSetupCopy() {
    var nodes = document.querySelectorAll("p, span, small, em, b");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.childElementCount !== 0) continue;
      var t = el.textContent || "";
      if (t.length > 120) continue;
      if (t.indexOf("快局 2 架") >= 0) el.textContent = t.replace("快局 2 架、长夜 4 架", "两边各 4 架");
      else if (t.indexOf("2 架飞机") >= 0) el.textContent = t.replace(/2 架飞机/g, "4 架飞机");
      else if (t.indexOf("每人 2 架") >= 0) el.textContent = t.replace(/每人 2 架/g, "每人 4 架");
    }
  }
  setInterval(fixSetupCopy, 1200);
  /* ---------- ⑤ 放过 → 记债 ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var btn = t.closest("button");
    if (!btn) return;
    var txt = (btn.textContent || "").trim();
    if (/^放过$|这次先跳过|先跳过/.test(txt)) {
      S.debt++;
      save();
      if (A.UI && A.UI.toast) A.UI.toast("放过记一次 · 下一张要还", { kind: "rose" });
    }
  }, true);

  /* ---------- ⑪ heat → CSS 变量 ---------- */
  function pumpHeat() {
    var st = readStatus();
    document.documentElement.style.setProperty("--tw-heat", String(st.heat));
    document.body.setAttribute("data-tw-act", st.round <= 4 ? "1" : st.round <= 10 ? "2" : "3");
  }
  setInterval(pumpHeat, 800);
  pumpHeat();

  window.__tweaks = { state: S, readStatus: readStatus, actCap: actCap, zoneOf: zoneOf };
  console.log("[tweaks] on · punish unlocked · heat-weighted · three-act");
})();
