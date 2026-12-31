const chapters = window.courseChapters || [];

const titleEl = document.getElementById("chapter-title");
const metaEl = document.getElementById("chapter-meta");
const badgeEl = document.getElementById("page-badge");
const readTimeEl = document.getElementById("read-time");
const bodyEl = document.getElementById("lesson-body");
const topicsEl = document.getElementById("lesson-topics");

// 每课对应的神学主题（id 取自听到主题库 index.json；争议主题不放，名字以主题库为准）
const LESSON_TOPICS = {
  1: ["manhood"], 2: ["manhood", "image-of-god"], 3: ["manhood", "repentance-faith"], 4: ["manhood", "sanctification"],
  5: ["parenting", "family"], 6: ["parenting", "love-forgiveness"], 7: ["family", "parenting"], 8: ["family", "manhood"],
  9: ["discipleship", "love-forgiveness"], 10: ["discipleship"], 11: ["suffering", "love-forgiveness"], 12: ["suffering", "sin-depravity"],
  13: ["gospel", "repentance-faith", "love-forgiveness"], 14: ["manhood", "discipleship"], 15: ["image-of-god", "manhood", "marriage"],
  16: ["image-of-god", "sin-depravity", "manhood"], 17: ["manhood", "image-of-god"], 18: ["manhood", "work-calling"],
  19: ["husband", "marriage"], 20: ["husband", "marriage"], 21: ["discipleship", "humility-pride", "husband"],
  22: ["parenting", "family"], 23: ["parenting", "family"], 24: ["manhood", "work-calling", "discipleship"],
};
// 逐课「深入讲道」：首选 1 篇（key 为听到目录讲道 key，带推荐理由，直达主站讲道页）+ 再多听 1 篇（弱化呈现）
const LESSON_SERMONS = {
  1: { pick: { key: "1ynok5s", speaker: "高路牧师", title: "认识真实的男人", why: "全课先听这一篇：从圣经正面讲清真实的男人是什么样，是后面所有功课的地基。" }, more: [{ key: "129g7jh", speaker: "约翰·麦克阿瑟", title: "创造第六天（一）" }] },
  2: { pick: { key: "129g7jh", speaker: "约翰·麦克阿瑟", title: "创造第六天（一）", why: "直讲创 1:26–27 神的形象，男人的四个层面都从这里来。" }, more: [{ key: "1ynok5s", speaker: "高路牧师", title: "认识真实的男人" }] },
  3: { pick: { key: "10my1o4", speaker: "约翰·麦克阿瑟", title: "赦免我们的罪（一）", why: "回顾过去的第一步，是先在神面前认罪得赦免；这篇讲赦免我们的罪的根基。" }, more: [{ key: "1gh1n6d", speaker: "高路牧师", title: "唯独恩典信心的救恩" }] },
  4: { pick: { key: "1pa3s18", speaker: "约翰·麦克阿瑟", title: "像基督：门徒的目标", why: "打开包裹、让人看见真实的你，目标是像基督；这篇讲门徒成长的方向。" }, more: [{ key: "zuz2bj", speaker: "约翰·麦克阿瑟", title: "门徒的标志（一）" }] },
  5: { pick: { key: "9kcxei", speaker: "约翰·麦克阿瑟", title: "慈爱的父亲", why: "回顾对父亲的记忆时，先看天父的慈爱如何校正我们心中的父亲形象。" }, more: [{ key: "1o3ooah", speaker: "高路牧师", title: "能够祝福孩子的父亲" }] },
  6: { pick: { key: "1r3lui0", speaker: "约翰·麦克阿瑟", title: "赦免的功课", why: "父亲的伤害要靠饶恕来解开，这篇按太 18 讲从被赦免到饶恕人。" }, more: [{ key: "1dbzu7w", speaker: "约翰·麦克阿瑟", title: "学习饶恕（三）" }] },
  7: { pick: { key: "1sw08ii", speaker: "约翰·派博", title: "不可离弃母亲的法则", why: "敬重母亲与情感上依附母亲是两回事，这篇帮你分辨母亲法则的正意。" }, more: [{ key: "198evcg", speaker: "约翰·派博", title: "尊崇圣经中母亲的呼召" }] },
  8: { pick: { key: "1e600ox", speaker: "约翰·麦克阿瑟", title: "神给儿女的榜样（一）", why: "直讲弗 6:1–4，看儿女对父母既敬重顺从、又独立成人的界限。" }, more: [{ key: "1xs42th", speaker: "约翰·麦克阿瑟", title: "维持家庭合一的秘诀" }] },
  9: { pick: { key: "8n75sn", speaker: "约翰·麦克阿瑟", title: "朋友相助，同行得力", why: "正对孤独无友：讲朋友如何在软弱时彼此扶持、同行得力。" }, more: [{ key: "1m5dht9", speaker: "约翰·麦克阿瑟", title: "耶稣的奴仆与朋友（一）" }] },
  10: { pick: { key: "1728l43", speaker: "约翰·麦克阿瑟", title: "效法基督：门徒训练的目标", why: "导师的本质是带人效法基督，这篇讲清门徒训练的目标与样子。" }, more: [{ key: "6y882v", speaker: "约翰·麦克阿瑟", title: "使万国作门徒（二）" }] },
  11: { pick: { key: "1fyedy", speaker: "约翰·麦克阿瑟", title: "患难中的安慰", why: "按林后 1 章，讲神在患难中的安慰如何临到受伤的心。" }, more: [{ key: "1exn3tt", speaker: "约翰·麦克阿瑟", title: "神如何使用苦难（下）" }] },
  12: { pick: { key: "f5foh6", speaker: "约翰·麦克阿瑟", title: "神如何使用苦难（一）", why: "心灵疮疤的含义，要从神如何使用苦难来看——祂不让伤痛白费。" }, more: [{ key: "4qqred", speaker: "约翰·麦克阿瑟", title: "苦难预备我们得荣耀" }] },
  13: { pick: { key: "1gh1n6d", speaker: "高路牧师", title: "唯独恩典信心的救恩", why: "疮疤最好的解法是福音：这篇讲清唯独恩典、唯独信心的救恩如何医治人。" }, more: [{ key: "1iv1gce", speaker: "约翰·麦克阿瑟", title: "学习饶恕（一）" }] },
  14: { pick: { key: "kdcduv", speaker: "约翰·派博", title: "不要浪费你的生命", why: "下半场最怕浪费，这篇帮你把人生后半程重新定向。" }, more: [{ key: "kfwvcp", speaker: "约翰·派博", title: "一生只有一次，别浪费了" }] },
  15: { pick: { key: "1b5x8r7", speaker: "高路牧师", title: "创世记 第 4 课", why: "直讲创 2–3 章，看男人修理看守的托付与亚当的失职。" }, more: [{ key: "dyj6n2", speaker: "约翰·麦克阿瑟", title: "创造第六天（二）" }] },
  16: { pick: { key: "19nzlkm", speaker: "约翰·麦克阿瑟", title: "对男人的咒诅（上）", why: "逐节讲创 3 堕落给男人带来的咒诅与挣扎，正对本课。" }, more: [{ key: "p1y8pu", speaker: "约翰·麦克阿瑟", title: "对男人的咒诅（二）" }] },
  17: { pick: { key: "l156ty", speaker: "高路牧师", title: "弟兄的使命", why: "讲合神心意的弟兄在家庭与教会中的呼召，是圣经男人定义的落地版。" }, more: [{ key: "1t77e0l", speaker: "约翰·派博", title: "男人与女人：堕落之后的冲突与混乱" }] },
  18: { pick: { key: "16rd7pl", speaker: "约翰·麦克阿瑟", title: "工作：高尚的基督徒义务（一）", why: "圣经的男人定义包含工作呼召，这篇按帖后 3:6 讲工作的尊严。" }, more: [{ key: "s393vz", speaker: "约翰·麦克阿瑟", title: "工作：高尚的基督徒义务（二）" }] },
  19: { pick: { key: "6f8jgh", speaker: "约翰·麦克阿瑟", title: "神给丈夫的榜样（一）", why: "直讲弗 5:25，基督为教会舍己是丈夫的榜样。" }, more: [{ key: "o8ryk0", speaker: "约翰·麦克阿瑟", title: "神给丈夫的榜样（二）" }] },
  20: { pick: { key: "1q06jxq", speaker: "约翰·派博", title: "弟兄们，要爱你们的妻子，带领她们", why: "按彼前 3 讲丈夫如何爱妻子、带领妻子，与本课互补。" }, more: [{ key: "pvw8a4", speaker: "高路牧师", title: "夫妻之道" }] },
  21: { pick: { key: "1rn1ol9", speaker: "约翰·麦克阿瑟", title: "牧羊人的责任", why: "服侍者-领袖的圣经画像：像牧人一样喂养、看守与舍己。" }, more: [{ key: "1ixv31q", speaker: "约翰·派博", title: "他必须好好管理自己的家" }] },
  22: { pick: { key: "12u5vd7", speaker: "约翰·派博", title: "他必使父亲的心转向儿女", why: "按玛 4:6，父亲与儿子的关系从父亲的心转向儿女开始。" }, more: [{ key: "1r53f1", speaker: "约翰·派博", title: "父亲们，照主的教训和警戒养育儿女" }] },
  23: { pick: { key: "1r53f1", speaker: "约翰·派博", title: "父亲们，照主的教训和警戒养育儿女", why: "站内没有专讲父女的讲道，这篇按弗 6:4 讲父亲养育儿女（包括女儿）的原则，最贴合。" }, more: [{ key: "1vjv3u3", speaker: "约翰·麦克阿瑟", title: "智慧父亲的必修功课" }] },
  24: { pick: { key: "ak9srw", speaker: "约翰·麦克阿瑟", title: "向着标杆直跑", why: "一生的旅程要有终点感，这篇按腓 3 讲向着标杆直跑。" }, more: [{ key: "vit2pz", speaker: "约翰·麦克阿瑟", title: "奔跑那摆在我们前头的路程" }] },
};
const sermonEl = document.getElementById("lesson-sermon");
function renderLessonSermon(chapter) {
  if (!sermonEl) return;
  const data = chapter.type === "lesson" ? LESSON_SERMONS[chapter.n] : null;
  if (!data) { sermonEl.hidden = true; sermonEl.innerHTML = ""; return; }
  const pk = data.pick;
  let html = '<span class="lesson-topics-label">深入讲道 · 先听这一篇</span>'
    + '<a class="deep-pick" href="https://td.askbible.me/#/lesson/' + pk.key + '">'
    + '<span class="deep-pick-badge">首选 · 先听这一篇</span>'
    + '<span class="deep-pick-speaker">' + pk.speaker + '</span>'
    + '<span class="deep-pick-title">《' + pk.title + '》</span>'
    + '<span class="deep-pick-why">' + pk.why + '</span>'
    + '<span class="deep-pick-go">去听这篇讲道 <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg></span></a>';
  if (data.more && data.more.length) {
    html += '<div class="deep-more"><span class="deep-more-label">再多听（有余力再听）</span>'
      + data.more.map((m) => '<a class="deep-more-row" href="https://td.askbible.me/#/lesson/' + m.key + '"><span>' + m.speaker + '《' + m.title + '》</span><span class="deep-more-go">收听 <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg></span></a>').join("") + '</div>';
  }
  sermonEl.innerHTML = html;
  sermonEl.hidden = false;
}
let topicIndex = null;
function renderLessonTopics(chapter) {
  renderLessonSermon(chapter);
  const ids = (chapter.type === "lesson" && LESSON_TOPICS[chapter.n]) || [];
  topicsEl.hidden = true;
  if (!ids.length) return;
  const paint = () => {
    if (!topicIndex) return;
    const by = new Map(topicIndex.map((t) => [t.id, t]));
    const list = ids.map((id) => by.get(id)).filter((t) => t && !t.contested);
    if (!list.length || chapters[currentIndex] !== chapter) return;
    topicsEl.innerHTML = '<span class="lesson-topics-label">相关神学主题（进主题库看综述）</span><div class="lesson-topics-chips">'
      + list.map((t) => `<a class="lesson-topic-chip" href="/#/topic/${t.id}">${t.zh}</a>`).join("") + "</div>";
    topicsEl.hidden = false;
  };
  if (topicIndex) return paint();
  fetch("https://td.askbible.me/library/topics/index.json").then((r) => r.json()).then((j) => { topicIndex = j.topics || []; paint(); }).catch(() => {});
}
const lessonTocEl = document.getElementById("lesson-toc");
const progressTextEl = document.getElementById("progress-text");
const topbarTitleEl = document.getElementById("topbar-title");
const dockCatalogLabelEl = document.getElementById("dock-catalog-label");
const catalogProgressEl = document.getElementById("catalog-progress");
const readProgressBarEl = document.getElementById("read-progress-bar");
const catalogBtn = document.getElementById("catalog-btn");
const catalogModal = document.getElementById("catalog-modal");
const catalogBackdrop = document.getElementById("catalog-backdrop");
const catalogClose = document.getElementById("catalog-close");
const catalogGrid = document.getElementById("catalog-grid");
const catalogList = document.getElementById("catalog-list");
const appearanceBtn = document.getElementById("appearance-btn");
const appearancePopover = document.getElementById("appearance-popover");
const shareBtn = document.getElementById("share-btn");
const topShareBtn = document.getElementById("top-share-btn");
const prevBtn = document.getElementById("prev-btn");
const nextBtn = document.getElementById("next-btn");
const videoSlotEl = document.getElementById("video-slot");
const videoPinBarEl = document.getElementById("video-pin-bar");
const videoPinBtn = document.getElementById("video-pin-btn");
const videoCollapseBtn = document.getElementById("video-collapse-btn");
const noteInputEl = document.getElementById("study-note-input");
const noteStatusEl = document.getElementById("study-note-status");
const noteCopyBtn = document.getElementById("study-note-copy");
const finishProgressTextEl = document.getElementById("finish-progress-text");
const finishBarFillEl = document.getElementById("finish-bar-fill");
const finishToggleBtn = document.getElementById("finish-toggle-btn");
const finishNextBtn = document.getElementById("finish-next-btn");
const cardEl = document.getElementById("card");

// 与「听到」主站 100% 同源的存储键与 4 档字号倍率映射
const THEME_KEY = "tingdao-theme-v1";
const PALETTE_KEY = "tingdao-palette-v1";
const COURSE_PALETTE_KEY = "men-palette-v1";
const COURSE_DEFAULT_PALETTE = "parchment";
const VALID_PALETTES = new Set(["parchment", "rose"]);
const FONT_KEY = "tingdao-font-size-v1";
const STUDY_KEY = "tingdao-study-v1";
const DONE_LESSONS_KEY = "men-done-lessons-v1";
const LAST_LESSON_KEY = "men-last-lesson-v1";
const CHECKED_Q_KEY = "men-q-checked-v1";
const NOTES_KEY = "men-lesson-notes-v1";

const FONT_SCALES = {
  sm: 0.92,
  md: 1.0,
  lg: 1.15,
  xl: 1.28,
};

let currentIndex = 0;
let videoPinned = false;
let videoExpanded = false;
let tocSections = [];
let noteSaveTimer = null;

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function readPrefString(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === "string" ? parsed : fallback;
    } catch {
      return raw;
    }
  } catch {
    return fallback;
  }
}

function lessonChaptersCount() {
  return chapters.filter((c) => c.type !== "intro").length || chapters.length;
}

function basePalette() {
  const gp = readPrefString(PALETTE_KEY, "");
  return gp === "rose" ? "rose" : COURSE_DEFAULT_PALETTE;
}

function currentPalette() {
  const cp = readPrefString(COURSE_PALETTE_KEY, "");
  return VALID_PALETTES.has(cp) ? cp : basePalette();
}

function syncThemeMetaColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  const cream = getComputedStyle(document.documentElement).getPropertyValue("--cream").trim();
  if (meta && cream) meta.setAttribute("content", cream);
}

function applyPalette(pal = currentPalette()) {
  const valid = VALID_PALETTES.has(pal) ? pal : COURSE_DEFAULT_PALETTE;
  if (valid === "parchment") document.documentElement.removeAttribute("data-palette");
  else document.documentElement.setAttribute("data-palette", valid);
  document.querySelectorAll("[data-palette-choice]").forEach((btn) => {
    const on = btn.dataset.paletteChoice === valid;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  syncThemeMetaColor();
}

function currentThemePref() {
  const m = readPrefString(THEME_KEY, "system");
  return m === "dark" || m === "light" ? m : "system";
}

function applyTheme(mode = currentThemePref()) {
  applyPalette();
  const m = mode === "dark" || mode === "light" ? mode : "system";
  const dark = m === "dark" || (m === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  syncThemeMetaColor();
  try {
    const h = window.__TINGDAO_NATIVE__;
    if (h && h.setTheme) h.setTheme(dark, m);
    else if (window.TingdaoAndroid && window.TingdaoAndroid.setThemeMode) window.TingdaoAndroid.setThemeMode(m);
    else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.tingdao) {
      window.webkit.messageHandlers.tingdao.postMessage({ type: 'setTheme', dark, mode: m });
    }
  } catch {}
  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.classList.toggle("on", btn.dataset.themeChoice === m);
  });
}

function currentFontTier() {
  const savedTier = readPrefString(FONT_KEY, "");
  if (savedTier in FONT_SCALES) return savedTier;
  const study = readJson(STUDY_KEY, {});
  return study && study.bigType ? "lg" : "md";
}

function applyFontTier(tier = currentFontTier(), persist = false) {
  const validTier = tier in FONT_SCALES ? tier : "md";
  const scale = FONT_SCALES[validTier];
  document.documentElement.style.setProperty("--reader-scale", scale.toFixed(2));
  document.documentElement.setAttribute("data-font", validTier);
  document.documentElement.classList.toggle("big", validTier === "lg" || validTier === "xl");

  document.querySelectorAll("[data-font-tier]").forEach((btn) => {
    const on = btn.dataset.fontTier === validTier;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });

  if (persist) {
    writeJson(FONT_KEY, validTier);
    const study = readJson(STUDY_KEY, {});
    if (study && typeof study === "object") {
      study.bigType = validTier === "lg" || validTier === "xl";
      writeJson(STUDY_KEY, study);
    }
  }
}

function initPreferences() {
  applyTheme();
  applyFontTier(currentFontTier(), false);

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (currentThemePref() === "system") applyTheme("system");
  });

  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const choice = btn.dataset.themeChoice || "system";
      writeJson(THEME_KEY, choice);
      applyTheme(choice);
    });
  });

  document.querySelectorAll("[data-palette-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const choice = btn.dataset.paletteChoice || COURSE_DEFAULT_PALETTE;
      if (choice === basePalette()) {
        try { window.localStorage.removeItem(COURSE_PALETTE_KEY); } catch {}
      } else {
        writeJson(COURSE_PALETTE_KEY, choice);
      }
      applyPalette(choice);
    });
  });

  document.querySelectorAll("[data-font-tier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyFontTier(btn.dataset.fontTier || "md", true);
    });
  });

  const syncFromMainSite = () => {
    applyPalette();
    applyTheme();
    applyFontTier(currentFontTier(), false);
  };
  window.addEventListener("pageshow", syncFromMainSite);
  window.addEventListener("storage", syncFromMainSite);
}

function lessonIndexFromUrl() {
  const params = new URLSearchParams(location.search);
  const raw = params.get("n") || params.get("p");
  if (raw != null) {
    const n = Number(raw);
    if (Number.isFinite(n)) {
      const byN = chapters.findIndex((chapter) => Number(chapter.n) === n);
      if (byN >= 0) return byN;
      return Math.max(0, Math.min(chapters.length - 1, n - 1));
    }
  }
  const last = Number(window.localStorage.getItem(LAST_LESSON_KEY));
  if (Number.isFinite(last) && last >= 0 && last < chapters.length) return last;
  return 0;
}

function currentShareUrl() {
  const chapter = chapters[currentIndex];
  const url = new URL(location.pathname, location.origin);
  url.search = "";
  if (chapter && chapter.type !== "intro" && Number.isFinite(Number(chapter.n))) {
    url.searchParams.set("n", String(chapter.n));
  }
  return url.href;
}

function syncShareUrl() {
  const next = currentShareUrl();
  const current = `${location.origin}${location.pathname}${location.search}`;
  if (next !== current && next !== location.href) {
    history.replaceState(null, "", next);
  }
}

function shareCurrentPage() {
  closeAppearancePopover();
  syncShareUrl();
  const chapter = chapters[currentIndex];
  if (window.menShareSheet?.open) void window.menShareSheet.open(chapter);
}

function renderSpecialLesson(chapter) {
  const fn = window.MenLessonRenderers && window.MenLessonRenderers[chapter.n];
  return typeof fn === "function" ? fn(chapter) : null;
}

function getChapterMarkup(chapter) {
  return renderSpecialLesson(chapter) || chapter.contentHtml || "";
}

function shortSectionTitle(raw) {
  let s = String(raw || "")
    .replace(/^[IVXLC]+\.\s*/i, "")
    .replace(/^[0-9]+[.)、．]\s*/, "")
    .replace(/^本课程的(?:几个)?/, "")
    .replace(/^课程的简单/, "课程")
    .replace(/^产生/, "")
    .replace(/几个/g, "")
    .replace(/[：:？?！!。]+$/, "")
    .trim();
  if (s.length > 9) s = `${s.slice(0, 8)}…`;
  return s || "小节";
}

function buildLessonToc() {
  if (!lessonTocEl) return;
  tocSections = [];
  const blocks = [...bodyEl.querySelectorAll(".section-block")];
  blocks.forEach((block, i) => {
    if (block.classList.contains("is-intro-quote")) return;
    const labelEl = block.querySelector(".section-label");
    if (!labelEl) return;
    const id = `sec-${i}`;
    block.id = id;
    tocSections.push({ id, el: block, title: shortSectionTitle(labelEl.textContent) });
  });

  if (tocSections.length < 2) {
    lessonTocEl.hidden = true;
    lessonTocEl.innerHTML = "";
    return;
  }

  lessonTocEl.hidden = false;
  lessonTocEl.innerHTML = tocSections
    .map((sec, idx) => `<button type="button" class="toc-chip${idx === 0 ? " on" : ""}" data-toc-id="${sec.id}">${sec.title}</button>`)
    .join("");

  lessonTocEl.querySelectorAll(".toc-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.tocId);
      if (!target) return;
      const top = target.getBoundingClientRect().top + window.scrollY - 60;
      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    });
  });
}

function updateActiveToc() {
  if (!tocSections.length || !lessonTocEl || lessonTocEl.hidden) return;
  let activeId = tocSections[0].id;
  for (const sec of tocSections) {
    if (sec.el.getBoundingClientRect().top <= 96) activeId = sec.id;
  }
  lessonTocEl.querySelectorAll(".toc-chip").forEach((chip) => {
    chip.classList.toggle("on", chip.dataset.tocId === activeId);
  });
}

function enhanceLessonBody(chapter) {
  // 1. 第 1 课官方版权长卡片自动折叠沉底
  const sourceBlock = bodyEl.querySelector(".source-block");
  if (sourceBlock) {
    const fold = document.createElement("details");
    fold.className = "source-fold";
    const summary = document.createElement("summary");
    summary.textContent = "原课程链接与版权说明";
    fold.appendChild(summary);
    const link = sourceBlock.querySelector(".official-link");
    if (link) fold.appendChild(link);
    sourceBlock.remove();
    bodyEl.appendChild(fold);
  }

  // 2. 空正文的大标题节升华为课前导引引语卡
  bodyEl.querySelectorAll(".section-block").forEach((block) => {
    const children = [...block.children];
    if (children.length === 1 && children[0].classList.contains("section-label")) {
      block.classList.add("is-intro-quote");
    }
  });

  // 3. 宽表格注入 data-label，在手机端自动呈现干净杂志风卡片
  bodyEl.querySelectorAll(".lesson-table").forEach((table) => {
    const headers = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    if (!headers.length) return;
    table.querySelectorAll("tbody tr").forEach((tr) => {
      const cells = [...tr.children];
      cells.forEach((cell, idx) => {
        if (cell.tagName === "TD" && headers[idx] && !cell.getAttribute("data-label")) {
          cell.setAttribute("data-label", headers[idx]);
        }
      });
    });
  });

  // 4. 小组讨论题与反思卡互动勾选（覆盖全 24 课 .question-card 与 .reflection-card）
  const checkedMap = readJson(CHECKED_Q_KEY, {});
  const lessonChecked = new Set(checkedMap[String(chapter.n)] || []);
  bodyEl.querySelectorAll(".question-card, .reflection-card").forEach((card, idx) => {
    const numEl = card.classList.contains("reflection-card") ? card.querySelector(":scope > span:first-child") : null;
    const origNum = numEl ? numEl.textContent : "";
    const syncCard = (checked) => {
      card.classList.toggle("is-checked", checked);
      card.setAttribute("aria-checked", checked ? "true" : "false");
      if (numEl) numEl.innerHTML = checked ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 10 17l9-10"/></svg>' : origNum;
    };
    card.setAttribute("role", "checkbox");
    syncCard(lessonChecked.has(idx));
    card.addEventListener("click", () => {
      const next = !card.classList.contains("is-checked");
      syncCard(next);
      if (next) lessonChecked.add(idx);
      else lessonChecked.delete(idx);
      checkedMap[String(chapter.n)] = [...lessonChecked];
      writeJson(CHECKED_Q_KEY, checkedMap);
    });
  });

  // 5. 内部跳课链接
  bodyEl.querySelectorAll("[data-jump]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const target = Number(link.dataset.jump);
      if (!Number.isNaN(target)) goTo(target);
    });
  });

  // 6. 计算阅读时长 & 构建小节快捷胶囊条
  const charCount = (bodyEl.textContent || "").replace(/\s+/g, "").length;
  const mins = Math.max(2, Math.ceil(charCount / 320));
  if (readTimeEl) readTimeEl.textContent = `约 ${mins} 分钟阅读`;
  buildLessonToc();
}

function loadLessonNote(chapter) {
  if (!noteInputEl || !chapter) return;
  const notes = readJson(NOTES_KEY, {});
  noteInputEl.value = notes[String(chapter.n)] || "";
  if (noteStatusEl) {
    noteStatusEl.textContent = noteInputEl.value.trim() ? "已保存在本机 · 导出 PDF 时自动附带" : "仅保存在本机，导出 PDF 时自动附带";
  }
}

function saveCurrentNote() {
  const chapter = chapters[currentIndex];
  if (!noteInputEl || !chapter) return;
  const notes = readJson(NOTES_KEY, {});
  const val = noteInputEl.value;
  if (val.trim()) notes[String(chapter.n)] = val;
  else delete notes[String(chapter.n)];
  writeJson(NOTES_KEY, notes);
  if (noteStatusEl) noteStatusEl.textContent = val.trim() ? "已自动保存" : "已清空";
}

async function copyStudyShareNote() {
  const chapter = chapters[currentIndex];
  if (!chapter) return;
  const url = window.menShareSheet?.prodShareUrl ? window.menShareSheet.prodShareUrl(chapter) : currentShareUrl();
  const label = chapter.type === "intro" ? "课程导言" : `第 ${chapter.n} 课`;
  const note = (noteInputEl?.value || "").trim();
  const lines = [`【真正男人的探索 · ${label}】${chapter.title}`];
  if (note) lines.push("", "我的笔记：", note);
  lines.push("", `课程链接：${url}`);
  const text = lines.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    if (noteStatusEl) noteStatusEl.textContent = "已复制学习心得，可直接发微信群";
  } catch {
    if (noteStatusEl) noteStatusEl.textContent = "复制失败，请手动长按复制";
  }
}

function getDoneSet() {
  return new Set(readJson(DONE_LESSONS_KEY, []));
}

function syncFinishUi() {
  const chapter = chapters[currentIndex];
  const doneSet = getDoneSet();
  const total = lessonChaptersCount();
  const doneLessonsCount = chapters.filter((c) => c.type !== "intro" && doneSet.has(c.n)).length;
  const isDone = chapter ? doneSet.has(chapter.n) : false;

  if (finishProgressTextEl) finishProgressTextEl.textContent = `学习进度 · 已学完 ${doneLessonsCount} / ${total} 课`;
  if (catalogProgressEl) catalogProgressEl.textContent = `已学完 ${doneLessonsCount} / ${total} 课 · 点一下直达`;
  if (finishBarFillEl) finishBarFillEl.style.width = `${Math.round((doneLessonsCount / Math.max(1, total)) * 100)}%`;

  if (finishToggleBtn) {
    finishToggleBtn.classList.toggle("is-done", isDone);
    finishToggleBtn.textContent = isDone ? "已学完" : "标记已学完";
  }

  if (finishNextBtn) {
    const nextChapter = chapters[currentIndex + 1];
    if (!nextChapter) {
      finishNextBtn.textContent = isDone ? "全部 24 课已学完，回顾目录" : "标记最终课学完";
    } else {
      const nextLabel = nextChapter.type === "intro" ? "导言" : `第 ${nextChapter.n} 课`;
      finishNextBtn.textContent = isDone ? `进入下一课（${nextLabel}）` : `完成本课，进入${nextLabel}`;
    }
  }
}

function toggleLessonDone(forceTrue = false) {
  const chapter = chapters[currentIndex];
  if (!chapter) return;
  const doneSet = getDoneSet();
  if (forceTrue) doneSet.add(chapter.n);
  else if (doneSet.has(chapter.n)) doneSet.delete(chapter.n);
  else doneSet.add(chapter.n);
  writeJson(DONE_LESSONS_KEY, [...doneSet]);
  syncFinishUi();
  renderCatalog();
}

function updateVideoPinUi() {
  if (videoPinBarEl) videoPinBarEl.hidden = !videoExpanded;
  if (!videoExpanded) videoPinned = false;
  videoSlotEl?.classList.toggle("is-pinned", videoPinned);
  // 微信内置浏览器：sticky 置顶 + 内联视频会吃掉整页滚动，改为不吸顶
  videoSlotEl?.classList.toggle("is-wechat", /MicroMessenger/i.test(navigator.userAgent));
  if (videoPinBtn) {
    videoPinBtn.classList.toggle("on", videoPinned);
    videoPinBtn.textContent = videoPinned ? "取消置顶小窗" : "置顶边看边读";
  }
}

function updateReadProgress() {
  if (appearancePopover && !appearancePopover.hidden && Math.abs(window.scrollY - popoverScrollY) > 24) {
    closeAppearancePopover();
  }
  if (readProgressBarEl) {
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.max(0, Math.min(100, (window.scrollY / max) * 100));
    readProgressBarEl.style.width = `${pct.toFixed(1)}%`;
  }
  updateActiveToc();
}

function renderCatalog() {
  const doneSet = getDoneSet();
  if (catalogGrid) {
    catalogGrid.innerHTML = "";
    chapters.forEach((chapter, index) => {
      const isIntro = chapter.type === "intro";
      const cell = document.createElement("button");
      cell.type = "button";
      const cls = ["catalog-num-cell"];
      if (isIntro) cls.push("is-intro");
      if (doneSet.has(chapter.n)) cls.push("is-done");
      if (index === currentIndex) cls.push("active");
      cell.className = cls.join(" ");
      cell.textContent = isIntro ? "导言" : String(chapter.n);
      cell.title = isIntro ? `导言：${chapter.title}` : `第 ${chapter.n} 课：${chapter.title}`;
      cell.addEventListener("click", () => {
        goTo(index);
        closeModal(catalogModal);
      });
      catalogGrid.appendChild(cell);
    });
  }

  catalogList.innerHTML = "";
  chapters.forEach((chapter, index) => {
    const isIntro = chapter.type === "intro";
    const button = document.createElement("button");
    button.type = "button";
    button.className = `catalog-item ${index === currentIndex ? "active" : ""}`;
    const doneTag = doneSet.has(chapter.n) ? `<span class="catalog-done-tag" aria-label="已学完"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 10 17l9-10"/></svg></span>` : "";
    const badgeNum = isIntro ? "导言" : String(chapter.n);
    button.innerHTML = `
      <span class="catalog-num-badge${isIntro ? " is-intro" : ""}">${badgeNum}</span>
      <span class="catalog-item-main">
        <strong>${chapter.title}</strong>
      </span>
      ${doneTag}
    `;
    button.addEventListener("click", () => {
      goTo(index);
      closeModal(catalogModal);
    });
    catalogList.appendChild(button);
  });
}

let popoverScrollY = 0;

function closeAppearancePopover() {
  if (!appearancePopover || appearancePopover.hidden) return;
  appearancePopover.hidden = true;
  appearanceBtn?.classList.remove("is-open");
  appearanceBtn?.setAttribute("aria-expanded", "false");
}

function toggleAppearancePopover() {
  if (!appearancePopover) return;
  if (!appearancePopover.hidden) {
    closeAppearancePopover();
    return;
  }
  applyFontTier(currentFontTier(), false);
  applyPalette();
  applyTheme();
  appearancePopover.hidden = false;
  popoverScrollY = window.scrollY;
  appearanceBtn?.classList.add("is-open");
  appearanceBtn?.setAttribute("aria-expanded", "true");
}

function openModal(modal) {
  closeAppearancePopover();
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
}

function closeModal(modal) {
  if (!modal) return;
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
}

function render({ animate = false } = {}) {
  const chapter = chapters[currentIndex];
  const isLesson = chapter.type !== "intro";
  document.body.classList.toggle("is-lesson-page", isLesson);
  window.localStorage.setItem(LAST_LESSON_KEY, String(currentIndex));

  titleEl.textContent = chapter.title;
  metaEl.textContent = chapter.meta || "";
  metaEl.classList.toggle("hidden", !chapter.meta);
  const shortLabel = isLesson ? `第 ${chapter.n} 课` : "课程导言";
  badgeEl.textContent = isLesson ? `真正男人的探索 · 第 ${chapter.n} 课` : "Men's Fraternity · 导言";
  if (topbarTitleEl) topbarTitleEl.textContent = `${shortLabel} · ${currentIndex + 1}/${chapters.length}`;
  if (dockCatalogLabelEl) dockCatalogLabelEl.textContent = `目录 ${currentIndex + 1}/${chapters.length}`;
  if (progressTextEl) progressTextEl.textContent = `${currentIndex + 1} / ${chapters.length}`;

  videoExpanded = false;
  videoPinned = false;
  window.menVideoPlayer?.renderLessonVideo(chapter.type === "lesson" ? chapter.n : null);
  updateVideoPinUi();

  bodyEl.innerHTML = getChapterMarkup(chapter);
  enhanceLessonBody(chapter);
  renderLessonTopics(chapter);
  loadLessonNote(chapter);
  syncFinishUi();

  prevBtn.disabled = currentIndex === 0;
  nextBtn.disabled = currentIndex === chapters.length - 1;
  renderCatalog();
  updateReadProgress();

  if (animate) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    cardEl.classList.add("is-swap");
    window.setTimeout(() => cardEl.classList.remove("is-swap"), 180);
  }
}

function goTo(index, options = {}) {
  closeAppearancePopover();
  const nextIndex = Math.max(0, Math.min(chapters.length - 1, index));
  if (nextIndex === currentIndex && !options.force) return;
  currentIndex = nextIndex;
  render({ animate: options.animate !== false });
  syncShareUrl();
}

window.addEventListener("men:video-state", (e) => {
  videoExpanded = Boolean(e?.detail?.expanded);
  updateVideoPinUi();
});

prevBtn?.addEventListener("click", () => goTo(currentIndex - 1));
nextBtn?.addEventListener("click", () => goTo(currentIndex + 1));
catalogBtn?.addEventListener("click", () => {
  syncFinishUi();
  renderCatalog();
  openModal(catalogModal);
  requestAnimationFrame(() => {
    catalogList?.querySelector(".catalog-item.active")?.scrollIntoView({ block: "nearest" });
  });
});
appearanceBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleAppearancePopover();
});
shareBtn?.addEventListener("click", shareCurrentPage);
topShareBtn?.addEventListener("click", shareCurrentPage);
videoPinBtn?.addEventListener("click", () => {
  videoPinned = !videoPinned;
  updateVideoPinUi();
});
videoCollapseBtn?.addEventListener("click", () => {
  videoPinned = false;
  window.menVideoPlayer?.collapse();
});
noteInputEl?.addEventListener("input", () => {
  window.clearTimeout(noteSaveTimer);
  noteSaveTimer = window.setTimeout(saveCurrentNote, 260);
});
noteCopyBtn?.addEventListener("click", () => void copyStudyShareNote());
finishToggleBtn?.addEventListener("click", () => toggleLessonDone(false));
finishNextBtn?.addEventListener("click", () => {
  toggleLessonDone(true);
  if (currentIndex < chapters.length - 1) goTo(currentIndex + 1);
  else {
    renderCatalog();
    openModal(catalogModal);
  }
});
catalogBackdrop?.addEventListener("click", () => closeModal(catalogModal));
catalogClose?.addEventListener("click", () => closeModal(catalogModal));

document.addEventListener("pointerdown", (event) => {
  if (!appearancePopover || appearancePopover.hidden) return;
  const target = event.target;
  if (appearancePopover.contains(target) || appearanceBtn?.contains(target)) return;
  closeAppearancePopover();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeModal(catalogModal);
    closeAppearancePopover();
    window.menShareSheet?.close();
  }
});

window.addEventListener("scroll", updateReadProgress, { passive: true });

initPreferences();
currentIndex = lessonIndexFromUrl();
render({ animate: false });
syncShareUrl();
