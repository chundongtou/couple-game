/* card-notes.js — 卡片下方一行注解
 *
 *  数据：notes-map.json（{ 归一化前 14 字: "注解" }）
 *  插在 .cs-text / .pc-text 后面、媒体位前面；没有注解就不插。
 */
(function () {
  "use strict";
  var CFG = window.CARD_NOTES || {};
  var SRC = CFG.map || "notes-map.json";
  var MAP = null;

  function norm(s) {
    return String(s || "").replace(/[\s\u3000·、，,。！？!?"'""''…—\-]/g, "");
  }
  function key(s) {
    return norm(s).slice(0, 14);
  }

  function load() {
    return fetch(SRC, { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (j) { MAP = j || {}; })
      .catch(function () { MAP = {}; });
  }

  function noteFor(text) {
    if (!MAP) return null;
    var k = key(text);
    if (MAP[k]) return MAP[k];
    /* 前缀兜底：取前 10 字再试一次 */
    return MAP[k.slice(0, 10)] || null;
  }

  function attach() {
    if (!MAP) return;
    var hosts = document.querySelectorAll('[data-test="prompt-host"]');
    for (var h = 0; h < hosts.length; h++) {
      var host = hosts[h];
      var txt = host.querySelector(".cs-text, .pc-text");
      if (!txt || txt.getAttribute("data-cn-done")) continue;
      var n = noteFor(txt.textContent || "");
      txt.setAttribute("data-cn-done", "1");
      if (!n) continue;
      var box = document.createElement("div");
      box.className = "cn-note";
      box.textContent = n;
      /* 放在正文后面；如果媒体位已经存在就插在它前面 */
      var media = host.querySelector(".cv-block");
      if (media && media.parentNode === txt.parentNode) txt.parentNode.insertBefore(box, media);
      else txt.parentNode.insertBefore(box, txt.nextSibling);
    }
  }

  var pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () { pending = false; attach(); });
  }

  load().then(function () {
    attach();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    setInterval(attach, 1500);
  });

  window.CardNotes = { map: function () { return MAP; }, noteFor: noteFor };
})();
