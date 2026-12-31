const chapters = window.courseChapters || [];
const THEME_KEY = "tingdao-theme-v1";

function syncTheme() {
  let m = "system";
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    m = raw ? JSON.parse(raw) : "system";
  } catch {
    m = window.localStorage.getItem(THEME_KEY) || "system";
  }
  const dark = m === "dark" || (m !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  const meta = document.querySelector('meta[name="theme-color"]');
  const cream = getComputedStyle(document.documentElement).getPropertyValue("--cream").trim();
  if (meta && cream) meta.setAttribute("content", cream);
}
syncTheme();
window.addEventListener("pageshow", syncTheme);
window.addEventListener("storage", syncTheme);
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncTheme);

const titleEl = document.getElementById("chapter-title");
const metaEl = document.getElementById("chapter-meta");
const badgeEl = document.getElementById("page-badge");
const bodyEl = document.getElementById("lesson-body");
const progressTextEl = document.getElementById("progress-text");
const progressFillEl = document.getElementById("progress-fill");
const catalogBtn = document.getElementById("catalog-btn");
const catalogModal = document.getElementById("catalog-modal");
const catalogBackdrop = document.getElementById("catalog-backdrop");
const catalogClose = document.getElementById("catalog-close");
const catalogList = document.getElementById("catalog-list");
const shareBtn = document.getElementById("share-btn");
const prevBtn = document.getElementById("prev-btn");
const nextBtn = document.getElementById("next-btn");
const fontDecBtn = document.getElementById("font-dec-btn");
const fontIncBtn = document.getElementById("font-inc-btn");
const cardEl = document.getElementById("card");
const siteTitleEl = document.getElementById("site-title");

const READER_SCALE_MIN = 0.82;
const READER_SCALE_MAX = 1.5;
const READER_SCALE_STEP = 0.04;
const READER_SCALE_STORAGE_KEY = "readerScaleV2";
const READER_SCALE_DEFAULT = 1.08;

let currentIndex = 0;
let readerScale = Number(window.localStorage.getItem(READER_SCALE_STORAGE_KEY) || READER_SCALE_DEFAULT);
let shareFeedbackTimer = null;

function lessonIndexFromUrl() {
  const params = new URLSearchParams(location.search);
  const n = Number(params.get("n") || params.get("p"));
  if (!Number.isFinite(n)) return 0;
  const byN = chapters.findIndex((chapter) => Number(chapter.n) === n);
  if (byN >= 0) return byN;
  return Math.max(0, Math.min(chapters.length - 1, n - 1));
}

function currentShareUrl() {
  const chapter = chapters[currentIndex];
  const url = new URL(location.pathname, location.origin);
  url.search = "";
  if (Number.isFinite(Number(chapter?.n))) {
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

function showShareFeedback(message) {
  if (!shareBtn) return;
  shareBtn.setAttribute("aria-label", message);
  shareBtn.title = message;
  window.clearTimeout(shareFeedbackTimer);
  shareFeedbackTimer = window.setTimeout(() => {
    shareBtn.setAttribute("aria-label", "复制本页网址");
    shareBtn.title = "复制本页网址";
  }, 1800);
}

async function shareCurrentPage() {
  syncShareUrl();
  const url = currentShareUrl();
  try {
    if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(url);
    showShareFeedback("已复制");
  } catch {
    showShareFeedback("复制失败");
  }
}

function fitSiteTitle() {
  if (!siteTitleEl) return;
  const parent = siteTitleEl.parentElement;
  if (!parent) return;

  const parentStyles = window.getComputedStyle(parent);
  const available =
    parent.clientWidth -
    parseFloat(parentStyles.paddingLeft) -
    parseFloat(parentStyles.paddingRight);
  if (!available) return;

  let size = Math.min(76, Math.max(22, available / 8.1));
  siteTitleEl.style.fontSize = `${size}px`;

  while (siteTitleEl.scrollWidth > available && size > 18) {
    size -= 1;
    siteTitleEl.style.fontSize = `${size}px`;
  }
}

function applyReaderScale() {
  readerScale = Math.min(READER_SCALE_MAX, Math.max(READER_SCALE_MIN, readerScale));
  document.documentElement.style.setProperty("--reader-scale", readerScale.toFixed(2));
  window.localStorage.setItem(READER_SCALE_STORAGE_KEY, readerScale.toFixed(2));
  if (fontDecBtn) fontDecBtn.disabled = readerScale <= READER_SCALE_MIN;
  if (fontIncBtn) fontIncBtn.disabled = readerScale >= READER_SCALE_MAX;
}

function normalize(value) {
  return String(value).toLowerCase().replace(/\s+/g, "");
}

function chapterText(chapter) {
  const sectionsText = (chapter.sections || [])
    .flatMap((section) => [section.title, ...(section.items || [])])
    .join(" ");
  const summaryText = (chapter.summary || []).join(" ");
  const questionsText = (chapter.questions || []).join(" ");
  return normalize([chapter.title, chapter.meta, sectionsText, summaryText, questionsText].join(" "));
}

function renderQuestions(chapter) {
  if (!chapter.questions || !chapter.questions.length) return "";
  return `
    <section class="section-block">
      <div class="section-label">问题思考</div>
      <div class="question-grid">
        ${chapter.questions.map((q) => `<div class="question-card">${q}</div>`).join("")}
      </div>
    </section>
  `;
}

function nestedIdentityPoints(items) {
  return `<ul class="identity-points identity-points-nested">${items
    .map((item) => {
      if (typeof item === "string") return `<li>${item}</li>`;
      return `<li class="${item.className || ""}">${item.text}</li>`;
    })
    .join("")}</ul>`;
}

function card(title, body, opts = {}) {
  const kicker = opts.kicker ? `<div class="concept-step">${opts.kicker}</div>` : "";
  const notes = (opts.notes || [])
    .map((note) => `<p class="concept-note">${note}</p>`)
    .join("");
  const bullets = (opts.bullets || [])
    .map((item) => `<li>${item}</li>`)
    .join("");
  const bulletHtml = bullets ? `<ul class="identity-points">${bullets}</ul>` : "";
  const className = opts.className || "concept-card";
  const tail = opts.tail ? `<p class="pair-tail">${opts.tail}</p>` : "";
  return `
    <article class="${className}">
      ${kicker}
      <div class="concept-title">${title}</div>
      <p>${body}</p>
      ${notes}
      ${bulletHtml}
      ${tail}
    </article>
  `;
}

function pairCard(head, body, tail) {
  const labelMatch = head.match(/^([A-Z]\.)\s*(.+)$/);
  const headHtml = labelMatch
    ? `<div class="pair-head pair-title-row"><span class="pair-label">${labelMatch[1]}</span><span>${labelMatch[2]}</span></div>`
    : `<div class="pair-head">${head}</div>`;
  return `
    <article class="pair-card">
      ${headHtml}
      <div class="pair-body">${body}</div>
      <div class="pair-tail">${tail}</div>
    </article>
  `;
}

function layeredConceptCard(step, title, primaryLine, featureLabel, featureItems, scriptureLabel, scriptureItems) {
  return `
    <article class="concept-card concept-card-hierarchy">
      <div class="concept-step">${step}</div>
      <div class="concept-title">${title}</div>
      <div class="lesson-hierarchy">
        <div class="lesson-hierarchy-item lesson-hierarchy-major">
          <span class="lesson-hierarchy-number">1.</span>
          <span class="lesson-hierarchy-text">${primaryLine}</span>
        </div>
        <div class="lesson-hierarchy-item lesson-hierarchy-major">
          <span class="lesson-hierarchy-number">2.</span>
          <span class="lesson-hierarchy-text">${featureLabel}</span>
        </div>
        ${nestedIdentityPoints(featureItems)}
        <div class="lesson-hierarchy-item lesson-hierarchy-major">
          <span class="lesson-hierarchy-number">3.</span>
          <span class="lesson-hierarchy-text">${scriptureLabel}</span>
        </div>
        ${nestedIdentityPoints(scriptureItems)}
      </div>
    </article>
  `;
}

function sectionBlock(label, innerHtml) {
  return `
    <section class="section-block">
      <div class="section-label">${label}</div>
      ${innerHtml}
    </section>
  `;
}

function diagramFigure(src, alt) {
  return `
    <figure class="diagram-image-frame">
      <img class="diagram-image" src="${src}" alt="${alt}">
    </figure>
  `;
}

function lessonTable({ title, headers, rows, rowLabels = [] }) {
  const hasRowLabels = rowLabels.length > 0;
  return `
    <div class="table-wrap">
      ${title ? `<div class="table-hint">${title}</div>` : ""}
      <table class="lesson-table">
        <thead>
          <tr>
            ${hasRowLabels ? "<th scope=\"col\"></th>" : ""}
            ${headers.map((header) => `<th scope=\"col\">${header}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (row, index) => `
                <tr>
                  ${hasRowLabels ? `<th scope="row">${rowLabels[index] || ""}</th>` : ""}
                  ${row.map((cell) => `<td>${cell}</td>`).join("")}
                </tr>
              `,
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function courseOverviewTable() {
  return `
    <div class="table-wrap">
      <table class="lesson-table">
        <thead>
          <tr>
            <th scope="col"></th>
            <th scope="col">MF1</th>
            <th scope="col">MF2</th>
            <th scope="col">MF3</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">课程名称</th>
            <td>真正的男人的探索</td>
            <td>男人在工作和家庭中</td>
            <td>巨大的挑战</td>
          </tr>
          <tr>
            <th scope="row">侧重点</th>
            <td>男人的核心定义</td>
            <td>男人的首要责任</td>
            <td>男人被赋予的使命</td>
          </tr>
          <tr>
            <th scope="row">主要因素</th>
            <td>• 男人的伤害<br>• 男人的定义<br>• 男人问题的概览</td>
            <td>• 男人怎样享受他的工作<br>• 男人怎样成功处理与妻子间的关系</td>
            <td>• 重新发现生活的挑战<br>• 理解他的设计<br>• 发展满意的人生目标</td>
          </tr>
          <tr>
            <th scope="row">主要挑战</th>
            <td>你生命中的男孩气必须死掉</td>
            <td>你生命中的男人形象必须向前走</td>
            <td>你生命中的挑战必须存在</td>
          </tr>
          <tr>
            <th scope="row">目标</th>
            <td>拥有你的男人形象</td>
            <td>建立你的男人形象</td>
            <td>强化你的男人形象</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

function fatherMemoryStatsTable() {
  return `
    <div class="table-wrap">
      <div class="table-hint">1960 到 1990 年，孩子与亲身父亲同住和分开住的百分比</div>
      <table class="lesson-table">
        <thead>
          <tr>
            <th scope="col"></th>
            <th scope="col">1960</th>
            <th scope="col">1970</th>
            <th scope="col">1980</th>
            <th scope="col">1990</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">与亲身父亲住在一起的孩子的百分比</th>
            <td>82.5%</td>
            <td>77.6%</td>
            <td>67.8%</td>
            <td>61.7%</td>
          </tr>
          <tr>
            <th scope="row">与亲身父亲分开住的孩子的百分比</th>
            <td>17.5%</td>
            <td>22.4%</td>
            <td>32.2%</td>
            <td>38.3%</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

function fatherWoundTwoAspectsTable() {
  return `
    <div class="table-wrap">
      <div class="table-hint">如果你已作了父亲，请让你儿子具有以下两个方面</div>
      <table class="lesson-table">
        <thead>
          <tr>
            <th scope="col">让他听到</th>
            <th scope="col">让他具有</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">我爱你</th>
            <td>真正男人的追求</td>
          </tr>
          <tr>
            <th scope="row">我因你而自豪</th>
            <td>行为准则</td>
          </tr>
          <tr>
            <th scope="row">你做得真好</th>
            <td>坚定的信念（超越自我的价值观）</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

function marriageModelsSection() {
  return `
    <div class="concept-grid mode-grid">
      <article class="mode-card mode-card-one">
        <div class="mode-tag">A.</div>
        <h4>上-下传统模式</h4>
        <ul class="mode-points">
          <li>丈夫：君王</li>
          <li>领导：上帝</li>
          <li>目标：个人利益</li>
          <li>影响：一方胜利</li>
          <li>另一方失败</li>
        </ul>
        <p>上 / 下</p>
      </article>
      <article class="mode-card mode-card-two">
        <div class="mode-tag">B.</div>
        <h4>50/50 相同模式</h4>
        <ul class="mode-points">
          <li>丈夫：伙伴</li>
          <li>领导：群龙无首</li>
          <li>目标：平等</li>
          <li>影响：难以平衡</li>
          <li>难以谦卑</li>
        </ul>
        <p>并列但拉扯</p>
      </article>
      <article class="mode-card mode-card-three">
        <div class="mode-tag">C.</div>
        <h4>并排圣经模式</h4>
        <ul class="mode-points">
          <li>丈夫：头</li>
          <li>领导：责任和牺牲</li>
          <li>目标：合一</li>
          <li>影响：健康、幸福、和谐</li>
        </ul>
        ${diagramFigure("assets/marriage-models-diagram.svg", "并排圣经模式示意图")}
      </article>
    </div>
  `;
}

function motherSeparationSection() {
  return `
    <div class="concept-grid concept-grid-4">
      ${card("母子一体", "起点：母子连在一起。", { kicker: "1." })}
      ${card("健康的身体上分离", "分娩让身体先分开。", { kicker: "2." })}
      ${card("健康的情感上分离", "建立边界，情感也慢慢分开。", { kicker: "3." })}
      ${card("与妻子联合", "离开父母，进入新的联合。", { kicker: "4." })}
    </div>
  `;
}

function lifeCycleSection() {
  return `
    <div class="concept-grid concept-grid-2">
      ${card("春天", "0–22 青少年：开始、成长、学习。", { kicker: "A." })}
      ${card("夏天", "17–45 成人早期：行动、承担、建造。", { kicker: "B." })}
      ${card("秋天", "40–65 成人中期：收成、整理、成熟。", { kicker: "C." })}
      ${card("冬天", "60+ 成人晚期：沉淀、传递、回顾。", { kicker: "D." })}
    </div>
  `;
}

function lifeStagesSection() {
  return `
    <div class="concept-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr));">
      ${card("Adam", "创造阶段 0–20：接受恩赐和天赋。", { kicker: "1." })}
      ${card("Zakar", "青春期 13–25：面对性能量，学习精通。", { kicker: "2." })}
      ${card("Gibbor", "战士阶段 20–40：进入战斗中的生命。", { kicker: "3." })}
      ${card("Enosh", "受伤阶段 40–50：经历强大的再评价。", { kicker: "4." })}
      ${card("Ish", "成熟阶段 50–60：成为行为模范。", { kicker: "5." })}
      ${card("Zaken", "智者阶段 60+：留下传奇。", { kicker: "6." })}
    </div>
  `;
}

function renderSpecialLesson(chapter) {
  if (chapter.n === 0) return specialLesson0(chapter) ?? null;
  if (chapter.n === 1) return specialLesson1(chapter) ?? null;
  if (chapter.n === 2) return specialLesson2(chapter) ?? null;
  if (chapter.n === 3) return specialLesson3(chapter) ?? null;
  if (chapter.n === 4) return specialLesson4(chapter) ?? null;
  if (chapter.n === 7) return specialLesson7(chapter) ?? null;
  if (chapter.n === 8) return specialLesson8(chapter) ?? null;
  if (chapter.n === 9) return specialLesson9(chapter) ?? null;
  if (chapter.n === 10) return specialLesson10(chapter) ?? null;
  if (chapter.n === 11) return specialLesson11(chapter) ?? null;
  if (chapter.n === 12) return specialLesson12(chapter) ?? null;
  if (chapter.n === 13) return specialLesson13(chapter) ?? null;
  if (chapter.n === 14) return specialLesson14(chapter) ?? null;
  if (chapter.n === 15) return specialLesson15(chapter) ?? null;
  if (chapter.n === 16) return specialLesson16(chapter) ?? null;
  if (chapter.n === 18) return specialLesson18(chapter) ?? null;
  if (chapter.n === 19) return specialLesson19(chapter) ?? null;
  if (chapter.n === 20) return specialLesson20(chapter) ?? null;
  if (chapter.n === 21) return specialLesson21(chapter) ?? null;
  if (chapter.n === 22) return specialLesson22(chapter) ?? null;
  if (chapter.n === 23) return specialLesson23(chapter) ?? null;
  if (chapter.n === 24) return specialLesson24(chapter) ?? null;
  if (chapter.n === 5) return specialLesson5(chapter) ?? null;
  if (chapter.n === 6) return specialLesson6(chapter) ?? null;
  if (chapter.n === 17) return specialLesson17(chapter) ?? null;
  return null;
}

function getChapterMarkup(chapter) {
  if (chapter.contentHtml) {
    return normalizePdfSourceHtml(chapter.contentHtml);
  }

  const specialMarkup = renderSpecialLesson(chapter);
  if (specialMarkup) {
    return specialMarkup;
  }

  return "";
}

function renderCatalog() {
  catalogList.innerHTML = "";
  chapters.forEach((chapter, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `catalog-item ${index === currentIndex ? "active" : ""}`;
    button.innerHTML = `
      <span class="catalog-num">${chapter.type === "intro" ? "首页" : `第 ${chapter.n} 课`}</span>
      <strong>${formatChapterTitle(chapter.title)}</strong>
    `;
    button.addEventListener("click", () => {
      goTo(index);
      closeCatalog();
    });
    catalogList.appendChild(button);
  });
}

function openCatalog() {
  renderCatalog();
  catalogModal.classList.remove("hidden");
  catalogModal.setAttribute("aria-hidden", "false");
}

function closeCatalog() {
  catalogModal.classList.add("hidden");
  catalogModal.setAttribute("aria-hidden", "true");
}

// 逐章「深入讲道」：首选 1 篇（key 为听到目录讲道 key，带推荐理由）+ 再多听 1 篇（弱化呈现）
const CHAPTER_SERMONS = {
  1: { pick: { key: "5fpqtw", speaker: "约翰·麦克阿瑟", title: "整全家庭：神的计划与世俗计划（一）", why: "建立坚固的家先回到神的设计：这篇按弗 5 章讲神对家庭的计划与世俗计划的分别。" }, more: [{ key: "1xs42th", speaker: "约翰·麦克阿瑟", title: "维持家庭合一的秘诀" }] },
  2: { pick: { key: "qy3dm", speaker: "约翰·麦克阿瑟", title: "感恩的典范", why: "表达赞赏从感恩的心开始，这篇讲感恩如何成为家里的日常。" }, more: [{ key: "pvw8a4", speaker: "高路牧师", title: "夫妻之道" }] },
  3: { pick: { key: "hjjlkt", speaker: "约翰·麦克阿瑟", title: "制服舌头（一）", why: "沟通模式的根子是舌头，这篇直讲雅 3 章如何勒住伤人的话。" }, more: [{ key: "1i9m981", speaker: "约翰·麦克阿瑟", title: "制服舌头（二）" }] },
  4: { pick: { key: "1xs42th", speaker: "约翰·麦克阿瑟", title: "维持家庭合一的秘诀", why: "共聚时光的目标是合一，这篇讲家庭合一如何维持。" }, more: [{ key: "1yrdtc9", speaker: "约翰·麦克阿瑟", title: "整全家庭：神的计划与世俗计划（二）" }] },
  5: { pick: { key: "f3l19e", speaker: "高路牧师", title: "合神心意的家庭关系", why: "按提前 5:8 讲顾念亲属与向家庭委身的责任，正对本章。" }, more: [{ key: "och99v", speaker: "约翰·麦克阿瑟", title: "神给父母的榜样（一）" }] },
  6: { pick: { key: "1jb22ci", speaker: "约翰·麦克阿瑟", title: "神给父母的榜样（二）", why: "肯定信仰的价值要落到儿女身上，这篇讲用主的教训养育下一代。" }, more: [{ key: "2dk6pu", speaker: "高路牧师", title: "为孩子作正确抉择的母亲" }] },
  7: { pick: { key: "1fyedy", speaker: "约翰·麦克阿瑟", title: "患难中的安慰", why: "危机临到时先得安慰，这篇按林后 1 章讲神在患难中的安慰。" }, more: [{ key: "z1qf2v", speaker: "约翰·派博", title: "我们在患难中欢喜夸耀" }] },
  8: { pick: { key: "1yrdtc9", speaker: "约翰·麦克阿瑟", title: "整全家庭：神的计划与世俗计划（二）", why: "本章是全书的综合，这篇讲圣灵充满下家庭各元素的建造。" }, more: [{ key: "1864k1z", speaker: "约翰·麦克阿瑟", title: "神对妻子的计划（一）" }] },
};
function renderChapterSermon(chapter) {
  const data = chapter.type === "lesson" ? CHAPTER_SERMONS[chapter.n] : null;
  if (!data) return "";
  const pk = data.pick;
  let html = '<section class="deep-sermons"><h3 class="deep-sermons-title">深入讲道 · 先听这一篇</h3>'
    + '<a class="deep-pick" href="https://td.askbible.me/#/lesson/' + pk.key + '">'
    + '<span class="deep-pick-badge">首选 · 先听这一篇</span>'
    + '<span class="deep-pick-speaker">' + pk.speaker + '</span>'
    + '<span class="deep-pick-title">《' + pk.title + '》</span>'
    + '<span class="deep-pick-why">' + pk.why + '</span>'
    + '<span class="deep-pick-go">去听这篇讲道 <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg></span></a>';
  if (data.more && data.more.length) {
    html += '<div class="deep-more"><span class="deep-more-label">再多听（有余力再听）</span>'
      + data.more.map((m) => '<a class="deep-more-row" href="https://td.askbible.me/#/lesson/' + m.key + '"><span>' + m.speaker + '《' + m.title + '》</span><span>收听 <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg></span></a>').join("") + '</div>';
  }
  return html + '</section>';
}

function render({ animate = false } = {}) {
  const chapter = chapters[currentIndex];
  fitSiteTitle();
  titleEl.textContent = formatChapterTitle(chapter.title);
  metaEl.textContent = chapter.meta;
  metaEl.classList.toggle("hidden", !chapter.meta);
  badgeEl.textContent = chapter.type === "intro" ? "首页" : `第 ${chapter.n} 课`;
  progressTextEl.textContent = `${currentIndex + 1} / ${chapters.length}`;
  progressFillEl.style.width = `${(currentIndex + 1) / chapters.length * 100}%`;
  bodyEl.innerHTML = getChapterMarkup(chapter) + renderChapterSermon(chapter);
  bodyEl.querySelectorAll("[data-jump]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const target = Number(link.dataset.jump);
      if (!Number.isNaN(target)) {
        goTo(target);
      }
    });
  });
  prevBtn.disabled = currentIndex === 0;
  nextBtn.disabled = currentIndex === chapters.length - 1;
  prevBtn.setAttribute("aria-label", currentIndex === 0 ? "已经是第一页" : "上一页");
  prevBtn.title = currentIndex === 0 ? "已经是第一页" : "上一页";
  nextBtn.setAttribute("aria-label", currentIndex === chapters.length - 1 ? "已经到底了" : "下一页");
  nextBtn.title = currentIndex === chapters.length - 1 ? "已经到底了" : "下一页";
  renderCatalog();

  if (animate) {
    cardEl.classList.add("is-swap");
    window.setTimeout(() => cardEl.classList.remove("is-swap"), 180);
  }
}

function goTo(index, options = {}) {
  const nextIndex = Math.max(0, Math.min(chapters.length - 1, index));
  if (nextIndex === currentIndex && !options.force) return;
  currentIndex = nextIndex;
  render({ animate: options.animate !== false });
  syncShareUrl();
}

prevBtn.addEventListener("click", () => goTo(currentIndex - 1));
nextBtn.addEventListener("click", () => goTo(currentIndex + 1));
fontDecBtn.addEventListener("click", () => {
  readerScale -= READER_SCALE_STEP;
  applyReaderScale();
});
fontIncBtn.addEventListener("click", () => {
  readerScale += READER_SCALE_STEP;
  applyReaderScale();
});
catalogBtn.addEventListener("click", openCatalog);
shareBtn?.addEventListener("click", () => {
  void shareCurrentPage();
});
catalogBackdrop.addEventListener("click", closeCatalog);
catalogClose.addEventListener("click", closeCatalog);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeCatalog();
});

window.addEventListener("resize", fitSiteTitle);
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(fitSiteTitle);
}

let touchStartX = null;
let touchStartY = null;

cardEl.addEventListener("pointerdown", (event) => {
  touchStartX = event.clientX;
  touchStartY = event.clientY;
});

cardEl.addEventListener("pointerup", (event) => {
  if (touchStartX == null || touchStartY == null) return;
  const dx = event.clientX - touchStartX;
  const dy = event.clientY - touchStartY;
  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
    if (dx < 0) {
      goTo(currentIndex + 1);
    } else {
      goTo(currentIndex - 1);
    }
  }
  touchStartX = null;
  touchStartY = null;
});

cardEl.addEventListener("pointercancel", () => {
  touchStartX = null;
  touchStartY = null;
});

currentIndex = lessonIndexFromUrl();
applyReaderScale();
render({ animate: false });
syncShareUrl();
