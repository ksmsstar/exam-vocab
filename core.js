/* 核心逻辑：复习调度、队列、打卡、导入解析。纯函数，便于测试。 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) { module.exports = factory(); }
  else { root.VocabCore = factory(); }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var HOUR = 3600000;
  var DAY = 24 * HOUR;
  var MIN = 60000;
  var INTERVALS = [0, 12 * HOUR, 1 * DAY, 2 * DAY, 4 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 60 * DAY];
  var MAX_STAGE = INTERVALS.length - 1;

  function pad(n) { return n < 10 ? "0" + n : "" + n; }

  function dayKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function dayStart(ts) {
    var d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function addDaysKey(key, n) {
    var p = key.split("-");
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    d.setDate(d.getDate() + n);
    return dayKey(d.getTime());
  }

  function slug(s) {
    return String(s).toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "x";
  }

  function makeDict(data) {
    var map = {};
    data.words.forEach(function (w, i) {
      map["w-" + slug(w[1])] = { id: "w-" + slug(w[1]), en: w[1], zh: w[2], cat: w[0], col: w[3] || "", order: i };
    });
    return map;
  }

  function newState() {
    return {
      v: 1,
      words: {},
      plan: {},
      days: {},
      checkin: [],
      custom: [],
      settings: { mode: "en2zh", newPerDay: 20, theme: "all" }
    };
  }

  function normalize(raw) {
    var s = newState();
    if (!raw || typeof raw !== "object") { return s; }
    ["words", "plan", "days"].forEach(function (k) { if (raw[k] && typeof raw[k] === "object") { s[k] = raw[k]; } });
    if (Array.isArray(raw.checkin)) { s.checkin = raw.checkin.slice(); }
    if (Array.isArray(raw.custom)) { s.custom = raw.custom.slice(); }
    if (raw.settings) {
      if (raw.settings.mode === "zh2en" || raw.settings.mode === "en2zh") { s.settings.mode = raw.settings.mode; }
      if (typeof raw.settings.newPerDay === "number") { s.settings.newPerDay = raw.settings.newPerDay; }
      if (typeof raw.settings.theme === "string") { s.settings.theme = raw.settings.theme; }
    }
    return s;
  }

  function dictWithCustom(data, state) {
    var map = makeDict(data);
    (state.custom || []).forEach(function (c, i) {
      map["c-" + slug(c.en) + "-" + i] = { id: "c-" + slug(c.en) + "-" + i, en: c.en, zh: c.zh, cat: "custom", col: "", order: 10000 + i };
    });
    return map;
  }

  function getPlan(state, key) {
    var p = state.plan[key];
    if (!p || typeof p !== "object") { p = { n: state.settings.newPerDay, add: [], skip: [] }; }
    return { n: typeof p.n === "number" ? p.n : state.settings.newPerDay, add: p.add || [], skip: p.skip || [] };
  }

  function setPlan(state, key, plan) {
    state.plan[key] = { n: Math.max(0, Math.min(200, plan.n | 0)), add: plan.add || [], skip: plan.skip || [] };
  }

  function inTheme(item, theme) {
    return !theme || theme === "all" || item.cat === theme;
  }

  function recOf(state, id) { return state.words[id] || null; }

  function todayDay(state, ts) {
    var k = dayKey(ts);
    if (!state.days[k]) { state.days[k] = { answered: 0, correct: 0, new: 0 }; }
    return state.days[k];
  }

  /* 易错本：错过至少一次、且还没背熟（阶段 < 5）的词，按错误次数排 */
  function weakList(state, dict) {
    var out = [];
    Object.keys(state.words).forEach(function (id) {
      var r = state.words[id];
      var it = dict[id];
      if (!it || !r.bad || r.s >= 5) { return; }
      out.push({ id: id, bad: r.bad, ok: r.ok || 0, s: r.s, item: it });
    });
    out.sort(function (a, b) { return b.bad - a.bad || a.id.localeCompare(b.id); });
    return out;
  }

  function csvCell(v) {
    var s = String(v == null ? "" : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /* Anki 可导入的 CSV：英文, 中文, 搭配 */
  function ankiCsv(items) {
    return items.map(function (it) {
      return [csvCell(it.en), csvCell(it.zh), csvCell(it.col || "")].join(",");
    }).join("\r\n");
  }

  /* 构建今日队列：到期复习 + 今日新词（计划数 - 今日已引入） */
  function buildQueue(state, dict, opts) {
    var now = opts.now || Date.now();
    var theme = opts.theme || "all";
    var key = dayKey(now);
    var plan = getPlan(state, key);
    var skip = {};
    plan.skip.forEach(function (id) { skip[id] = 1; });

    // 易错本模式：只出易错词，不看到期时间，随机顺序
    if (theme === "weak") {
      var weak = weakList(state, dict).map(function (x) { return x.id; })
        .filter(function (x) { return !skip[x]; });
      shuffle(weak, opts.rng);
      return weak.slice(0, opts.limit || 40);
    }

    var due = [];
    var fresh = [];

    Object.keys(dict).forEach(function (id) {
      var item = dict[id];
      if (!inTheme(item, theme)) { return; }
      if (skip[id]) { return; }
      var rec = state.words[id];
      if (!rec) {
        if (inTheme(item, theme)) { fresh.push(item); }
        return;
      }
      if (rec.due <= now && rec.s > 0) { due.push({ id: id, due: rec.due }); }
    });

    due.sort(function (a, b) { return a.due - b.due; });
    fresh.sort(function (a, b) { return a.order - b.order; });

    var added = plan.add.filter(function (id) { return dict[id] && !state.words[id] && !skip[id]; });
    var addedSet = {};
    added.forEach(function (id) { addedSet[id] = 1; });
    var addItems = added.map(function (id) { return dict[id]; });
    var normal = fresh.filter(function (it) { return !addedSet[it.id]; });

    var day = state.days[key] || { answered: 0, correct: 0, new: 0 };
    var remainingNew = Math.max(0, plan.n - (day.new || 0));
    var newPicks = addItems.concat(normal).slice(0, remainingNew);

    var queue = due.map(function (d) { return d.id; });
    newPicks.forEach(function (it) { queue.push(it.id); });
    // 乱序：复习卡和新词混在一起随机出现
    shuffle(queue, opts.rng);
    return queue;
  }

  /* Fisher-Yates 洗牌；传 rng 便于测试 */
  function shuffle(arr, rng) {
    var rand = rng || Math.random;
    for (var i = arr.length - 1; i > 0; i -= 1) {
      var j = Math.floor(rand() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function insertLater(queue, id, gap) {
    var pos = Math.min(queue.length, Math.max(0, gap));
    queue.splice(pos, 0, id);
    return queue;
  }

  function recordAnswer(state, id, correct, now) {
    var rec = state.words[id];
    if (!rec) {
      rec = { s: 0, due: 0, first: now, seen: 0, ok: 0, bad: 0, last: 0 };
      state.words[id] = rec;
      var k0 = dayKey(now);
      if (!state.days[k0]) { state.days[k0] = { answered: 0, correct: 0, new: 0 }; }
      state.days[k0].new = (state.days[k0].new || 0) + 1;
    }
    rec.seen += 1;
    rec.last = now;
    if (correct) {
      rec.ok += 1;
      rec.s = Math.min(rec.s + 1, MAX_STAGE);
      rec.due = now + INTERVALS[rec.s];
    } else {
      rec.bad += 1;
      rec.s = 0;
      rec.due = now + 10 * MIN;
    }
    var k = dayKey(now);
    if (!state.days[k]) { state.days[k] = { answered: 0, correct: 0, new: 0 }; }
    state.days[k].answered = (state.days[k].answered || 0) + 1;
    if (correct) { state.days[k].correct = (state.days[k].correct || 0) + 1; }
    return rec;
  }

  function isChecked(state, key) { return state.checkin.indexOf(key) !== -1; }

  function checkin(state, now) {
    var k = dayKey(now);
    if (!isChecked(state, k)) {
      state.checkin.push(k);
      state.checkin.sort();
    }
    return state.checkin;
  }

  function streak(state, now) {
    var k = dayKey(now);
    var i = isChecked(state, k) ? 0 : 1;
    var count = 0;
    while (true) {
      var key = addDaysKey(k, -i);
      if (isChecked(state, key)) { count += 1; i += 1; } else { break; }
      if (i > 400) { break; }
    }
    return count;
  }

  function last7(state, now) {
    var out = [];
    for (var i = 6; i >= 0; i -= 1) {
      var key = addDaysKey(dayKey(now), -i);
      out.push({ key: key, checked: isChecked(state, key), label: key.slice(8) });
    }
    return out;
  }

  function stats(state, now) {
    var k = dayKey(now);
    var d = state.days[k] || { answered: 0, correct: 0, new: 0 };
    var total = Object.keys(state.words).length;
    var learned = 0;
    Object.keys(state.words).forEach(function (id) {
      if (state.words[id].s >= 5) { learned += 1; }
    });
    return { date: k, answered: d.answered || 0, correct: d.correct || 0, newToday: d.new || 0, total: total, learned: learned };
  }

  /* 导入文本解析：制表符 / 逗号 / 中文前空格 */
  function parseRows(text) {
    var out = [];
    var lines = String(text || "").split(/\r?\n/);
    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) { return; }
      if (/^(english|word|单词|英文)\b/i.test(line) && line.length < 24) { return; }
      var en = "", zh = "";
      if (line.indexOf("\t") !== -1) {
        var t = line.split("\t");
        en = t[0]; zh = t.slice(1).join(" ");
      } else if (line.indexOf(",") !== -1 && /[a-zA-Z]/.test(line.split(",")[0])) {
        var c = line.split(",");
        en = c[0]; zh = c.slice(1).join(" ");
      } else {
        var m = line.match(/^([A-Za-z][A-Za-z '\-./&()]*?)\s+([^A-Za-z].*)$/);
        if (m) { en = m[1]; zh = m[2]; }
        else { en = line; }
      }
      en = en.trim(); zh = (zh || "").trim();
      if (!en) { return; }
      if (!/[A-Za-z]/.test(en)) { return; }
      out.push({ en: en, zh: zh || "（待补充）" });
    });
    return out;
  }

  function uid(state, en) {
    var base = "c-" + slug(en);
    var id = base, n = 1;
    var exists = function (x) {
      return state.custom.some(function (c, i) { return "c-" + slug(c.en) + "-" + i === x; });
    };
    while (exists(id)) { n += 1; id = base + "-" + n; }
    return id;
  }

  return {
    HOUR: HOUR, DAY: DAY, MIN: MIN, INTERVALS: INTERVALS, MAX_STAGE: MAX_STAGE,
    dayKey: dayKey, dayStart: dayStart, addDaysKey: addDaysKey, slug: slug,
    makeDict: makeDict, dictWithCustom: dictWithCustom, newState: newState, normalize: normalize,
    getPlan: getPlan, setPlan: setPlan, buildQueue: buildQueue, insertLater: insertLater, shuffle: shuffle,
    recordAnswer: recordAnswer, isChecked: isChecked, checkin: checkin, streak: streak,
    last7: last7, stats: stats, parseRows: parseRows, uid: uid, inTheme: inTheme,
    weakList: weakList, ankiCsv: ankiCsv, csvCell: csvCell
  };
});
