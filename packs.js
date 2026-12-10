/*!
 * packs.js — 今晚飞行棋 · 内容包系统
 * 零依赖、离线可用、不修改 index.html 的 bundle。
 * 原理：App.FlightDraw 每次抽卡都实时读取 window.CARDS，因此运行时替换该对象即可生效。
 *
 * 包格式 cg-pack/1
 * {
 *   "schema": "cg-pack/1",
 *   "id": "uuid",
 *   "name": "包名",
 *   "author": "作者",
 *   "desc": "一句话说明",
 *   "mode": "merge" | "replace",
 *   "pools": { "truth": [{"text":"...","star":2,"tags":["亲密"]}], ... }
 * }
 */
(function (global) {
  'use strict';

  var LS_KEY = 'cg_packs_v1';
  var SCHEMA = 'cg-pack/1';
  var POOLS = ['truth', 'dare', 'touch', 'sync', 'spark', 'punish'];
  var POOL_LABEL = {
    truth: '真心话', dare: '大冒险', touch: '轻触',
    sync: '默契', spark: '火花', punish: '惩罚'
  };

  /* ---------------- 工具 ---------------- */

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function fnv1a(str) {
    var h = 0x811c9dc5, i;
    for (i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(36);
  }

  function cardKey(pool, text) {
    return pool + ':' + String(text).replace(/\s+/g, '').slice(0, 120);
  }

  function uuid() {
    return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function clampStar(n) {
    n = Number(n) || 1;
    return n < 1 ? 1 : n > 5 ? 5 : Math.round(n);
  }

  function normTags(t) {
    if (!t) return [];
    if (typeof t === 'string') t = t.split(/[,，\s]+/);
    if (!Array.isArray(t)) return [];
    var out = [], i, v;
    for (i = 0; i < t.length; i++) {
      v = String(t[i] || '').trim();
      if (v && out.indexOf(v) < 0) out.push(v);
    }
    return out;
  }

  /* ---------------- 状态持久化 ---------------- */

  var state = { active: [], packs: {}, dirty: false };

  function loadState() {
    try {
      var raw = global.localStorage.getItem(LS_KEY);
      if (!raw) return;
      var s = JSON.parse(raw);
      if (s && typeof s === 'object') {
        state.packs = s.packs && typeof s.packs === 'object' ? s.packs : {};
        state.active = Array.isArray(s.active) ? s.active.filter(function (id) {
          return !!state.packs[id];
        }) : [];
      }
    } catch (e) { /* 损坏就当作空 */ }
  }

  function saveState() {
    try {
      global.localStorage.setItem(LS_KEY, JSON.stringify({
        v: 1, packs: state.packs, active: state.active
      }));
    } catch (e) {
      console.warn('[packs] 保存失败（localStorage 可能已满）', e);
    }
  }

  /* ---------------- 原生池快照 ---------------- */

  var nativePools = null;

  function snapshotNative() {
    if (nativePools) return;
    var C = global.CARDS || {};
    nativePools = {};
    POOLS.forEach(function (p) {
      nativePools[p] = Array.isArray(C[p]) ? clone(C[p]) : [];
    });
  }

  /* ---------------- 应用内容包 ---------------- */

  function normalizePack(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('包不是一个 JSON 对象');
    if (raw.schema && raw.schema !== SCHEMA) throw new Error('不认识的包格式：' + raw.schema);

    var pools = raw.pools || raw.cards || {};
    var out = {
      schema: SCHEMA,
      id: String(raw.id || uuid()),
      name: String(raw.name || '未命名内容包').slice(0, 40),
      author: String(raw.author || '').slice(0, 40),
      desc: String(raw.desc || '').slice(0, 120),
      mode: raw.mode === 'replace' ? 'replace' : 'merge',
      pools: {}
    };

    var total = 0;
    Object.keys(pools).forEach(function (p) {
      if (POOLS.indexOf(p) < 0) return;
      var arr = pools[p];
      if (!Array.isArray(arr)) return;
      var clean = [];
      arr.forEach(function (c) {
        var text = typeof c === 'string' ? c : (c && c.text);
        if (!text) return;
        text = String(text).trim();
        if (!text || text.length > 300) return;
        clean.push({
          text: text,
          star: clampStar(c && c.star),
          tags: normTags(c && c.tags)
        });
      });
      if (clean.length) {
        out.pools[p] = clean;
        total += clean.length;
      }
    });

    if (!total) throw new Error('包里没有任何有效卡片');
    return out;
  }

  function materialize(pool, list, packPrefix) {
    return list.map(function (c) {
      var star = clampStar(c.star);
      return {
        id: packPrefix + '-' + fnv1a(c.text).slice(0, 8),
        text: c.text,
        star: star,
        tags: (c.tags || []).slice(),
        src: packPrefix
      };
    });
  }

  function applyPacks() {
    if (!nativePools) snapshotNative();

    var base = {};
    POOLS.forEach(function (p) { base[p] = clone(nativePools[p] || []); });

    var ids = [];
    state.active.forEach(function (id) {
      var pack = state.packs[id];
      if (!pack) return;
      ids.push(id);

      Object.keys(pack.pools || {}).forEach(function (p) {
        if (POOLS.indexOf(p) < 0) return;
        var cards = materialize(p, pack.pools[p], 'pk' + fnv1a(id).slice(0, 6));
        if (pack.mode === 'replace') {
          base[p] = cards;
        } else {
          var seen = {};
          (base[p] || []).forEach(function (c) {
            seen[cardKey(p, c.text)] = true;
          });
          cards.forEach(function (c) {
            var k = cardKey(p, c.text);
            if (seen[k]) return;
            seen[k] = true;
            base[p].push(c);
          });
        }
      });
    });

    global.CARDS = base;
    state.dirty = false;
    refreshStats();
    return ids.length;
  }

  /* ---------------- 导出 ---------------- */

  function exportPack(id) {
    var pack = state.packs[id];
    if (!pack) return null;
    return {
      schema: SCHEMA,
      id: pack.id,
      name: pack.name,
      author: pack.author,
      desc: pack.desc,
      mode: pack.mode,
      pools: clone(pack.pools)
    };
  }

  function exportCurrentAsPack(name) {
    var C = global.CARDS || {};
    var pools = {};
    POOLS.forEach(function (p) {
      var arr = C[p];
      if (!Array.isArray(arr) || !arr.length) return;
      pools[p] = arr.map(function (c) {
        var o = { text: c.text, star: clampStar(c.star) };
        if (c.tags && c.tags.length) o.tags = c.tags.slice();
        return o;
      });
    });
    return {
      schema: SCHEMA, id: uuid(),
      name: name || '我的内容包',
      author: '', desc: '从当前卡池导出',
      mode: 'replace', pools: pools
    };
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  }

  /* ---------------- 导入 ---------------- */

  function importPack(raw, opts) {
    var pack = normalizePack(raw);
    if (state.packs[pack.id] && !(opts && opts.overwrite)) {
      pack.id = uuid();
    }
    pack.ts = Date.now();
    state.packs[pack.id] = pack;
    if (!opts || opts.activate !== false) {
      if (state.active.indexOf(pack.id) < 0) state.active.push(pack.id);
    }
    saveState();
    applyPacks();
    renderList();
    return pack;
  }

  function importFromText(text) {
    var raw = JSON.parse(text);
    if (Array.isArray(raw)) {
      // 允许多包数组
      var last = null;
      raw.forEach(function (r) { last = importPack(r); });
      return last;
    }
    return importPack(raw);
  }

  function importFromFile(file, cb) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var pack = importFromText(String(fr.result));
        cb && cb(null, pack);
      } catch (e) {
        cb && cb(e);
      }
    };
    fr.onerror = function () { cb && cb(new Error('读取文件失败')); };
    fr.readAsText(file, 'utf-8');
  }

  /* ---------------- UI ---------------- */

  var CSS = [
    '.cgp-btn{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:99998;',
    'width:50px;height:50px;border-radius:50%;border:1px solid rgba(255,255,255,.14);',
    'background:linear-gradient(160deg,#241a33,#140f1e);color:#e9d9ff;font-size:21px;line-height:1;',
    'box-shadow:0 8px 24px rgba(0,0,0,.5);cursor:pointer;display:flex;align-items:center;justify-content:center;',
    'transition:transform .18s cubic-bezier(.16,1,.3,1);-webkit-tap-highlight-color:transparent}',
    '.cgp-btn:active{transform:scale(.92)}',
    '.cgp-mask{position:fixed;inset:0;z-index:99999;background:rgba(4,3,8,.72);',
    'backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:none}',
    '.cgp-mask.on{display:block}',
    '.cgp-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);',
    'width:min(560px,calc(100vw - 28px));max-height:min(84vh,720px);display:flex;flex-direction:column;',
    'background:#100c18;border:1px solid rgba(255,255,255,.1);border-radius:20px;',
    'box-shadow:0 24px 64px rgba(0,0,0,.66);color:#ece6f5;overflow:hidden;',
    'font:14px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}',
    '.cgp-hd{display:flex;align-items:center;gap:10px;padding:16px 18px 12px;border-bottom:1px solid rgba(255,255,255,.07)}',
    '.cgp-hd h3{margin:0;font-size:16px;font-weight:600;letter-spacing:.3px;flex:1}',
    '.cgp-x{width:30px;height:30px;border-radius:9px;border:1px solid rgba(255,255,255,.1);',
    'background:rgba(255,255,255,.04);color:#b9aecb;font-size:17px;cursor:pointer;line-height:1}',
    '.cgp-bd{padding:14px 18px;overflow-y:auto;flex:1;-webkit-overflow-scrolling:touch}',
    '.cgp-bar{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}',
    '.cgp-b{padding:8px 13px;border-radius:11px;border:1px solid rgba(255,255,255,.12);',
    'background:rgba(255,255,255,.05);color:#dfd6ee;font-size:13px;cursor:pointer;transition:background .15s}',
    '.cgp-b:hover{background:rgba(255,255,255,.1)}',
    '.cgp-b.pri{background:linear-gradient(140deg,#6d3fa8,#4a2b78);border-color:rgba(190,150,255,.4);color:#fff}',
    '.cgp-stat{display:flex;flex-wrap:wrap;gap:6px 14px;padding:10px 12px;margin-bottom:14px;',
    'border-radius:12px;background:rgba(255,255,255,.035);font-size:12px;color:#9c92ae}',
    '.cgp-stat b{color:#cdb9ef;font-weight:600}',
    '.cgp-item{border:1px solid rgba(255,255,255,.09);border-radius:14px;padding:12px 13px;margin-bottom:9px;',
    'background:rgba(255,255,255,.028)}',
    '.cgp-item.on{border-color:rgba(160,110,255,.42);background:rgba(120,70,200,.1)}',
    '.cgp-row{display:flex;align-items:center;gap:10px}',
    '.cgp-nm{flex:1;min-width:0}',
    '.cgp-nm .t{font-size:14px;font-weight:600;color:#f0eafb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.cgp-nm .s{font-size:11.5px;color:#8d84a2;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.cgp-sw{position:relative;width:44px;height:25px;border-radius:99px;background:rgba(255,255,255,.13);',
    'cursor:pointer;flex:none;transition:background .2s}',
    '.cgp-sw.on{background:linear-gradient(140deg,#8a4fd0,#5b32a0)}',
    '.cgp-sw i{position:absolute;top:3px;left:3px;width:19px;height:19px;border-radius:50%;background:#fff;',
    'transition:transform .2s cubic-bezier(.16,1,.3,1)}',
    '.cgp-sw.on i{transform:translateX(19px)}',
    '.cgp-act{display:flex;gap:7px;margin-top:9px}',
    '.cgp-act button{padding:5px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.1);',
    'background:transparent;color:#a99fb9;font-size:12px;cursor:pointer}',
    '.cgp-act button:hover{color:#e5d9f7;border-color:rgba(255,255,255,.24)}',
    '.cgp-act button.del:hover{color:#ff8a96;border-color:rgba(255,120,130,.5)}',
    '.cgp-empty{text-align:center;padding:34px 10px;color:#7d7490;font-size:13px;line-height:1.9}',
    '.cgp-ta{width:100%;height:150px;box-sizing:border-box;padding:10px;border-radius:11px;',
    'border:1px solid rgba(255,255,255,.12);background:rgba(0,0,0,.34);color:#d8cfe8;',
    'font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;resize:vertical;outline:none}',
    '.cgp-msg{margin-top:9px;font-size:12.5px;min-height:18px}',
    '.cgp-msg.err{color:#ff8f9b}.cgp-msg.ok{color:#7ee0a8}',
    '.cgp-ft{padding:11px 18px 15px;border-top:1px solid rgba(255,255,255,.07);',
    'font-size:11.5px;color:#6f6683;display:flex;justify-content:space-between;gap:10px}',
    '@media(max-width:420px){.cgp-panel{max-height:88vh}.cgp-bd{padding:12px 14px}}'
  ].join('');

  var el = {};

  function injectCSS() {
    if (document.getElementById('cgp-style')) return;
    var st = document.createElement('style');
    st.id = 'cgp-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function h(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function buildUI() {
    if (document.getElementById('cgp-btn')) return;

    var btn = h('button', 'cgp-btn', '🎴');
    btn.id = 'cgp-btn';
    btn.title = '内容包';
    btn.setAttribute('aria-label', '内容包');
    btn.addEventListener('click', open);

    var mask = h('div', 'cgp-mask');
    mask.id = 'cgp-mask';
    mask.addEventListener('click', function (e) {
      if (e.target === mask) close();
    });

    var panel = h('div', 'cgp-panel');

    var hd = h('div', 'cgp-hd');
    hd.appendChild(h('h3', null, '内容包'));
    var x = h('button', 'cgp-x', '✕');
    x.addEventListener('click', close);
    hd.appendChild(x);

    var bd = h('div', 'cgp-bd');

    var bar = h('div', 'cgp-bar');
    var bFile = h('button', 'cgp-b pri', '📥 导入文件');
    var bPaste = h('button', 'cgp-b', '📋 粘贴 JSON');
    var bExp = h('button', 'cgp-b', '📤 导出当前卡池');
    var bNew = h('button', 'cgp-b', '✎ 新建/编辑');
    var bGal = h('button', 'cgp-b', '🗂 包库');
    bar.appendChild(bFile); bar.appendChild(bPaste);
    bar.appendChild(bGal);
    bar.appendChild(bExp); bar.appendChild(bNew);

    var stat = h('div', 'cgp-stat');
    stat.id = 'cgp-stat';

    var list = h('div');
    list.id = 'cgp-list';

    var editor = h('div');
    editor.id = 'cgp-editor';
    editor.style.display = 'none';

    var gallery = h('div');
    gallery.id = 'cgp-gallery';
    gallery.style.display = 'none';

    bd.appendChild(bar);
    bd.appendChild(stat);
    bd.appendChild(gallery);
    bd.appendChild(editor);
    bd.appendChild(list);

    var ft = h('div', 'cgp-ft');
    ft.appendChild(h('span', null, '包格式 cg-pack/1 · 本地存储'));
    ft.appendChild(h('span', null, 'v1.0'));

    panel.appendChild(hd);
    panel.appendChild(bd);
    panel.appendChild(ft);
    mask.appendChild(panel);

    document.body.appendChild(btn);
    document.body.appendChild(mask);

    el.btn = btn; el.mask = mask; el.list = list;
    el.stat = stat; el.editor = editor; el.gallery = gallery; el.msg = null;

    /* ---- 导入文件 ---- */
    var fi = document.createElement('input');
    fi.type = 'file';
    fi.accept = '.json,application/json';
    fi.style.display = 'none';
    document.body.appendChild(fi);
    bFile.addEventListener('click', function () { fi.value = ''; fi.click(); });
    fi.addEventListener('change', function () {
      if (!fi.files || !fi.files[0]) return;
      importFromFile(fi.files[0], function (err, pack) {
        if (err) toast('导入失败：' + err.message, true);
        else toast('已导入《' + pack.name + '》，共 ' + countCards(pack) + ' 张', false);
      });
    });

    /* ---- 粘贴导入 ---- */
    bPaste.addEventListener('click', function () {
      showEditor('paste');
    });

    /* ---- 导出当前 ---- */
    bExp.addEventListener('click', function () {
      var pack = exportCurrentAsPack('当前卡池-' + new Date().toISOString().slice(0, 10));
      download('couple-game-pack-' + Date.now() + '.json', JSON.stringify(pack, null, 2));
      toast('已导出当前卡池（' + countCards(pack) + ' 张）', false);
    });

    /* ---- 包库 ---- */
    bGal.addEventListener('click', function () {
      showGallery();
    });

    /* ---- 新建/编辑 ---- */
    bNew.addEventListener('click', function () {
      showEditor('new');
    });
  }

  function countCards(pack) {
    var n = 0;
    Object.keys(pack.pools || {}).forEach(function (p) { n += pack.pools[p].length; });
    return n;
  }

  /* ---------------- 包库 ---------------- */

  var INDEX_URL = 'packs/index.json';

  function showGallery() {
    if (!el.gallery) return;
    el.editor.style.display = 'none';
    el.gallery.style.display = 'block';
    el.gallery.innerHTML = '';
    el.gallery.appendChild(h('div', 'cgp-msg', '正在加载包库…'));

    fetch(INDEX_URL, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (idx) {
        var items = (idx && idx.packs) || [];
        el.gallery.innerHTML = '';
        if (!items.length) {
          el.gallery.appendChild(h('div', 'cgp-empty', '包库还是空的'));
          return;
        }
        items.forEach(function (item) {
          var row = h('div', 'cgp-item');
          var line = h('div', 'cgp-row');
          var nm = h('div', 'cgp-nm');
          nm.appendChild(h('div', 't', item.name || item.file));
          nm.appendChild(h('div', 's',
            (item.desc || '') +
            (item.cards != null ? ' · ' + item.cards + ' 张' : '') +
            (item.mode ? ' · ' + item.mode : '')));

          var btn = h('button', 'cgp-b pri', '导入');
          btn.style.flex = 'none';
          btn.addEventListener('click', function () {
            btn.disabled = true;
            btn.textContent = '…';
            fetch('packs/' + item.file, { cache: 'no-store' })
              .then(function (r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.text();
              })
              .then(function (txt) {
                var pack = importFromText(txt);
                el.gallery.style.display = 'none';
                toast('已导入《' + pack.name + '》· ' + countCards(pack) + ' 张', false);
              })
              .catch(function (e) {
                btn.disabled = false;
                btn.textContent = '导入';
                toast('导入失败：' + e.message, true);
              });
          });

          line.appendChild(nm);
          line.appendChild(btn);
          row.appendChild(line);
          el.gallery.appendChild(row);
        });
      })
      .catch(function (e) {
        el.gallery.innerHTML = '';
        el.gallery.appendChild(h('div', 'cgp-empty', '包库加载失败：' + e.message));
      });
  }

  function toast(text, isErr) {
    if (!el.editor) return;
    el.editor.style.display = 'block';
    el.editor.innerHTML = '';
    var m = h('div', 'cgp-msg ' + (isErr ? 'err' : 'ok'), text);
    el.editor.appendChild(m);
  }

  function showEditor(kind) {
    el.editor.style.display = 'block';
    el.editor.innerHTML = '';

    var ta = h('textarea', 'cgp-ta');
    ta.placeholder = kind === 'paste'
      ? '把 cg-pack/1 的 JSON 贴进来，然后点「解析导入」'
      : '按 cg-pack/1 格式写 JSON，然后点「解析导入」';

    var row = h('div', 'cgp-bar');
    row.style.marginTop = '9px';
    var ok = h('button', 'cgp-b pri', '解析导入');
    var cl = h('button', 'cgp-b', '收起');
    row.appendChild(ok); row.appendChild(cl);

    var msg = h('div', 'cgp-msg');

    el.editor.appendChild(ta);
    el.editor.appendChild(row);
    el.editor.appendChild(msg);

    if (kind === 'new') {
      ta.value = JSON.stringify({
        schema: SCHEMA, name: '我的内容包', author: '',
        desc: '', mode: 'merge',
        pools: { truth: [{ text: '示例：写一句真心话', star: 1, tags: [] }] }
      }, null, 2);
    }

    cl.addEventListener('click', function () { el.editor.style.display = 'none'; });

    ok.addEventListener('click', function () {
      try {
        var pack = importFromText(ta.value);
        msg.className = 'cgp-msg ok';
        msg.textContent = '导入成功：《' + pack.name + '》 ' + countCards(pack) + ' 张';
        el.editor.style.display = 'none';
      } catch (e) {
        msg.className = 'cgp-msg err';
        msg.textContent = '解析失败：' + e.message;
      }
    });

    ta.focus();
  }

  function renderList() {
    if (!el.list) return;
    el.list.innerHTML = '';

    var ids = Object.keys(state.packs);
    if (!ids.length) {
      var e = h('div', 'cgp-empty');
      e.innerHTML = '还没有内容包<br>点「导入文件」载入一个，或「导出当前卡池」做个模板';
      el.list.appendChild(e);
      return;
    }

    ids.sort(function (a, b) {
      var pa = state.packs[a], pb = state.packs[b];
      return (pb.ts || 0) - (pa.ts || 0);
    });

    ids.forEach(function (id) {
      var pack = state.packs[id];
      var on = state.active.indexOf(id) >= 0;

      var item = h('div', 'cgp-item' + (on ? ' on' : ''));

      var row = h('div', 'cgp-row');
      var nm = h('div', 'cgp-nm');
      nm.appendChild(h('div', 't', pack.name));
      nm.appendChild(h('div', 's',
        (pack.mode === 'replace' ? '替换 · ' : '追加 · ') +
        countCards(pack) + ' 张' + (pack.author ? ' · ' + pack.author : '')));

      var sw = h('div', 'cgp-sw' + (on ? ' on' : ''));
      sw.appendChild(h('i'));
      sw.addEventListener('click', function () {
        var i = state.active.indexOf(id);
        if (i >= 0) state.active.splice(i, 1);
        else state.active.push(id);
        saveState();
        applyPacks();
        renderList();
      });

      row.appendChild(nm);
      row.appendChild(sw);

      var act = h('div', 'cgp-act');
      var be = h('button', null, '导出');
      var bd = h('button', 'del', '删除');
      be.addEventListener('click', function () {
        download('pack-' + pack.name.replace(/[\\/:*?"<>|]/g, '_') + '.json',
          JSON.stringify(exportPack(id), null, 2));
      });
      bd.addEventListener('click', function () {
        if (!confirm('删除内容包《' + pack.name + '》？')) return;
        delete state.packs[id];
        var i = state.active.indexOf(id);
        if (i >= 0) state.active.splice(i, 1);
        saveState();
        applyPacks();
        renderList();
      });
      act.appendChild(be);
      act.appendChild(bd);

      if (pack.desc) {
        var d = h('div', 's', pack.desc);
        d.style.cssText = 'font-size:11.5px;color:#7f7692;margin-top:5px';
        item.appendChild(d);
      }
      item.appendChild(row);
      item.appendChild(act);
      el.list.appendChild(item);
    });
  }

  function refreshStats() {
    if (!el.stat) return;
    var C = global.CARDS || {};
    var parts = [];
    POOLS.forEach(function (p) {
      var n = Array.isArray(C[p]) ? C[p].length : 0;
      parts.push('<span>' + POOL_LABEL[p] + ' <b>' + n + '</b></span>');
    });
    el.stat.innerHTML = parts.join('');
  }

  function open() {
    buildUI();
    el.mask.classList.add('on');
    renderList();
    refreshStats();
  }

  function close() {
    if (el.mask) el.mask.classList.remove('on');
  }

  /* ---------------- 启动 ---------------- */

  function boot() {
    loadState();
    snapshotNative();
    applyPacks();
    injectCSS();
    buildUI();
    renderList();
    refreshStats();
    console.log('[packs] 就绪 · 已启用 ' + state.active.length + ' 个内容包');
  }

  global.CGPacks = {
    version: '1.0.0',
    open: open,
    close: close,
    importPack: importPack,
    importFromText: importFromText,
    exportPack: exportPack,
    exportCurrentAsPack: exportCurrentAsPack,
    apply: applyPacks,
    state: state,
    normalizePack: normalizePack,
    POOLS: POOLS
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
