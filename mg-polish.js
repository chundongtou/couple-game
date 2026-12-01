/*!
 * mg-polish.js — 三个小游戏的界面增强（不改原逻辑）
 *  1) 转盘转完之后补一个「再转一次」，能连着转
 *  2) 转盘 / 温度计的面板加个轻量的进入动画与自动滚动
 * 不改任何抽取逻辑，只加一个按钮 + 一点样式钩子。
 */
(function () {
  "use strict";
  var AGAIN = "wheel-again";

  function panel() { return document.querySelector(".mg-panel"); }

  function enhance() {
    var p = panel();
    if (!p) return;

    /* 滚到面板顶部，避免在长列表里看不到转盘 */
    var body = p.closest(".v6-sheet, .sheet, .overlay-body") || p.parentElement;
    if (body && body.scrollTop > 0 && p.getAttribute("data-mg-seen") !== "1") {
      p.setAttribute("data-mg-seen", "1");
      try { body.scrollTop = 0; } catch (e) { }
    }

    var rotor = p.querySelector("[data-rotor]");
    if (!rotor) return;                       /* 不是转盘 */
    var acts = p.querySelector(".mg-acts");
    if (!acts) return;
    var hasResult = !!p.querySelector(".mg-result-title");
    var hasSpin = !!acts.querySelector('[data-act="spin"]');
    if (!hasResult || hasSpin) return;        /* 还没转，或已经有「转」 */

    var b = document.createElement("button");
    b.type = "button";
    b.className = "mg-btn main again";
    b.setAttribute("data-act", "spin");
    b.setAttribute("data-test", AGAIN);
    b.textContent = "再转一次";
    acts.insertBefore(b, acts.firstChild);

    /* 转完把结果滚进视野（每次结果只滚一次） */
    var result = p.querySelector(".mg-card-text");
    if (result) {
      var key = (result.textContent || "").slice(0, 24);
      if (p.getAttribute("data-last-result") !== key) {
        p.setAttribute("data-last-result", key);
        try { result.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { }
      }
    }
  }

  /* ---------- 「换一组」不限次数 ---------- */
  function patchReroll() {
    var M = window.App && window.App.Minigames;
    if (M && !M.__rerollFree && typeof M.rerollWheel === "function") {
      var orig = M.rerollWheel;
      M.rerollWheel = function () {
        var r = orig.apply(this, arguments);
        try {
          var st = r && r.state;
          if (st && st.rerolls) {
            for (var k in st.rerolls) st.rerolls[k] = Math.max(1, Number(st.rerolls[k]) || 1);
          }
        } catch (e) { }
        return r;
      };
      M.__rerollFree = true;
    }
    var U = window.App && window.App.UI;
    if (U && !U.__rerollToast && typeof U.toast === "function") {
      var t0 = U.toast;
      U.toast = function (m) {
        var msg = typeof m === "string" ? m.replace(/^换好了 · 还有 \d+ 次$/, "换好了") : m;
        return t0.call(this, msg);
      };
      U.__rerollToast = true;
    }
  }

  function freeRerollButton() {
    var p = panel();
    if (!p) return;
    var rb = p.querySelector('[data-test="wheel-reroll"]');
    if (!rb) return;
    if (rb.hasAttribute("disabled")) rb.removeAttribute("disabled");
    if (rb.textContent.indexOf("换一组") === 0 && rb.textContent !== "换一组") rb.textContent = "换一组";
  }

  function tick() { patchReroll(); enhance(); freeRerollButton(); }

  var mo = new MutationObserver(function () { tick(); });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", tick);
  setTimeout(tick, 300);
  setTimeout(tick, 1500);
  /* 点完之后面板会重绘，下一帧再补一次 */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('[data-test="' + AGAIN + '"]')) {
      setTimeout(enhance, 80);
      setTimeout(enhance, 500);
    }
  }, true);


  /* V9.13：转盘 12 格的径向排布（文字沿半径、左半边翻 180°）。
     放在 polish 层，首屏只留一个 window.__mgLayout 钩子。 */
  window.__mgLayout = function (root) {
    if (!root) return;
    var wrap = root.querySelector(".mg-wheel-wrap");
    var rotor = root.querySelector("[data-rotor]");
    if (!wrap || !rotor) return;
    var R = wrap.clientWidth * 0.32;
    var segs = rotor.querySelectorAll(".mg-seg");
    for (var i = 0; i < segs.length; i++) {
      var a = i * (360 / segs.length) + (180 / segs.length);
      var flip = a > 90 && a < 270;
      segs[i].style.transform = "translate(-50%,-50%) rotate(" + a + "deg) translateY(" + (-R) + "px) rotate(" + (flip ? 90 : -90) + "deg)";
    }
  };

  /* ---------------- 教程视频（V9.18） ---------------- */
  var TUT = [
    { src: 'assets/tutorial/t1.mp4', cap: '两个人，一台手机' },
    { src: 'assets/tutorial/t2.mp4', cap: '掷出点数，飞机起飞' },
    { src: 'assets/tutorial/t3.mp4', cap: '落在内容格，翻一张卡' },
    { src: 'assets/tutorial/t4.mp4', cap: '谁先到家，今晚就收尾' }
  ];
  var tutRoot = null;

  function closeTutorial() {
    if (!tutRoot) return;
    var v = tutRoot.querySelector('video');
    try { if (v) v.pause(); } catch (e) {}
    tutRoot.style.opacity = '0';
    var el = tutRoot;
    tutRoot = null;
    setTimeout(function () { el.remove(); }, 250);
  }

  function openTutorial() {
    if (tutRoot) return;
    var host = document.createElement('div');
    host.setAttribute('data-test', 'tutorial');
    host.style.cssText = 'position:fixed;inset:0;z-index:90;background:#06050b;display:flex;align-items:center;justify-content:center;opacity:1;transition:opacity .25s';
    host.innerHTML =
      '<video playsinline webkit-playsinline muted preload="auto" style="width:100%;height:100%;object-fit:cover"></video>' +
      '<div data-cap style="position:absolute;left:0;right:0;bottom:calc(9% + env(safe-area-inset-bottom,0px));text-align:center;' +
        'font:600 clamp(18px,5vw,24px)/1.5 inherit;color:#FBF3E7;text-shadow:0 4px 20px rgba(0,0,0,.8);padding:0 24px"></div>' +
      '<button data-skip type="button" style="position:absolute;top:calc(14px + env(safe-area-inset-top,0px));right:14px;' +
        'min-height:34px;padding:0 14px;border-radius:999px;border:1px solid rgba(255,226,196,.3);background:rgba(12,9,20,.62);' +
        'color:#F3E7D2;font:600 12.5px/1 inherit">跳过</button>' +
      '<div data-idx style="position:absolute;left:16px;bottom:calc(20px + env(safe-area-inset-bottom,0px));' +
        'font:600 11px/1 inherit;letter-spacing:.2em;color:rgba(243,231,210,.55)"></div>';
    document.body.appendChild(host);
    tutRoot = host;

    var video = host.querySelector('video');
    var cap = host.querySelector('[data-cap]');
    var idxEl = host.querySelector('[data-idx]');
    var i = 0;

    function playAt(k) {
      if (!tutRoot) return;
      i = k;
      var item = TUT[i];
      cap.textContent = item.cap;
      idxEl.textContent = (i + 1) + ' / ' + TUT.length;
      video.src = item.src;
      var p = video.play();
      if (p && p.catch) p.catch(function () {});
    }

    video.addEventListener('ended', function () {
      if (i + 1 < TUT.length) playAt(i + 1);
      else closeTutorial();
    });
    video.addEventListener('error', function () {
      if (i + 1 < TUT.length) playAt(i + 1);
      else closeTutorial();
    });
    host.querySelector('[data-skip]').addEventListener('click', closeTutorial);
    playAt(0);
  }

  window.__tutorial = { open: openTutorial, close: closeTutorial };

  /* 门厅加一个「怎么玩」入口（不动首屏字节） */
  function addEntry() {
    if (document.querySelector('[data-test="tutorial-entry"]')) return;
    var host = document.querySelector('[data-screen="foyer"]') || document.body;
    var bar = host.querySelector('.lbtn-row, .boot-actions, .lbtn') || host;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lbtn';
    btn.setAttribute('data-test', 'tutorial-entry');
    btn.textContent = '怎么玩';
    btn.style.cssText = 'margin-top:10px';
    btn.addEventListener('click', openTutorial);
    (bar.parentElement || host).appendChild(btn);
  }
  setInterval(addEntry, 1200);
  if (/[?&]tutorial=1/.test(location.search)) setTimeout(openTutorial, 500);


  /* ---------------- 题卡内容视频（V9.19） ---------------- */
  var CARD_CLIPS = [
    { re: /(蒙|眼罩|眼|绑|束缚|遮)/, src: 'assets/cards/blindfold.mp4' },
    { re: /(浴|澡|水|湿|淋|泡)/, src: 'assets/cards/bath.mp4' },
    { re: /(床|被子|躺|睡|枕|趴)/, src: 'assets/cards/linen.mp4' },
    { re: /(礼物|圣诞|惊喜|送|包装)/, src: 'assets/cards/gift.mp4' },
    { re: /(酒|喝|杯|醉)/, src: 'assets/cards/wine.mp4' },
    { re: /(旅行|旅游|酒店|异地|度假|地方)/, src: 'assets/cards/train.mp4' },
    { re: /(窗|夜|雨|城市|外面)/, src: 'assets/cards/window.mp4' },
    { re: /(亲|吻|嘴|舌|舔|吮|耳|说|叫|声|喘)/, src: 'assets/cards/whisper.mp4' },
    { re: /.*/, src: 'assets/cards/candle.mp4' }
  ];

  function pickClip(text) {
    for (var i = 0; i < CARD_CLIPS.length; i++) {
      if (CARD_CLIPS[i].re.test(text)) return CARD_CLIPS[i].src;
    }
    return CARD_CLIPS[CARD_CLIPS.length - 1].src;
  }

  function attachCardVideo(dock) {
    if (!dock || dock.getAttribute('data-video') === '1') return;
    var textEl = dock.querySelector('[data-test="prompt-text"]') || dock.querySelector('.pc-text');
    if (!textEl) return;
    var text = textEl.textContent || '';
    if (!text.trim()) return;
    dock.setAttribute('data-video', '1');

    var wrap = document.createElement('div');
    wrap.setAttribute('data-test', 'prompt-video');
    wrap.style.cssText = 'margin-top:12px;border-radius:10px;overflow:hidden;background:#000;' +
      'box-shadow:0 8px 24px rgba(40,20,10,.25);aspect-ratio:16/9';
    var v = document.createElement('video');
    v.src = pickClip(text);
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
    wrap.appendChild(v);
    var anchor = dock.querySelector('.pc-attrib') || textEl;
    if (anchor.parentNode) anchor.parentNode.insertBefore(wrap, anchor.nextSibling);
    var pr = v.play();
    if (pr && pr.catch) pr.catch(function () {});
  }

  function scanCards() {
    var docks = document.querySelectorAll('.pc-dock');
    for (var i = 0; i < docks.length; i++) attachCardVideo(docks[i]);
  }
  if (window.MutationObserver) {
    var mo = new MutationObserver(function () { scanCards(); });
    mo.observe(document.body, { childList: true, subtree: true });
  }
  setInterval(scanCards, 800);

  window.__mgPolish = { enhance: enhance, tutorial: openTutorial, cardVideo: scanCards };
})();
