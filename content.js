/* Stepik: свои галочки — content script (v1.6).
 * Всё локально: состояние хранится в chrome.storage.local.
 *
 * Против мигания: Ember на Stepik постоянно перезаписывает class
 * у плиток шагов, поэтому в сами плитки мы НИЧЕГО не пишем.
 * Серость задаётся инжект-таблицей стилей в <head> (Ember её не трогает),
 * а селекторы целятся по собственной разметке Stepik:
 * a[href=".../lesson/L/step/N"] и div[data-step-position="N"].
 * Правила строятся напрямую из сохранённых отметок и не зависят
 * от сканирования страницы — пересоздание узлов ни на что не влияет. */
(() => {
  "use strict";

  const DEFAULTS = { enabled: true, muteNative: true, hideGreen: false };
  let settings = { ...DEFAULTS };
  let marks = {};

  const LS_RE = /\/lesson\/(?:[^/?#]*?-)?(\d+)(?:\/step\/(\d+))?/;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const RGB_RE = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/g;
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "IMG", "VIDEO", "CANVAS", "IFRAME"]);

  /* Текущее желаемое состояние (для диффа и быстрого восстановления) */
  let rowEls = new Set();   // [data-spx-marked]
  let hideEls = new Set();  // [data-spx-green="hide"]
  let softEls = new Set();  // [data-spx-green="soft"]
  let styleEl = null;
  let lastCssText = "";

  /* ---------- storage ---------- */

  function load(cb) {
    chrome.storage.local.get({ settings: DEFAULTS, marks: {} }, (data) => {
      settings = { ...DEFAULTS, ...(data.settings || {}) };
      marks = data.marks || {};
      cb && cb();
    });
  }

  function saveMarks() { chrome.storage.local.set({ marks }); }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.settings) settings = { ...DEFAULTS, ...(changes.settings.newValue || {}) };
    if (changes.marks) marks = changes.marks.newValue || {};
    render();
  });

  /* ---------- helpers ---------- */

  function parseLink(a) {
    const m = (a.getAttribute("href") || "").match(LS_RE);
    if (!m) return null;
    return {
      lessonId: m[1],
      lessonKey: "L" + m[1],
      stepKey: m[2] ? "L" + m[1] + "S" + m[2] : null
    };
  }

  function classify(a) {
    let node = a.parentElement;
    for (let d = 0; d < 4 && node && node !== document.body; d++, node = node.parentElement) {
      const links = node.querySelectorAll('a[href*="/lesson/"]');
      if (links.length > 1) {
        const infos = [];
        links.forEach((l) => { const i = parseLink(l); if (i) infos.push(i); });
        if (!infos.length) return "lesson";
        const sameLesson = infos.every((i) => i.lessonId === infos[0].lessonId);
        const diffSteps = new Set(infos.map((i) => i.stepKey)).size > 1;
        return sameLesson && diffSteps ? "step" : "lesson";
      }
    }
    return "lesson";
  }

  function markedFor(info, kind) {
    return kind === "step"
      ? !!(info.stepKey && marks[info.stepKey])
      : !!marks[info.lessonKey];
  }

  function toggle(key) {
    if (marks[key]) delete marks[key];
    else marks[key] = 1;
    saveMarks();
    render();
  }

  function unmarkLesson(id) {
    delete marks["L" + id];
    const prefix = "L" + id + "S";
    Object.keys(marks).forEach((k) => { if (k.startsWith(prefix)) delete marks[k]; });
  }

  function rowFor(a) {
    const row =
      a.closest('li, [class*="lesson-item"], [class*="lesson_"], [class*="Lesson"]') || a;
    if (row !== a && row.querySelectorAll('a[href*="/lesson/"]').length > 1) return a;
    return row;
  }

  /* ---------- цвет ---------- */

  function hasGreen(str) {
    if (!str || str === "none") return false;
    RGB_RE.lastIndex = 0;
    let m;
    while ((m = RGB_RE.exec(str))) {
      const r = +m[1], g = +m[2], b = +m[3];
      if (g > 80 && g > r + 25 && g > b + 25) return true;
    }
    return false;
  }

  function isGreenEl(el, cs) {
    if (hasGreen(cs.backgroundColor)) return true;
    if (hasGreen(cs.backgroundImage)) return true;
    if (hasGreen(cs.borderLeftColor) && parseFloat(cs.borderLeftWidth) > 0) return true;
    if (el.namespaceURI === SVG_NS && (hasGreen(cs.fill) || hasGreen(cs.stroke))) return true;
    return false;
  }

  function subtreeHasGreen(root) {
    const els = [root, ...root.getElementsByTagName("*")];
    for (const el of els) {
      if (SKIP_TAGS.has(el.tagName)) continue;
      if (isGreenEl(el, getComputedStyle(el))) return true;
    }
    return false;
  }

  function collectDegreen(root, wantHide, wantSoft) {
    if (!root || SKIP_TAGS.has(root.tagName)) return;
    const els = [root, ...root.getElementsByTagName("*")];
    for (let i = 0; i < els.length; i++) {
      let el = els[i];
      const tag = el.tagName;
      if (SKIP_TAGS.has(tag)) continue;
      if (el.classList.contains("spx-btn") || el.classList.contains("spx-toast")) continue;

      const cs = getComputedStyle(el);
      if (!isGreenEl(el, cs)) continue;
      if (el.namespaceURI === SVG_NS && tag !== "svg") {
        const r = el.closest("svg");
        if (r) el = r;
      }
      const small = Math.min(el.offsetWidth || 999, el.offsetHeight || 999) <= 32;
      (small ? wantHide : wantSoft).add(el);
    }
  }

  /* ---------- панель квадратиков шагов ---------- */

  function squareChildren(container) {
    const out = [];
    for (const ch of container.children) {
      if (!(ch instanceof HTMLElement)) continue;
      const w = ch.offsetWidth, h = ch.offsetHeight;
      if (w >= 14 && w <= 64 && h >= 14 && h <= 64 && Math.abs(w - h) <= 14) out.push(ch);
    }
    return out;
  }

  function findTabBars() {
    const bars = [];
    const all = document.body.getElementsByTagName("*");
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (!(el instanceof HTMLElement)) continue;
      const n = el.children.length;
      if (n < 2 || n > 45) continue;
      const sq = squareChildren(el);
      if (sq.length < 2 || sq.length < n * 0.7) continue;
      const top0 = sq[0].getBoundingClientRect().top;
      let sameRow = true;
      for (const c of sq) {
        if (Math.abs(c.getBoundingClientRect().top - top0) > 8) { sameRow = false; break; }
      }
      if (!sameRow) continue;
      bars.push({ container: el, tabs: sq });
    }
    return bars.filter((b) => !bars.some((o) => o !== b && b.container.contains(o.container)));
  }

  /* Инжект-таблица стилей: серость плиток шагов задаётся правилами
   * по разметке самого Stepik. В узлы плиток ничего не пишем —
   * пересоздание и перезапись class со стороны Ember нам безразличны. */
  function ensureStyleEl() {
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.getElementById("spx-style");
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "spx-style";
        (document.head || document.documentElement).appendChild(styleEl);
      }
    }
    return styleEl;
  }

  const GRAY =
    "{filter:grayscale(1) brightness(0.78)!important;opacity:0.55!important;" +
    "transition:none!important;animation:none!important;}";

  /* Правило для плитки зависит ТОЛЬКО от data-step-position (статичный
   * атрибут из шаблона Stepik, есть у узла с рождения) и от атрибута
   * урока на <html>, который ставим мы сами и никто не перезаписывает.
   * Пересборка детей плитки Ember-ом ни на что не влияет. */
  function stepSelectors(L, n) {
    return [
      `html[data-spx-lesson="${L}"] [data-step-position="${n}"]`,
      // ссылки плитки — запасной слой на случай другой вёрстки
      `a[href^="/lesson/${L}/step/${n}?"]`,
      `a[href$="/lesson/${L}/step/${n}"]`,
      `a[href*="-${L}/step/${n}?"]`,
      `a[href$="-${L}/step/${n}"]`
    ];
  }

  /* Текущий урок — атрибутом на <html> (синхронно с адресом страницы) */
  function setLessonAttr() {
    const m = location.pathname.match(LS_RE);
    const val = m ? m[1] : "";
    const root = document.documentElement;
    if (root.getAttribute("data-spx-lesson") !== val) {
      root.setAttribute("data-spx-lesson", val);
    }
  }

  function syncStylesheet() {
    const rules = [];
    if (settings.enabled && settings.muteNative) {
      for (const k of Object.keys(marks)) {
        const m = k.match(/^L(\d+)S(\d+)$/);
        if (m) rules.push(stepSelectors(m[1], m[2]).join(",") + GRAY);
      }
    }
    const css = rules.join("\n");
    const el = ensureStyleEl();
    if (css !== lastCssText) {
      el.textContent = css;
      lastCssText = css;
    }
  }

  /* ---------- применение состояния (атрибуты, дифф) ---------- */

  function applyAttrDiff(prev, next, attr, value) {
    prev.forEach((el) => {
      if (!next.has(el) && el.isConnected) el.removeAttribute(attr);
    });
    next.forEach((el) => {
      if (el.isConnected && el.getAttribute(attr) !== value) el.setAttribute(attr, value);
    });
  }

  function render() {
    const body = document.body;
    if (!body) return;
    body.classList.toggle("spx-off", !settings.enabled);
    setLessonAttr();

    const wantRows = new Set();
    const wantHide = new Set();
    const wantSoft = new Set();

    const globalGreen = settings.enabled && settings.hideGreen;
    const onCoursePage = location.pathname.includes("/course/");

    if (settings.enabled) {
      document.querySelectorAll('a[href*="/lesson/"]').forEach((a) => {
        const info = parseLink(a);
        if (!info) return;

        const kind = classify(a);
        const mute = markedFor(info, kind) && settings.muteNative;

        if (kind === "step") {
          // плитки шагов серятся таблицей стилей — узлы не трогаем
        } else if (mute) {
          const row = rowFor(a);
          wantRows.add(row);
          if (!globalGreen) collectDegreen(row, wantHide, wantSoft);
        }

        if (onCoursePage && kind === "lesson") {
          let btn = a.querySelector(":scope > .spx-btn");
          if (!btn && !a.dataset.spxBtn) {
            a.dataset.spxBtn = "1";
            btn = document.createElement("button");
            btn.type = "button";
            btn.className = "spx-btn";
            btn.setAttribute("aria-label", "Моя отметка: пройдено / не пройдено");
            const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
            btn.addEventListener("pointerdown", stop);
            btn.addEventListener("mousedown", stop);
            btn.addEventListener("click", (e) => { stop(e); toggle(info.lessonKey); });
            a.appendChild(btn);
          }
          if (btn) btn.classList.toggle("spx-on", !!marks[info.lessonKey]);
        }
      });

      if (globalGreen) collectDegreen(document.body, wantHide, wantSoft);
    }

    applyAttrDiff(rowEls, wantRows, "data-spx-marked", "1");

    // degreen: один атрибут с двумя значениями
    hideEls.forEach((el) => {
      if (!wantHide.has(el) && !wantSoft.has(el) && el.isConnected) el.removeAttribute("data-spx-green");
    });
    softEls.forEach((el) => {
      if (!wantHide.has(el) && !wantSoft.has(el) && el.isConnected) el.removeAttribute("data-spx-green");
    });
    wantHide.forEach((el) => {
      if (el.isConnected && el.getAttribute("data-spx-green") !== "hide") el.setAttribute("data-spx-green", "hide");
    });
    wantSoft.forEach((el) => {
      if (el.isConnected && el.getAttribute("data-spx-green") !== "soft") el.setAttribute("data-spx-green", "soft");
    });

    syncStylesheet();

    rowEls = wantRows;
    hideEls = wantHide;
    softEls = wantSoft;

    observer.takeRecords();
  }

  /* ---------- мгновенное восстановление между полными пересчётами ---------- */

  function quickRestore() {
    ensureStyleEl();
    setLessonAttr();
    const keep = (set, attr, value) => {
      set.forEach((el) => {
        if (el.isConnected && el.getAttribute(attr) !== value) el.setAttribute(attr, value);
      });
    };
    keep(rowEls, "data-spx-marked", "1");
    hideEls.forEach((el) => {
      if (el.isConnected && el.getAttribute("data-spx-green") !== "hide") el.setAttribute("data-spx-green", "hide");
    });
    softEls.forEach((el) => {
      if (el.isConnected && el.getAttribute("data-spx-green") !== "soft") el.setAttribute("data-spx-green", "soft");
    });
  }

  /* ---------- ПКМ: контекстное меню ---------- */

  let ctxTarget = null;
  document.addEventListener("contextmenu", (e) => { ctxTarget = e.target; }, true);

  function resolveTarget() {
    const el = ctxTarget;
    if (el && el.closest) {
      const a = el.closest('a[href*="/lesson/"]');
      if (a) {
        const i = parseLink(a);
        if (i) return { single: i, kind: classify(a) };
      }
      const mUrl = location.pathname.match(LS_RE);
      if (mUrl) {
        for (const bar of findTabBars()) {
          if (bar.container.contains(el)) {
            const idx = bar.tabs.findIndex((tb) => tb === el || tb.contains(el));
            if (idx >= 0) {
              return {
                single: {
                  lessonId: mUrl[1],
                  lessonKey: "L" + mUrl[1],
                  stepKey: "L" + mUrl[1] + "S" + (idx + 1)
                },
                kind: "step",
                stepNo: idx + 1
              };
            }
          }
        }
      }
      let node = el;
      for (let d = 0; d < 10 && node && node !== document.body; d++, node = node.parentElement) {
        if (!node.querySelectorAll) continue;
        const links = node.querySelectorAll('a[href*="/lesson/"]');
        if (links.length === 1) {
          const i = parseLink(links[0]);
          if (i) return { single: i, kind: classify(links[0]) };
        }
        if (links.length > 1) {
          if (links.length > 60) break;
          const infos = [];
          links.forEach((l) => { const i = parseLink(l); if (i) infos.push(i); });
          const sameLesson = infos.length && infos.every((i) => i.lessonId === infos[0].lessonId);
          if (sameLesson) break;
          const ids = new Set(infos.map((i) => i.lessonId));
          if (ids.size) return { section: [...ids] };
          break;
        }
      }
    }
    const m = location.pathname.match(LS_RE);
    if (m) {
      return {
        single: {
          lessonId: m[1],
          lessonKey: "L" + m[1],
          stepKey: m[2] ? "L" + m[1] + "S" + m[2] : null
        },
        kind: m[2] ? "step" : "lesson"
      };
    }
    return null;
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "spx-menu" || !settings.enabled) return;
    const t = resolveTarget();
    if (!t) {
      toast("Не удалось определить урок — кликните ПКМ по уроку или шагу");
      return;
    }

    if (msg.action === "mark-step") {
      if (t.section) {
        t.section.forEach((id) => { marks["L" + id] = 1; });
        toast("Помечен раздел: уроков — " + t.section.length);
      } else if (t.kind === "step" && t.single.stepKey) {
        marks[t.single.stepKey] = 1;
        toast("Шаг помечен непройденным" + (t.stepNo ? " (шаг " + t.stepNo + ")" : ""));
      } else {
        marks[t.single.lessonKey] = 1;
        toast("Это строка урока — помечен урок целиком");
      }
    } else if (msg.action === "mark-lesson") {
      if (t.section) {
        t.section.forEach((id) => { marks["L" + id] = 1; });
        toast("Помечен раздел: уроков — " + t.section.length);
      } else {
        marks[t.single.lessonKey] = 1;
        toast("Урок помечен непройденным");
      }
    } else if (msg.action === "unmark") {
      if (t.section) {
        t.section.forEach(unmarkLesson);
        toast("Отметки раздела сняты: уроков — " + t.section.length);
      } else if (t.kind === "step" && t.single.stepKey) {
        delete marks[t.single.stepKey];
        toast("Отметка шага снята");
      } else {
        unmarkLesson(t.single.lessonId);
        toast("Отметки урока сняты — как на Stepik");
      }
    } else {
      return;
    }
    saveMarks();
    render();
  });

  /* ---------- toast ---------- */

  let toastEl = null, toastTimer = null;
  function toast(text) {
    if (!toastEl || !toastEl.isConnected) {
      toastEl = document.createElement("div");
      toastEl.className = "spx-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add("spx-toast-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("spx-toast-show"), 2400);
  }

  /* ---------- Alt+клик ---------- */

  document.addEventListener(
    "click",
    (e) => {
      if (!e.altKey || !settings.enabled) return;
      const a = e.target && e.target.closest && e.target.closest('a[href*="/lesson/"]');
      if (!a) return;
      const info = parseLink(a);
      if (!info) return;
      e.preventDefault();
      e.stopPropagation();
      const kind = classify(a);
      toggle(kind === "step" && info.stepKey ? info.stepKey : info.lessonKey);
    },
    true
  );

  /* ---------- SPA ---------- */

  let t = null;
  const observer = new MutationObserver(() => {
    quickRestore(); // микрозадача выполняется до отрисовки кадра — мигание невозможно
    clearTimeout(t);
    t = setTimeout(render, 400);
    observer.takeRecords();
  });

  load(() => {
    render();
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style"]
    });
  });
})();
