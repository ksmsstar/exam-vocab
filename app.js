/* 四六级必考词汇 · 界面逻辑 */
(function () {
  "use strict";

  var DATA = window.VOCAB_DATA;
  var Core = window.VocabCore;
  var KEY = "exam_vocab_v1";
  var REMIND_HOUR = 23;

  var state;
  var dict = {};
  var queue = [];
  var current = null;
  var answered = false;
  var storageOK = true;
  var planDay = "today";
  var remindTimer = null;
  var snoozeUntil = 0;
  var titleTimer = null;

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /* ---------------- 存储 ---------------- */
  function probeStorage() {
    try {
      var k = KEY + "_probe";
      localStorage.setItem(k, "1");
      localStorage.removeItem(k);
      return true;
    } catch (e) { return false; }
  }

  function loadState() {
    storageOK = probeStorage();
    if (!storageOK) { return Core.newState(); }
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) { return Core.newState(); }
      return Core.normalize(JSON.parse(raw));
    } catch (e) { return Core.newState(); }
  }

  function saveState() {
    if (!storageOK) { return; }
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { storageOK = false; }
  }

  /* ---------------- 提醒 ---------------- */
  function toast(msg, ms) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.hidden = true; }, ms || 1800);
  }

  function buzz(ms) {
    if (navigator.vibrate) { try { navigator.vibrate(ms || 8); } catch (e) {} }
  }

  function speak(text) {
    if (!window.speechSynthesis || !text) { return; }
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(String(text).replace(/\(.*?\)/g, ""));
      u.lang = "en-US";
      u.rate = 0.92;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* ---------------- 视图切换 ---------------- */
  function switchView(name) {
    ["today", "plan", "tpl", "lib"].forEach(function (v) {
      var view = $("view-" + v);
      if (view) { view.hidden = v !== name; }
    });
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-view") === name);
    });
    $("main").scrollTop = 0;
    if (name === "plan") { renderPlan(); }
    if (name === "tpl") { renderTemplates(); }
    if (name === "lib") { renderLib(); }
    if (name === "today") { renderToday(); }
  }

  /* ---------------- 今日 ---------------- */
  function buildQueue() {
    queue = Core.buildQueue(state, dict, { now: Date.now(), theme: state.settings.theme });
    current = null;
    answered = false;
  }

  function renderToday() {
    renderCheckin();
    renderChips();
    renderProgress();
    if (!queue.length) { showDone(); } else { showDoneCard(); renderCard(); }
  }

  function renderProgress() {
    var s = Core.stats(state, Date.now());
    var remaining = queue.length;
    var total = s.answered + remaining;
    $("bar-fill").style.width = (total ? Math.min(100, Math.round(s.answered / total * 100)) : 100) + "%";
    $("today-line").textContent = "今日 " + s.answered + " / " + total;
    $("queue-line").textContent = "剩余 " + remaining;
  }

  function renderCheckin() {
    var now = Date.now();
    $("streak-n").textContent = Core.streak(state, now);
    var dots = Core.last7(state, now);
    $("week-dots").innerHTML = dots.map(function (d) {
      return '<i class="' + (d.checked ? "on" : "") + '" title="' + d.key + '"></i>';
    }).join("");
    var today = Core.dayKey(now);
    $("checkin-btn").textContent = Core.isChecked(state, today) ? "已打卡" : "打卡";
    $("checkin-btn").disabled = Core.isChecked(state, today);
  }

  function renderChips() {
    var box = $("theme-chips");
    var weakN = Core.weakList(state, dict).length;
    var html = '<button class="chip" data-theme="all" type="button">全部</button>';
    html += '<button class="chip" data-theme="weak" type="button">易错' + (weakN ? " " + weakN : "") + "</button>";
    DATA.categories.forEach(function (c) {
      html += '<button class="chip" data-theme="' + c.id + '" type="button">' + esc(c.name) + "</button>";
    });
    var scroll = box.scrollLeft;
    box.innerHTML = html;
    box.scrollLeft = scroll;
    Array.prototype.forEach.call(box.children, function (b) {
      b.classList.toggle("on", b.getAttribute("data-theme") === state.settings.theme);
      b.addEventListener("click", function () {
        state.settings.theme = b.getAttribute("data-theme");
        saveState();
        buildQueue();
        renderToday();
      });
    });
  }

  function promptClass(text) {
    var n = String(text || "").length;
    if (n > 26) { return "len-xl"; }
    if (n > 16) { return "len-l"; }
    if (n > 9) { return "len-m"; }
    return "";
  }

  function renderCard() {
    if (!queue.length) { showDone(); return; }
    var id = queue[0];
    var item = dict[id];
    if (!item) { queue.shift(); renderCard(); return; }

    current = item;
    answered = false;

    var isNew = !state.words[id];
    $("card-tag").textContent = state.settings.theme === "weak" ? "易错" : (isNew ? "新词" : "复习");
    $("card-mode").textContent = state.settings.mode === "zh2en" ? "中 → 英" : "英 → 中";

    var p = $("prompt");
    var text = state.settings.mode === "zh2en" ? item.zh : item.en;
    p.textContent = text;
    p.className = "prompt " + promptClass(text) + (state.settings.mode === "zh2en" ? " zh" : "");

    $("answer").hidden = true;
    $("actions").hidden = false;
    $("next-wrap").hidden = true;
    $("hint-line").hidden = false;
    $("card").hidden = false;
    $("card").className = "card";
  }

  function reveal() {
    if (!current) { return; }
    $("answer-word").textContent = current.en;
    $("answer-mean").textContent = current.zh;
    var col = $("answer-col");
    if (current.col) { col.textContent = current.col; col.hidden = false; }
    else { col.hidden = true; }
    $("answer").hidden = false;
    $("actions").hidden = true;
    $("next-wrap").hidden = false;
    $("hint-line").hidden = true;
  }

  function choose(correct) {
    if (answered || !current) { return; }
    answered = true;
    var id = current.id;
    Core.recordAnswer(state, id, correct, Date.now());
    saveState();
    buzz(correct ? 6 : [10, 40, 10]);
    queue.shift();
    if (!correct) { Core.insertLater(queue, id, 4); }
    renderProgress();
    renderChips();
    reveal();
  }

  function next() {
    if (!answered && current) { return; }
    if (!queue.length) { showDone(); return; }
    renderCard();
    renderProgress();
  }

  function showDoneCard() {
    $("card").hidden = false;
    $("done").hidden = true;
    $("actions").hidden = false;
    $("next-wrap").hidden = true;
  }

  function showDone() {
    var now = Date.now();
    var s = Core.stats(state, now);
    if (s.answered > 0) { Core.checkin(state, now); saveState(); }
    renderCheckin();
    $("card").hidden = true;
    $("actions").hidden = true;
    $("next-wrap").hidden = true;
    $("done").hidden = false;
    $("done-sub").textContent = s.answered > 0
      ? "今天答了 " + s.answered + " 次，正确 " + s.correct + " 次，已自动打卡。"
      : "今天的队列是空的。去「计划」设个新词数，或换个主题看看。";
    renderProgress();
  }

  /* ---------------- 滑动 ---------------- */
  function bindSwipe() {
    var card = $("card");
    var startX = 0, startY = 0, dx = 0, active = false;

    card.addEventListener("pointerdown", function (e) {
      if (answered || !current) { return; }
      if (e.target.closest("button")) { return; }
      active = true; startX = e.clientX; startY = e.clientY; dx = 0;
      card.classList.add("swiping");
    });

    card.addEventListener("pointermove", function (e) {
      if (!active) { return; }
      dx = e.clientX - startX;
      var dy = e.clientY - startY;
      if (Math.abs(dx) < Math.abs(dy) && Math.abs(dy) > 12) { return; }
      if (Math.abs(dx) > 6) {
        card.style.transform = "translateX(" + (dx * 0.55) + "px) rotate(" + (dx * 0.01) + "deg)";
        card.style.opacity = String(1 - Math.min(0.35, Math.abs(dx) / 600));
      }
    });

    function end() {
      if (!active) { return; }
      active = false;
      card.classList.remove("swiping");
      card.style.transform = "";
      card.style.opacity = "";
      if (dx > 64) { choose(true); }
      else if (dx < -64) { choose(false); }
      dx = 0;
    }
    card.addEventListener("pointerup", end);
    card.addEventListener("pointercancel", end);
    card.addEventListener("pointerleave", end);
  }

  /* ---------------- 计划 ---------------- */
  function planKey() {
    var now = Date.now();
    return planDay === "tomorrow" ? Core.addDaysKey(Core.dayKey(now), 1) : Core.dayKey(now);
  }

  function renderPlan() {
    var key = planKey();
    var plan = Core.getPlan(state, key);
    $("plan-count").value = plan.n;
    var label = key.slice(5).replace("-", " 月 ") + " 日";
    $("plan-date-label").textContent = (planDay === "tomorrow" ? "明天 · " : "今天 · ") + label;

    var due = Core.buildQueue(state, dict, { now: Date.now(), theme: state.settings.theme }).length;
    $("plan-review").textContent = planDay === "today"
      ? "当前队列还有 " + due + " 张卡（含到期复习）。"
      : "明天到期复习会由系统自动安排。";

    renderChipsInto("add-chips", plan.add, "add");
    renderChipsInto("skip-chips", plan.skip, "skip");
    $("add-count").textContent = plan.add.length ? "· " + plan.add.length : "";
    $("skip-count").textContent = plan.skip.length ? "· " + plan.skip.length : "";
  }

  function renderChipsInto(id, ids, kind) {
    var box = $(id);
    box.innerHTML = "";
    ids.forEach(function (wid) {
      var item = dict[wid];
      if (!item) { return; }
      var el = document.createElement("span");
      el.className = "mini";
      el.innerHTML = "<span>" + esc(item.en) + "</span>";
      var x = document.createElement("button");
      x.type = "button";
      x.textContent = "×";
      x.addEventListener("click", function () {
        var key = planKey();
        var plan = Core.getPlan(state, key);
        plan[kind] = plan[kind].filter(function (v) { return v !== wid; });
        Core.setPlan(state, key, plan);
        saveState();
        renderPlan();
      });
      el.appendChild(x);
      box.appendChild(el);
    });
  }

  function searchDict(q) {
    q = String(q || "").trim().toLowerCase();
    if (!q) { return []; }
    var out = [];
    Object.keys(dict).forEach(function (id) {
      var it = dict[id];
      if (it.en.toLowerCase().indexOf(q) !== -1 || it.zh.indexOf(q) !== -1) { out.push(it); }
    });
    out.sort(function (a, b) { return a.order - b.order; });
    return out.slice(0, 8);
  }

  function renderSearch(inputId, boxId, kind) {
    var q = $(inputId).value;
    var box = $(boxId);
    var items = searchDict(q);
    box.innerHTML = "";
    if (!q.trim()) { return; }
    if (!items.length) {
      box.innerHTML = '<div class="muted" style="padding:10px 4px">没找到</div>';
      return;
    }
    items.forEach(function (it) {
      var key = planKey();
      var plan = Core.getPlan(state, key);
      var inList = plan[kind].indexOf(it.id) !== -1;
      var learned = !!state.words[it.id];
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "result";
      btn.style.width = "100%";
      btn.style.background = "transparent";
      btn.style.border = "0";
      btn.style.textAlign = "left";
      btn.disabled = inList || (kind === "add" && learned);
      btn.innerHTML = '<span class="en">' + esc(it.en) + '</span><span class="zh">' + esc(it.zh) + "</span>";
      btn.addEventListener("click", function () {
        var k = planKey();
        var p = Core.getPlan(state, k);
        if (p[kind].indexOf(it.id) === -1) { p[kind].push(it.id); }
        if (kind === "add") { p.skip = p.skip.filter(function (v) { return v !== it.id; }); }
        Core.setPlan(state, k, p);
        saveState();
        renderPlan();
        $(inputId).value = "";
        box.innerHTML = "";
      });
      box.appendChild(btn);
    });
  }

  /* ---------------- 模板 ---------------- */
  function renderTemplates() {
    if ($("tpl-list").dataset.built === "1") { return; }
    var html = "";
    DATA.templates.forEach(function (t) {
      var cat = DATA.categories.filter(function (c) { return c.id === t.cat; })[0];
      html += '<details class="tpl"><summary><span>' + esc(cat ? cat.name : t.cat) + " · " + esc(t.title) +
        '</span><span class="cnt">' + t.lines.length + ' 句</span></summary><div class="tpl-body">';
      t.lines.forEach(function (line) {
        html += '<div class="tpl-line"><div class="en">' + esc(line[0]) + '</div><div class="zh">' + esc(line[1]) + "</div></div>";
      });
      html += "</div></details>";
    });
    $("tpl-list").innerHTML = html;
    $("tpl-list").dataset.built = "1";
  }

  /* ---------------- 词库 ---------------- */
  function renderLib() {
    var q = ($("lib-search").value || "").trim().toLowerCase();
    var box = $("lib-list");
    var list = [];
    Object.keys(dict).forEach(function (id) {
      var it = dict[id];
      if (q && it.en.toLowerCase().indexOf(q) === -1 && it.zh.indexOf(q) === -1) { return; }
      list.push(it);
    });
    list.sort(function (a, b) { return a.order - b.order; });
    $("lib-count").textContent = "· 共 " + Object.keys(dict).length + " 条" + (q ? "，匹配 " + list.length : "");

    var frag = document.createDocumentFragment();
    list.slice(0, 400).forEach(function (it) {
      var cat = DATA.categories.filter(function (c) { return c.id === it.cat; })[0];
      var row = document.createElement("div");
      row.className = "lib-row";
      row.innerHTML = '<div class="top"><span class="en">' + esc(it.en) + '</span><span class="cat">' +
        esc(it.cat === "custom" ? "自建" : (cat ? cat.name : it.cat)) + "</span></div>" +
        '<div class="zh">' + esc(it.zh) + "</div>" +
        (it.col ? '<div class="col" hidden>' + esc(it.col) + "</div>" : "");
      row.addEventListener("click", function () {
        var c = row.querySelector(".col");
        if (c) { c.hidden = !c.hidden; }
      });
      frag.appendChild(row);
    });
    box.innerHTML = "";
    box.appendChild(frag);
    if (!list.length) { box.innerHTML = '<div class="muted" style="padding:16px 2px">没有匹配的词</div>'; }
    renderWeak();
  }

  function renderWeak() {
    var weak = Core.weakList(state, dict);
    $("weak-count").textContent = "· " + weak.length + " 条";
    var box = $("weak-list");
    if (!weak.length) {
      box.innerHTML = '<div class="muted" style="padding:14px 2px">还没有易错词。点「不记得」的词会自动进这里。</div>';
      return;
    }
    var frag = document.createDocumentFragment();
    weak.slice(0, 40).forEach(function (w) {
      var row = document.createElement("div");
      row.className = "lib-row";
      row.innerHTML = '<div class="top"><span class="en">' + esc(w.item.en) + '</span><span class="cat">错 ' + w.bad + " 次</span></div>" +
        '<div class="zh">' + esc(w.item.zh) + "</div>" +
        (w.item.col ? '<div class="col">' + esc(w.item.col) + "</div>" : "");
      frag.appendChild(row);
    });
    box.innerHTML = "";
    box.appendChild(frag);
  }

  /* ---------------- 导入导出 ---------------- */
  function addCustom(rows) {
    var added = 0, skipped = 0;
    rows.forEach(function (r) {
      var exists = Object.keys(dict).some(function (id) { return dict[id].en.toLowerCase() === r.en.toLowerCase(); });
      if (exists || !r.en) { skipped += 1; return; }
      state.custom.push({ en: r.en, zh: r.zh });
      added += 1;
    });
    dict = Core.dictWithCustom(DATA, state);
    saveState();
    return { added: added, skipped: skipped };
  }

  function reportImport(added, skipped) {
    var el = $("import-report");
    el.hidden = false;
    el.textContent = "导入完成：新增 " + added + " 条" + (skipped ? "，跳过重复 " + skipped + " 条" : "") + "。";
    buildQueue();
    renderToday();
    renderLib();
  }

  function parseDelimited(text) {
    return Core.parseRows(text);
  }

  function readFile(file, cb) {
    var name = (file.name || "").toLowerCase();
    if (/\.xlsx?$/.test(name) && window.XLSX) {
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var wb = window.XLSX.read(new Uint8Array(fr.result), { type: "array" });
          var sheet = wb.Sheets[wb.SheetNames[0]];
          var rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
          var out = [];
          rows.forEach(function (r) {
            var en = String(r[0] || "").trim();
            var zh = String(r[1] || "").trim();
            if (!en || !/[A-Za-z]/.test(en)) { return; }
            if (/^(word|english|单词|英文)$/i.test(en)) { return; }
            out.push({ en: en, zh: zh || "（待补充）" });
          });
          cb(out);
        } catch (e) { toast("Excel 解析失败，试试导出成 CSV"); }
      };
      fr.readAsArrayBuffer(file);
    } else {
      var r2 = new FileReader();
      r2.onload = function () { cb(parseDelimited(r2.result)); };
      r2.readAsText(file, "utf-8");
    }
  }

  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || "application/json;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------------- 提醒 ---------------- */
  function reminderDue() {
    if (Date.now() < snoozeUntil) { return false; }
    var st = Core.stats(state, Date.now());
    // 全新用户还没开始背，先别弹提醒
    if (!st.total && !st.answered) { return false; }
    var now = new Date();
    return now.getHours() >= REMIND_HOUR && !Core.isChecked(state, Core.dayKey(Date.now()));
  }

  function checkReminder() {
    var box = $("reminder");
    if (reminderDue()) {
      box.hidden = false;
      $("reminder-sub").textContent = "已经 " + new Date().getHours() + " 点了，今天的词还没背完。";
      if (!window.Notification) { $("reminder-perm").hidden = true; }
      else if (Notification.permission === "default") { $("reminder-perm").hidden = false; }
      else { $("reminder-perm").hidden = true; }
      startTitleFlash();
    } else {
      box.hidden = true;
      stopTitleFlash();
    }
  }

  function startTitleFlash() {
    if (titleTimer) { return; }
    var on = false;
    titleTimer = setInterval(function () {
      on = !on;
      document.title = on ? "⏰ 还没打卡" : "四六级必考词汇";
    }, 1200);
  }

  function stopTitleFlash() {
    if (titleTimer) { clearInterval(titleTimer); titleTimer = null; }
    document.title = "四六级必考词汇";
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    state = loadState();
    dict = Core.dictWithCustom(DATA, state);
    $("total-pill").textContent = Object.keys(dict).length + " 词";

    if (!storageOK) {
      setTimeout(function () {
        toast("浏览器没给本地存储权限，进度只在本页有效，记得去「词库」导出备份", 5000);
      }, 800);
    }

    buildQueue();
    bindSwipe();
    renderToday();

    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) {
      b.addEventListener("click", function () { switchView(b.getAttribute("data-view")); });
    });

    $("btn-bad").addEventListener("click", function () { choose(false); });
    $("btn-good").addEventListener("click", function () { choose(true); });
    $("btn-next").addEventListener("click", next);
    $("speak-btn").addEventListener("click", function (e) {
      e.stopPropagation();
      if (current) { speak(current.en); }
    });

    $("checkin-btn").addEventListener("click", function () {
      Core.checkin(state, Date.now());
      saveState();
      renderCheckin();
      toast("打卡完成");
    });

    $("done-more").addEventListener("click", function () {
      var key = Core.dayKey(Date.now());
      var plan = Core.getPlan(state, key);
      plan.n += 10;
      Core.setPlan(state, key, plan);
      saveState();
      buildQueue();
      renderToday();
    });

    Array.prototype.forEach.call(document.querySelectorAll("#plan-date-seg .seg-btn"), function (b) {
      b.addEventListener("click", function () {
        planDay = b.getAttribute("data-day");
        Array.prototype.forEach.call(document.querySelectorAll("#plan-date-seg .seg-btn"), function (x) {
          x.classList.toggle("is-active", x === b);
        });
        renderPlan();
      });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".step"), function (b) {
      b.addEventListener("click", function () {
        var input = $("plan-count");
        var v = (parseInt(input.value, 10) || 0) + parseInt(b.getAttribute("data-step"), 10);
        input.value = Math.max(0, Math.min(200, v));
      });
    });

    $("add-search").addEventListener("input", function () { renderSearch("add-search", "add-results", "add"); });
    $("skip-search").addEventListener("input", function () { renderSearch("skip-search", "skip-results", "skip"); });

    $("plan-save").addEventListener("click", function () {
      var key = planKey();
      var plan = Core.getPlan(state, key);
      plan.n = parseInt($("plan-count").value, 10) || 0;
      Core.setPlan(state, key, plan);
      saveState();
      toast("计划已保存");
      if (planDay === "today") { buildQueue(); }
      renderPlan();
      renderProgress();
    });

    $("lib-search").addEventListener("input", renderLib);

    $("weak-go").addEventListener("click", function () {
      state.settings.theme = "weak";
      saveState();
      buildQueue();
      switchView("today");
      toast("只背易错词");
    });

    $("weak-export").addEventListener("click", function () {
      var weak = Core.weakList(state, dict);
      if (!weak.length) { toast("易错本是空的"); return; }
      download("易错本-anki-" + Core.dayKey(Date.now()) + ".csv",
        Core.ankiCsv(weak.map(function (w) { return w.item; })), "text/csv;charset=utf-8");
      toast("已导出 " + weak.length + " 条");
    });

    $("export-anki").addEventListener("click", function () {
      var items = Object.keys(dict).map(function (id) { return dict[id]; });
      items.sort(function (a, b) { return a.order - b.order; });
      download("四六级词汇-anki-" + Core.dayKey(Date.now()) + ".csv", Core.ankiCsv(items), "text/csv;charset=utf-8");
      toast("已导出 " + items.length + " 条");
    });

    $("paste-toggle").addEventListener("click", function () {
      var box = $("paste-box");
      box.hidden = !box.hidden;
      if (!box.hidden) { $("paste-area").focus(); }
    });

    $("paste-import").addEventListener("click", function () {
      var rows = parseDelimited($("paste-area").value);
      if (!rows.length) { toast("没读到内容"); return; }
      var r = addCustom(rows);
      $("paste-area").value = "";
      reportImport(r.added, r.skipped);
    });

    $("file-input").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { return; }
      readFile(f, function (rows) {
        if (!rows.length) { toast("没读到内容"); return; }
        var r = addCustom(rows);
        reportImport(r.added, r.skipped);
      });
      e.target.value = "";
    });

    $("manual-add").addEventListener("click", function () {
      var en = $("manual-word").value.trim();
      var zh = $("manual-mean").value.trim();
      if (!en) { toast("先填英文"); return; }
      var r = addCustom([{ en: en, zh: zh || "（待补充）" }]);
      $("manual-word").value = "";
      $("manual-mean").value = "";
      reportImport(r.added, r.skipped);
    });

    $("export-btn").addEventListener("click", function () {
      var payload = { app: "exam-vocab", version: 1, exportedAt: new Date().toISOString(), state: state };
      download("四六级词汇备份-" + Core.dayKey(Date.now()) + ".json", JSON.stringify(payload, null, 2));
      toast("备份已导出");
    });

    $("import-backup").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { return; }
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var obj = JSON.parse(fr.result);
          var incoming = Core.normalize(obj.state || obj);
          if (!confirm("导入会覆盖当前记录，确定吗？")) { return; }
          state = incoming;
          saveState();
          dict = Core.dictWithCustom(DATA, state);
          buildQueue();
          renderToday();
          renderLib();
          renderPlan();
          toast("备份已导入");
        } catch (err) { toast("文件格式不对"); }
      };
      fr.readAsText(f, "utf-8");
      e.target.value = "";
    });

    $("reset-btn").addEventListener("click", function () {
      if (!confirm("清空所有学习记录？词库里的内置词不会丢，导入的自建词会一起清掉。")) { return; }
      state = Core.newState();
      saveState();
      dict = Core.dictWithCustom(DATA, state);
      buildQueue();
      renderToday();
      renderLib();
      toast("已清空");
    });

    $("reminder-go").addEventListener("click", function () {
      $("reminder").hidden = true;
      stopTitleFlash();
      switchView("today");
    });
    $("reminder-snooze").addEventListener("click", function () {
      snoozeUntil = Date.now() + 5 * 60000;
      $("reminder").hidden = true;
      stopTitleFlash();
      toast("5 分钟后再说");
    });
    $("reminder-perm").addEventListener("click", function () {
      if (!window.Notification) { return; }
      Notification.requestPermission().then(function (p) {
        if (p === "granted") { toast("已开启桌面通知"); }
        $("reminder-perm").hidden = true;
      });
    });

    document.addEventListener("keydown", function (e) {
      if (!$("view-today").hidden) {
        if (e.key === "1" && !answered) { choose(false); }
        else if (e.key === "2" && !answered) { choose(true); }
        else if (e.key === " " || e.key === "Enter") {
          if (answered) { e.preventDefault(); next(); }
        }
      }
      if (e.key === "Escape") { $("reminder").hidden = true; }
    });

    setInterval(checkReminder, 30000);
    checkReminder();

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { checkReminder(); }
    });

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else { init(); }
})();
