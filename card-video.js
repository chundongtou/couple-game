/*!
 * card-video.js — 每张卡下面的「当前游戏展示」
 *
 * 设计要点
 *  - 不覆盖任何原生 UI，只往卡片里插一块 16:9 的视频位（在 .pc-text 之后、.pc-acts 之前）
 *  - 三级取片：预生成片段（按动作归类）→ 设备缓存（IndexedDB）→ 调生成 API
 *  - 都没有时显示占位（不阻塞、不改变原流程）
 *
 * 配置（在 index.html 里这段之前设置即可）
 *   window.CARD_VIDEO = {
 *     base: 'clips/',                 // 预生成片段的目录
 *     api: { url: '', key: '', model: '' },   // 生成 API；留空则只用预生成片段
 *     height: 168                     // 播放器高度（px）
 *   }
 */
(function () {
  "use strict";

  var CFG = Object.assign({
    base: "clips/",
    cdn: "",                       // 例如 https://couple-game.b-cdn.net/clips/
    api: { url: "", key: "", model: "", poll: 2000, timeout: 120000 },
    height: 168,
    db: "cardVideo",
    store: "clips"
  }, window.CARD_VIDEO || {});

  function clipBase() { return CFG.cdn || CFG.base; }

  /* 静态图：帧数写在配置里，避免跨域读清单 */
  function imgOk(url) {
    return new Promise(function (res) {
      var im = new Image();
      im.onload = function () { res(im.naturalWidth ? url : null); };
      im.onerror = function () { res(null); };
      im.src = url;
    });
  }

  function vidOk(url) {
    return new Promise(function (res) {
      var v = document.createElement("video");
      v.muted = true; v.preload = "metadata";
      v.onloadedmetadata = function () { res(v.videoWidth > 0); };
      v.onerror = function () { res(false); };
      setTimeout(function () { res(false); }, 4000);
      v.src = url;
    });
  }

  /* 模型做不出来的姿势，借最接近的一组画面 */
  var POSE_FALLBACK = { straddle: "detail", spoon: "detail", ontop: "detail" };

  function frameFor(card) {
    var p = pose(card.text || "");
    var n = (CFG.frames || {})[p] | 0;
    if (!n) { var alt = POSE_FALLBACK[p]; if (alt) { p = alt; n = (CFG.frames || {})[p] | 0; } }
    if (!n) return Promise.resolve(null);
    var idx = (parseInt(hash(keyOf(card)), 36) % n) + 1;
    return imgOk(clipBase() + p + "-" + idx + ".jpg").then(function (u) {
      if (u) return u;
      return idx === 1 ? null : imgOk(clipBase() + p + "-1.jpg");
    });
  }

  /* ---------- 卡片 → 动作 → 片段名 ---------- */
  /* 部位 → 候选画面组（按帧数加权，保证分布均匀） */
  var ZONES = [
    [/下面|私处|里面|进入|插入|顶|骑|坐上去|后入|磨蹭|夹住|硬|湿/, "genital"],
    [/含|舔|吞|深喉|嘴|唇|舌|吮|吻|亲/, "mouth"],
    [/胸|乳|奶/, "chest"],
    [/臀|腰|大腿|内侧|胯|腿|膝/, "waist"],
    [/后颈|颈|脖|锁骨/, "neck"],
    [/背|肩|脊/, "back"],
    [/指尖|手背|手腕|手心|手指|掌|指/, "hands"],
    [/抱|搂|靠|贴|枕|依偎|怀里/, "contact"],
    [/耳|鬓/, "ear"]
  ];
  var CANDIDATES = {
    genital: [["detail", 32], ["behind", 30]],
    mouth: [["kneel", 30], ["face", 45]],
    chest: [["face", 45], ["stand", 45]],
    waist: [["behind", 30], ["stand", 45]],
    neck: [["behind", 30], ["face", 45]],
    back: [["behind", 30], ["detail", 32]],
    hands: [["detail", 32], ["kneel", 30]],
    contact: [["stand", 45], ["face", 45]],
    ear: [["face", 45], ["kneel", 30]],
    body: [["face", 45], ["stand", 45], ["detail", 32], ["behind", 30], ["kneel", 30]]
  };

  function zoneOf(text) {
    for (var i = 0; i < ZONES.length; i++) if (ZONES[i][0].test(text)) return ZONES[i][1];
    return "body";
  }

  function pose(text) {
    var list = CANDIDATES[zoneOf(text)] || CANDIDATES.body;
    var total = 0, i;
    for (i = 0; i < list.length; i++) total += list[i][1];
    var r = parseInt(hash(text), 36) % total;
    for (i = 0; i < list.length; i++) { if (r < list[i][1]) return list[i][0]; r -= list[i][1]; }
    return list[0][0];
  }

  function hash(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  function keyOf(card) { return hash(String(card.text || "") + "|" + (card.id || "")); }

  function promptOf(card) {
    var p = pose(card.text || "");
    var v = ({ kneel: "kneeling close-up", wall: "pressed against the wall", behind: "from behind",
      straddle: "straddling", spoon: "spooning side by side", ontop: "pinned underneath",
      stand: "standing close", face: "face to face" })[p];
    return "intimate couple, " + v + ", cinematic low light, shallow depth of field, 5 seconds";
  }

  /* ---------- IndexedDB 缓存 ---------- */
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res) {
      var r = indexedDB.open(CFG.db, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(CFG.store); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { res(null); };
    });
    return dbp;
  }
  function cacheGet(k) {
    return db().then(function (d) {
      if (!d) return null;
      return new Promise(function (res) {
        var t = d.transaction(CFG.store, "readonly").objectStore(CFG.store).get(k);
        t.onsuccess = function () { res(t.result || null); };
        t.onerror = function () { res(null); };
      });
    });
  }
  function cachePut(k, blob) {
    return db().then(function (d) {
      if (!d) return;
      d.transaction(CFG.store, "readwrite").objectStore(CFG.store).put(blob, k);
    });
  }

  /* ---------- 生成（adapter） ---------- */
  function generate(card) {
    var a = CFG.api || {};
    if (!a.url) return Promise.resolve(null);

    var headers = { "Content-Type": "application/json" };
    if (a.key) headers.Authorization = "Bearer " + a.key;

    return fetch(a.url, {
      method: "POST", headers: headers,
      body: JSON.stringify({ model: a.model || undefined, prompt: promptOf(card), duration: 5, aspect: "16:9" })
    }).then(function (r) { return r.json(); }).then(function (job) {
      /* 同步返回 url / base64，或返回 id 轮询 */
      if (job && (job.url || job.data)) return job;
      if (!job || !job.id) return null;
      var started = Date.now();
      return new Promise(function (res) {
        (function poll() {
          if (Date.now() - started > CFG.api.timeout) return res(null);
          setTimeout(function () {
            fetch(a.url.replace(/\/$/, "") + "/" + job.id, { headers: headers })
              .then(function (r) { return r.json(); })
              .then(function (s) {
                if (s && (s.url || s.data) && s.status !== "failed") res(s);
                else if (s && s.status === "failed") res(null);
                else poll();
              }).catch(function () { res(null); });
          }, CFG.api.poll);
        })();
      });
    }).then(function (out) {
      if (!out) return null;
      if (out.data) {
        var bin = atob(String(out.data).split(",").pop());
        var buf = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
        return new Blob([buf], { type: "video/mp4" });
      }
      return fetch(out.url).then(function (r) { return r.blob(); });
    }).catch(function () { return null; });
  }

  /* ---------- 播放块 ---------- */
  var CSS_ID = "cv-style";
  function injectStyle() {
    if (document.getElementById(CSS_ID)) return;
    var s = document.createElement("style");
    s.id = CSS_ID;
    s.textContent = [
      ".cv-block{margin:12px 0 2px;border-radius:14px;overflow:hidden;position:relative;background:linear-gradient(160deg,#241a12,#120c08);border:1px solid rgba(90,50,30,.22)}",
      ".cv-block video{display:block;width:100%;height:" + CFG.height + "px;object-fit:cover;background:#0d0a07}",
      ".cv-block img{display:block;width:100%;height:" + CFG.height + "px;object-fit:cover;background:#0d0a07;animation:cvKen 14s ease-in-out infinite alternate}",
      "@keyframes cvKen{from{transform:scale(1.03) translate(0,0)}to{transform:scale(1.14) translate(-2%,-1.5%)}}",
      ".cv-tag{position:absolute;left:10px;top:9px;display:flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;background:rgba(10,7,4,.62);color:#f0d7b4;font-size:10.5px;letter-spacing:.08em;backdrop-filter:blur(4px)}",
      ".cv-dot{width:6px;height:6px;border-radius:50%;background:#e8a35c;box-shadow:0 0 8px #e8a35c}",
      ".cv-ph{height:" + CFG.height + "px;display:flex;flex-direction:column;justify-content:flex-end;padding:12px 14px;color:#c9ab86;font-size:12px;line-height:1.6;background:radial-gradient(120% 100% at 20% 0%,rgba(232,163,92,.2),transparent 60%),linear-gradient(180deg,#1d1510,#0e0a07)}",
      ".cv-ph b{color:#f0d7b4;font-weight:600}",
      ".cv-bar{position:absolute;left:0;right:0;bottom:0;height:2px;background:rgba(232,163,92,.18);overflow:hidden}",
      ".cv-bar i{position:absolute;left:0;top:0;bottom:0;width:40%;background:#e8a35c;animation:cvSlide 1.6s ease-in-out infinite}",
      "@keyframes cvSlide{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}"
    ].join("\n");
    document.head.appendChild(s);
  }

  function block(videoUrl) {
    var b = document.createElement("div");
    b.className = "cv-block";
    var tag = '<div class="cv-tag"><span class="cv-dot"></span>当前游戏展示</div>';
    if (videoUrl) {
      b.innerHTML = tag + '<video src="' + videoUrl + '" muted loop playsinline autoplay preload="metadata"></video>';
      var v = b.querySelector("video");
      v.play && v.play().catch(function () { });
    } else {
      b.innerHTML = tag + '<div class="cv-ph"><b>正在准备这一拍的画面</b><span id="cv-note">首次播放需要生成</span></div><div class="cv-bar"><i></i></div>';
    }
    return b;
  }

  /* ---------- 挂到卡片上 ---------- */
  var current = { key: null, node: null };

  function attach() {
    var host = document.querySelector('[data-test="prompt-host"]');
    if (!host) return;
    /* 两套渲染：PromptCard(.pc-*) 与 CellStage(.cs-*) */
    var textEl = host.querySelector(".pc-text") || host.querySelector(".cs-text");
    var acts = host.querySelector(".pc-acts") || host.querySelector(".cs-acts");
    if (!textEl || !acts) return;

    var text = (textEl.textContent || "").trim();
    if (!text) return;
    var card = { id: host.getAttribute("data-card-id") || "", text: text };

    if (current.key === keyOf(card) && current.node && current.node.isConnected) return;

    var old = host.querySelector(".cv-block");
    if (old) old.remove();

    var pre = clipBase() + pose(text) + ".mp4";
    var k = keyOf(card);
    var node = block(null);
    acts.parentNode.insertBefore(node, acts);
    current = { key: k, node: node, card: card };

    cacheGet(k).then(function (blob) {
      if (blob) { swap(node, URL.createObjectURL(blob)); return; }
      /* ① 静态图（抽帧）：命中就直接用 */
      return frameFor(card).then(function (img) {
        if (img) { swapImage(node, img); throw "hit"; }
      }).catch(function (e) { if (e === "hit") return; throw e; })
        .then(function () {
          /* ② 整段视频（用 video 元素探测，避免跨域 HEAD） */
          return vidOk(pre).then(function (ok) {
            if (ok) { swap(node, pre); throw "hit"; }
          }).catch(function (e) { if (e === "hit") return; throw e; });
        })
        .then(function () {
          /* ③ 都没有 → 调生成 API */
          if (!CFG.api.url) {
            var n0 = node.querySelector("#cv-note");
            if (n0 && n0.textContent === "首次播放需要生成") n0.textContent = "接上生成 API 后这里会出现画面";
            return;
          }
          var note = node.querySelector("#cv-note");
          if (note) note.textContent = "正在生成…";
          generate(card).then(function (b) {
            if (!b) { if (note) note.textContent = "这段没生成出来"; return; }
            cachePut(k, b);
            swap(node, URL.createObjectURL(b));
          });
        }).catch(function () { });
    });
  }

  /* 静态图 + 缓慢推近，看起来是“活着”的 */
  function swapImage(node, url) {
    if (!node || !node.isConnected) return;
    injectStyle();
    node.querySelectorAll(".cv-ph,.cv-bar").forEach(function (n) { n.remove(); });
    var img = node.querySelector("img");
    if (!img) {
      img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      node.appendChild(img);
    }
    img.src = url;
  }

  function swap(node, url) {
    if (!node || !node.isConnected) return;
    injectStyle();
    var ph = node.querySelector(".cv-ph, .cv-bar");
    if (ph) node.querySelectorAll(".cv-ph,.cv-bar").forEach(function (n) { n.remove(); });
    var vid = node.querySelector("video");
    if (!vid) {
      vid = document.createElement("video");
      vid.muted = true; vid.loop = true; vid.playsInline = true; vid.autoplay = true;
      node.appendChild(vid);
    }
    vid.src = url;
    vid.play && vid.play().catch(function () { });
  }

  function start() {
    injectStyle();
    var mo = new MutationObserver(function () { attach(); });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(attach, 400);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();

  window.CardVideo = { attach: attach, pose: pose, promptOf: promptOf, config: CFG };
})();
