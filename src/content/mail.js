/* 鲸译 · 电子邮件翻译：在 Gmail / Outlook / QQ 邮箱 / 网易邮箱 中一键翻译主题与正文 */
(function () {
  if (window.__HY_MAIL__) return;
  window.__HY_MAIL__ = true;

  const HY = window.HY;
  if (!HY) return;
  if (window.top !== window) return;

  const host = location.hostname.toLowerCase();

  const SITE = {
    body: [],
    subject: []
  };

  if (/(^|\.)mail\.google\.com$/.test(host)) {
    SITE.subject = ['h2.hP'];
    SITE.body = ['div.a3s', 'div.a3s.aiL'];
  } else if (/outlook\.(live|office|office365)\.com$/.test(host)) {
    SITE.subject = ['[data-testid="message-subject"]'];
    SITE.body = ['div[role="document"] .allowTextSelection', 'div[role="document"]', '.allowTextSelection', '[data-app-section="MessageBody"]'];
  } else if (/mail\.qq\.com$|exmail\.qq\.com$/.test(host)) {
    SITE.subject = ['.mail-subject', '.subject', '#subject'];
    SITE.body = ['#mailContentContainer', '.qm_content', '.mail-content', '.mail_body', '#contentDiv'];
  } else if (/mail\.(163|126)\.com$/.test(host)) {
    SITE.subject = ['.mail-subject', '.subject', '.subjectText'];
    SITE.body = ['.mailContent', '#mailContent', '.netease-mail-content', '.mail_body', '.mail-content', '.js-mail-content'];
  }
  const GENERIC_BODY = ['article', '[role="article"]', '[role="document"]', '.mail-body', '.email-body', '.message-body', '.mailContent', '[data-message-body]'];
  const GENERIC_SUBJECT = ['[data-testid="message-subject"]', 'h1.mail-subject', '.mail-subject', '.subject'];

  let fab = null;
  let busy = false;
  let active = false;

  /* ---------- 悬浮按钮 ---------- */
  function ensureFab() {
    if (fab && fab.isConnected) return fab;
    fab = HY.h('button', { class: 'hy-fab', 'data-hy': 'ui', title: '鲸译：翻译当前邮件（主题与正文）' },
      HY.h('span', { class: 'hy-fab-dot' }),
      HY.h('span', { class: 'hy-fab-label', text: '译邮件' }));
    fab.addEventListener('click', () => {
      if (busy) { HY.toast('正在翻译中，请稍候…', 'info', 1500); return; }
      if (active) clearMail();
      else translateMail();
    });
    document.documentElement.appendChild(fab);
    return fab;
  }

  function setFab(label, state) {
    ensureFab();
    fab.querySelector('.hy-fab-label').textContent = label;
    fab.dataset.state = state || '';
    const dot = fab.querySelector('.hy-fab-dot');
    if (dot) dot.style.display = state ? '' : 'none';
  }

  /* ---------- 定位邮件元素 ---------- */
  function pickVisible(selectors, minW, minH) {
    const found = [];
    for (const sel of selectors) {
      let list;
      try { list = document.querySelectorAll(sel); } catch (e) { continue; }
      for (const el of list) {
        if (el.closest('[data-hy]')) continue;
        if (el.closest('.hy-yt-panel, .hy-img-layer')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < minW || r.height < minH) continue;
        const txt = String(el.innerText || '').trim();
        if (!txt || !/\p{L}/u.test(txt)) continue;
        if (found.some((f) => f.el === el || f.el.contains(el) || el.contains(f.el))) continue;
        found.push({ el, text: txt });
      }
      if (found.length) break;
    }
    return found;
  }

  function findTargets() {
    let bodies = pickVisible(SITE.body.length ? SITE.body : GENERIC_BODY, 120, 16);
    if (!bodies.length) bodies = pickVisible(GENERIC_BODY, 120, 16);
    if (!bodies.length) {
      // 兜底：阅读区内文本量最大的可见块
      const candidates = Array.from(document.querySelectorAll('main *, [role="main"] *, .readingPaneContainer *'))
        .filter((el) => {
          if (el.closest('[data-hy]')) return false;
          if (el.children.length > 6) return false;
          const r = el.getBoundingClientRect();
          if (r.width < 240 || r.height < 40) return false;
          const t = el.innerText || '';
          return t.length > 80 && t.length < 30000 && /\p{L}/u.test(t);
        })
        .sort((a, b) => (b.innerText || '').length - (a.innerText || '').length);
      if (candidates.length) bodies = [{ el: candidates[0], text: candidates[0].innerText }];
    }
    const subjects = pickVisible(SITE.subject.length ? SITE.subject : GENERIC_SUBJECT, 60, 10);
    const out = [];
    for (const s of subjects.slice(0, 3)) out.push({ el: s.el, text: s.text, type: 'subject' });
    for (const b of bodies.slice(0, 6)) out.push({ el: b.el, text: b.text, type: 'body' });
    return out.filter((t) => !(t.el.nextElementSibling && t.el.nextElementSibling.matches && t.el.nextElementSibling.matches('[data-hy="mail-tr"]')));
  }

  /* ---------- 长文分块翻译 ---------- */
  function splitChunks(text, max) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split(/\n+/);
    const chunks = [];
    let cur = '';
    for (let ln of lines) {
      ln = ln.replace(/[ \t]+/g, ' ').trim();
      if (!ln) continue;
      while (ln.length > max) {
        if (cur) { chunks.push(cur); cur = ''; }
        chunks.push(ln.slice(0, max));
        ln = ln.slice(max);
      }
      if (!ln) continue;
      if (cur && cur.length + ln.length + 1 > max) { chunks.push(cur); cur = ''; }
      cur = cur ? cur + '\n' + ln : ln;
    }
    if (cur) chunks.push(cur);
    return chunks;
  }

  async function translateLongText(text, to) {
    const chunks = splitChunks(text, 2600);
    const out = [];
    for (let i = 0; i < chunks.length; i += 4) {
      const part = chunks.slice(i, i + 4);
      const tr = await HY.translate(part, { scene: 'email', to });
      for (const s of tr) out.push(s);
    }
    return out.join('\n');
  }

  /* ---------- 译文卡片 ---------- */
  function insertCard(el, text, isSubject) {
    const bodyEl = HY.h('div', { class: 'hy-mail-tr-body' });
    if (isSubject) { bodyEl.style.fontWeight = '600'; bodyEl.style.fontSize = '15px'; }
    bodyEl.textContent = text;
    const copyBtn = HY.h('button', { class: 'hy-mail-tr-copy', text: '复制译文', title: '复制译文' });
    copyBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { await navigator.clipboard.writeText(bodyEl.textContent); HY.toast('已复制译文', 'ok', 1400); }
      catch (err) { HY.toast('复制失败，请手动选择文本复制', 'err'); }
    });
    const card = HY.h('div', { class: 'hy-mail-tr', 'data-hy': 'mail-tr' },
      HY.h('div', { class: 'hy-mail-tr-head' },
        HY.h('span', { text: isSubject ? '鲸译 · 主题译文' : '鲸译 · 邮件译文' }), copyBtn),
      bodyEl);
    try { el.insertAdjacentElement('afterend', card); }
    catch (e) {
      if (el.parentElement) el.parentElement.appendChild(card);
      else document.body.appendChild(card);
    }
    return card;
  }

  function removeLoadingCards() {
    document.querySelectorAll('.hy-mail-tr-loading').forEach((b) => {
      const c = b.closest('[data-hy="mail-tr"]');
      if (c) c.remove();
    });
  }

  /* ---------- 翻译 / 收起 ---------- */
  async function translateMail() {
    if (busy) return;
    const targets = findTargets();
    if (!targets.length) {
      HY.toast('未找到邮件正文：请先打开一封邮件再点击「译邮件」', 'warn', 2800);
      return;
    }
    const settings = await HY.getSettings();
    const needsKey = self.HY_REQUIRES_API_KEY ? self.HY_REQUIRES_API_KEY(settings.provider) : true;
    if (needsKey && (!settings.apiKey || !String(settings.apiKey).trim())) {
      HY.toast('尚未配置 API Key：请点击浏览器右上角「鲸译」图标 → 设置', 'err', 4200);
      return;
    }
    const to = settings.targetLang || 'zh-CN';
    busy = true;
    setFab('翻译中…', 'busy');
    let count = 0;
    try {
      for (const t of targets) {
        if (!HY.needsTranslation(t.text, to)) continue;
        const card = insertCard(t.el, '翻译中…', t.type === 'subject');
        const bodyEl = card.querySelector('.hy-mail-tr-body');
        bodyEl.classList.add('hy-mail-tr-loading');
        const tr = await translateLongText(t.text, to);
        bodyEl.classList.remove('hy-mail-tr-loading');
        bodyEl.textContent = tr;
        count++;
        active = true;
        setFab('收起译文', 'active');
        busy = true;
      }
      if (!count) HY.toast('邮件内容已是目标语言或无可翻译文本', 'info', 2200);
      else HY.toast('邮件翻译完成，共 ' + count + ' 处', 'ok', 2000);
    } catch (e) {
      removeLoadingCards();
      HY.toast('邮件翻译失败：' + ((e && e.message) || e), 'err', 5000);
    } finally {
      busy = false;
      setFab(active ? '收起译文' : '译邮件', active ? 'active' : '');
    }
  }

  function clearMail() {
    document.querySelectorAll('[data-hy="mail-tr"]').forEach((el) => el.remove());
    active = false;
    setFab('译邮件', '');
    HY.toast('已收起译文', 'info', 1300);
  }

  /* ---------- 初始化 & 消息 ---------- */
  function init() {
    if (!document.body) return;
    ensureFab();
    setFab('译邮件', '');
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'HY_CMD' || msg.cmd !== 'translate-mail') return;
    if (active && !busy) { HY.toast('本页邮件已翻译，可点击右下角「收起译文」', 'info', 2000); sendResponse({ ok: true }); return; }
    translateMail().then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
