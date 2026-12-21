const appState = {
  token: localStorage.getItem('rp_token') || '',
  account: null,
  dbLabel: '',
  tab: 'overview',
  divisions: [],
  openings: [],
  specialists: [],
  placements: [],
  openCursor: 0,
  specCursor: 0,
  searchViewMode: 'table',
  lastSearch: null,
  lastTx: null,
  lastDiag: null,
  lastPerf: null
};

const ROLES = { admin: 'Администратор', recruiter: 'Рекрутер', viewer: 'Наблюдатель' };
function h(v) { return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function rub(n) { return Number(n || 0).toLocaleString('ru-RU') + ' ₽'; }
function canEdit() { return appState.account && appState.account.access_role !== 'viewer'; }

function notify(text, err = false) {
  const div = document.createElement('div');
  div.className = 'toast-item' + (err ? ' err' : '');
  div.textContent = text;
  document.getElementById('toasts').appendChild(div);
  setTimeout(() => div.remove(), 3500);
}

async function req(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (appState.token) headers.Authorization = 'Bearer ' + appState.token;
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Ошибка сервера');
  return data;
}

function pill(status) {
  const cls = {
    'Открыта': 'tg-ok', 'Срочная': 'tg-copper', 'На паузе': 'tg-muted', 'Закрыта': 'tg-err',
    'Свободен': 'tg-ok', 'На рассмотрении': 'tg-sky', 'Предложение': 'tg-copper', 'Принят': 'tg-ok', 'Архив': 'tg-muted',
    'Кандидат выбран': 'tg-sky', 'Собеседование': 'tg-copper', 'Проверка СБ': 'tg-sky', 'Оффер': 'tg-copper', 'Оформлен': 'tg-ok', 'Отказ': 'tg-err'
  }[status] || 'tg-muted';
  return '<span class="tag ' + cls + '">' + h(status) + '</span>';
}

function showModal(title, html) {
  const w = document.getElementById('modal-wrap');
  w.innerHTML = '<div class="modal-card"><div class="modal-top"><h3>' + h(title) + '</h3><button class="modal-x" id="m-close">&times;</button></div>' + html + '</div>';
  w.hidden = false;
  document.getElementById('m-close').onclick = hideModal;
  w.onclick = (e) => { if (e.target === w) hideModal(); };
}
function hideModal() { const w = document.getElementById('modal-wrap'); w.hidden = true; w.innerHTML = ''; }

// Auth
document.querySelectorAll('[data-auth]').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-auth]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    document.getElementById('form-login').hidden = b.dataset.auth !== 'login';
    document.getElementById('form-reg').hidden = b.dataset.auth !== 'register';
  });
});

document.querySelectorAll('.op-btn').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.getElementById('in-login').value = chip.dataset.l;
    document.getElementById('in-pass').value = chip.dataset.p;
    document.getElementById('form-login').requestSubmit();
  });
});

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('err-login'); errEl.hidden = true;
  try {
    const res = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ login: document.getElementById('in-login').value, password: document.getElementById('in-pass').value }) });
    appState.token = res.token; localStorage.setItem('rp_token', res.token);
    await initSession();
  } catch (err) { errEl.textContent = err.message; errEl.hidden = false; }
});

document.getElementById('form-reg').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('err-reg'); errEl.hidden = true;
  try {
    const res = await req('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        display_name: document.getElementById('rg-name').value,
        login: document.getElementById('rg-login').value,
        password: document.getElementById('rg-pass').value,
        access_role: document.getElementById('rg-role').value
      })
    });
    appState.token = res.token; localStorage.setItem('rp_token', res.token);
    notify('Оператор зарегистрирован');
    await initSession();
  } catch (err) { errEl.textContent = err.message; errEl.hidden = false; }
});

document.getElementById('btn-logout').addEventListener('click', () => {
  appState.token = ''; localStorage.removeItem('rp_token');
  document.getElementById('workspace').hidden = true;
  document.getElementById('auth-gate').hidden = false;
});

document.querySelectorAll('#side-nav .rail-btn').forEach((btn) => {
  btn.addEventListener('click', () => goTab(btn.dataset.tab));
});

function refreshTelemetryBar() {
  const el = document.getElementById('telemetry-strip');
  if (!el) return;
  const avg = appState.specialists.length
    ? Math.round(appState.specialists.reduce((s, x) => s + Number(x.desired_pay), 0) / appState.specialists.length)
    : 0;
  el.innerHTML = `<span>ВАКАНСИЙ: <strong>${appState.openings.length}</strong></span><span>СПЕЦИАЛИСТОВ: <strong>${appState.specialists.length}</strong></span><span>НАПРАВЛЕНИЙ: <strong>${appState.placements.length}</strong></span><span>СР. ОКЛАД: <strong>${rub(avg)}</strong></span>`;
}

async function loadData() {
  const [divisions, openings, specialists, placements] = await Promise.all([
    req('/api/divisions'), req('/api/openings'), req('/api/specialists'), req('/api/placements')
  ]);
  appState.divisions = divisions; appState.openings = openings; appState.specialists = specialists; appState.placements = placements;
  appState.openCursor = Math.min(appState.openCursor, Math.max(0, openings.length - 1));
  appState.specCursor = Math.min(appState.specCursor, Math.max(0, specialists.length - 1));
  refreshTelemetryBar();
}

async function initSession() {
  if (!appState.token) return;
  try {
    const me = await req('/api/auth/me');
    appState.account = me.account; appState.dbLabel = me.dbLabel;
    document.getElementById('auth-gate').hidden = true;
    document.getElementById('workspace').hidden = false;
    document.getElementById('acc-name').textContent = me.account.display_name;
    document.getElementById('acc-role').textContent = ROLES[me.account.access_role] || me.account.access_role;
    document.getElementById('side-db-pill').textContent = me.dbLabel;
    document.getElementById('foot-db').textContent = me.dbLabel;
    document.getElementById('nav-accounts').hidden = me.account.access_role !== 'admin';
    await loadData();
    await goTab('overview');
  } catch (_) { appState.token = ''; localStorage.removeItem('rp_token'); }
}

async function goTab(tab) {
  appState.tab = tab;
  document.querySelectorAll('#side-nav .rail-btn').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
  document.getElementById('hdr-actions').innerHTML = '';
  if (tab === 'overview') await viewOverview();
  else if (tab === 'search') await viewSearch();
  else if (tab === 'openings') viewOpenings();
  else if (tab === 'specialists') viewSpecialists();
  else if (tab === 'placements') await viewPlacements();
  else if (tab === 'guard') await viewGuard();
  else if (tab === 'perf') await viewPerf();
  else if (tab === 'divisions') viewDivisions();
  else if (tab === 'accounts') await viewAccounts();
}

// 1. ОПЕРАТИВНАЯ ПАНЕЛЬ (Уникальный индустриальный макет: Воронка + Плитки срочных вакансий + Табличная матрица подразделений + Терминальный лог)
async function viewOverview() {
  document.getElementById('hdr-title').textContent = '01 // Оперативная панель кадрового резерва';
  document.getElementById('hdr-sub').textContent = 'Мониторинг воронки найма, подразделений и журнала БД PostgreSQL';
  const d = await req('/api/summary');

  const totalSp = Math.max(1, appState.specialists.length);
  const freeSp = appState.specialists.filter((s) => s.availability === 'Свободен').length;
  const reviewSp = appState.specialists.filter((s) => s.availability === 'На рассмотрении').length;
  const offerSp = appState.specialists.filter((s) => s.availability === 'Предложение' || s.availability === 'Принят').length;
  const totalOp = Math.max(1, appState.openings.length);

  document.getElementById('hdr-actions').innerHTML = `
    <button class="btn btn-copper btn-sm" onclick="goTab('search')">Открыть подбор</button>
    <button class="btn btn-sky btn-sm" onclick="goTab('perf')">Бенчмарк ПЗ 6–7</button>
  `;

  const urgentAndOpen = [...appState.openings].sort((a, b) => (a.state === 'Срочная' ? -1 : 1) - (b.state === 'Срочная' ? -1 : 1)).slice(0, 4);

  document.getElementById('main-stage').innerHTML = `
    <div class="g-2" style="margin-bottom:16px;">
      <div class="mod">
        <div class="mod-head"><div class="mod-title">Воронка кадрового резерва</div><span class="mono muted-sm">N = ${appState.specialists.length}</span></div>
        <div class="funnel">
          <div class="funnel-step"><span>1. Всего в базе</span><div class="funnel-bar-bg"><div class="funnel-fill" style="width:100%">${appState.specialists.length} чел.</div></div><span class="mono">100%</span></div>
          <div class="funnel-step"><span>2. Свободны сейчас</span><div class="funnel-bar-bg"><div class="funnel-fill s2" style="width:${Math.max(14, Math.round(freeSp / totalSp * 100))}%">${freeSp} чел.</div></div><span class="mono">${Math.round(freeSp / totalSp * 100)}%</span></div>
          <div class="funnel-step"><span>3. На рассмотрении</span><div class="funnel-bar-bg"><div class="funnel-fill s3" style="width:${Math.max(14, Math.round(reviewSp / totalSp * 100))}%">${reviewSp} чел.</div></div><span class="mono">${Math.round(reviewSp / totalSp * 100)}%</span></div>
          <div class="funnel-step"><span>4. Оффер / Приняты</span><div class="funnel-bar-bg"><div class="funnel-fill s4" style="width:${Math.max(14, Math.round(offerSp / totalSp * 100))}%">${offerSp} чел.</div></div><span class="mono">${Math.round(offerSp / totalSp * 100)}%</span></div>
        </div>
        <div style="margin-top:14px;padding-top:10px;border-top:1px solid var(--line);display:flex;gap:14px;flex-wrap:wrap;font-size:12px;" class="mono">
          ${d.byCity.map((c) => `<span>${h(c.city)}: <strong style="color:var(--sky)">${c.count}</strong></span>`).join('')}
        </div>
      </div>

      <div class="mod">
        <div class="mod-head"><div class="mod-title">Приоритетные вакансии (быстрый подбор)</div><button class="btn btn-steel btn-sm" onclick="goTab('openings')">Весь реестр →</button></div>
        <div class="urgent-grid">
          ${urgentAndOpen.map((o) => `
            <div class="urgent-tile ${o.state === 'Срочная' ? '' : 'normal'}">
              <div>
                <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:4px;">${pill(o.state)}<span class="mono muted-sm">${h(o.city)}</span></div>
                <strong style="font-size:13px;">${h(o.position_name)}</strong>
                <div class="mono muted-sm" style="margin-top:3px;">${rub(o.pay_min)} – ${rub(o.pay_max)}</div>
              </div>
              <button class="btn btn-sky btn-sm btn-wide" onclick="searchForOpening(${o.id})">Подобрать специалистов</button>
            </div>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="mod" style="margin-bottom:16px;">
      <div class="mod-head"><div class="mod-title">Сводная матрица подразделений предприятия</div><span class="mono muted-sm">Таблица divisions ↔ job_openings</span></div>
      <div class="tbl-box"><table>
        <thead><tr><th>ID</th><th>Подразделение</th><th>Руководитель</th><th>Регион</th><th>Вакансий</th><th>Доля</th></tr></thead>
        <tbody>
          ${appState.divisions.map((dv) => `
            <tr>
              <td class="mono">DIV-${dv.id}</td>
              <td><strong>${h(dv.title)}</strong><div class="muted-sm">${h(dv.summary)}</div></td>
              <td>${h(dv.manager_name)}</td>
              <td>${h(dv.region)}</td>
              <td class="mono" style="color:var(--copper-hi);font-weight:700">${dv.openings_count}</td>
              <td class="mono">${Math.round(Number(dv.openings_count) / totalOp * 100)}%</td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    </div>

    <div class="g-2">
      <div class="mod">
        <div class="mod-head"><div class="mod-title">Последние направления (placements)</div><button class="btn btn-steel btn-sm" onclick="goTab('placements')">Транзакции SQL →</button></div>
        <div class="tbl-box"><table>
          <thead><tr><th>Специалист</th><th>Вакансия</th><th>Совп.</th><th>Этап</th></tr></thead>
          <tbody>
            ${d.recentPlacements.map((p) => `
              <tr>
                <td><strong>${h(p.full_name)}</strong><div class="muted-sm">${h(p.profession)}</div></td>
                <td>${h(p.position_name)}</td>
                <td class="mono" style="color:var(--copper-hi)">${p.fit_percent}%</td>
                <td>${pill(p.pipeline_stage)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      </div>

      <div class="mod">
        <div class="mod-head"><div class="mod-title">Консоль аудита БД и ПЗ 4–5</div><button class="btn btn-steel btn-sm" onclick="goTab('guard')">Диагностика →</button></div>
        <div class="term-box">
          ${d.recentJournal.map((j) => `
            <div class="term-line">
              <span class="${j.level === 'ERROR' ? 't-err' : j.level === 'OK' ? 't-ok' : j.level === 'WARN' ? 't-warn' : 't-info'}">[${h(j.level)}]</span>
              <span style="color:#94a3b8;">${h(j.component)}:</span> ${h(j.summary)}
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;
}

// 2. ПОДБОР СПЕЦИАЛИСТОВ (Верхний SQL-конструктор + плотный табличный реестр по умолчанию)
async function viewSearch(presetOpeningId = null) {
  document.getElementById('hdr-title').textContent = '02 // Конструктор многокритериального подбора';
  document.getElementById('hdr-sub').textContent = 'Поиск по полям таблицы specialists — все критерии необязательны';
  const cities = [...new Set(appState.specialists.map((s) => s.city))].sort();

  document.getElementById('main-stage').innerHTML = `
    <div class="mod" style="margin-bottom:14px;">
      <div class="mod-head">
        <div class="mod-title">Поля фильтрации БД</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <select id="s-opening" style="width:auto;min-width:290px;">
            <option value="">— Подставить из вакансии —</option>
            ${appState.openings.map((o) => `<option value="${o.id}">${h(o.position_name)} (${h(o.city)})</option>`).join('')}
          </select>
          <button class="btn btn-steel btn-sm" type="button" id="s-clear">Сброс</button>
        </div>
      </div>

      <form id="search-form">
        <div class="g-4" style="margin-bottom:10px;">
          <label class="ctrl"><span>PROFESSION / ПОИСК</span><input id="s-query" placeholder="Механик, КИПиА, логист..."></label>
          <label class="ctrl"><span>AGE_FROM (ОТ)</span><input id="s-age-from" type="number" placeholder="Любой"></label>
          <label class="ctrl"><span>AGE_TO (ДО)</span><input id="s-age-to" type="number" placeholder="Любой"></label>
          <label class="ctrl"><span>GENDER (ПОЛ)</span><select id="s-gender"><option value="">Любой</option><option>Мужской</option><option>Женский</option></select></label>
        </div>
        <div class="g-4" style="margin-bottom:10px;">
          <label class="ctrl"><span>WORK_YEARS (СТАЖ ≥)</span><input id="s-years" type="number" placeholder="0"></label>
          <label class="ctrl"><span>DESIRED_PAY (ДО ₽)</span><input id="s-pay" type="number" placeholder="160000"></label>
          <label class="ctrl"><span>EDUCATION</span>
            <select id="s-edu"><option value="">Любое</option><option>Среднее специальное</option><option>Неполное высшее</option><option>Высшее</option></select>
          </label>
          <label class="ctrl"><span>CITY (ГОРОД)</span>
            <input id="s-city" list="rp-cities" placeholder="Все города">
            <datalist id="rp-cities">${cities.map((c) => `<option value="${h(c)}">`).join('')}</datalist>
          </label>
        </div>
        <div class="g-2" style="align-items:end;">
          <label class="ctrl"><span>COMPETENCIES (НАВЫКИ ЧЕРЕЗ ЗАПЯТУЮ)</span><input id="s-skills" placeholder="Диагностика, 1С, WMS, ПЛК..."></label>
          <div style="display:flex;gap:8px;align-items:end;flex-wrap:wrap;">
            <label class="ctrl" style="flex:1;min-width:210px;"><span>АЛГОРИТМ (ПЗ 6–7)</span>
              <select id="s-mode">
                <option value="indexed">Оптимизированный (Bucket-индекс + MergeSort)</option>
                <option value="baseline">Базовый (Перебор + Selection Sort O(n²))</option>
              </select>
            </label>
            <button class="btn btn-copper" type="submit" style="height:37px;">Выполнить подбор</button>
          </div>
        </div>
        <div id="s-err" class="alert-err" style="margin-top:10px;" hidden></div>
      </form>
    </div>

    <div id="search-results"></div>
  `;

  const applyOpening = (id) => {
    const o = appState.openings.find((x) => String(x.id) === String(id));
    if (!o) return;
    document.getElementById('s-query').value = '';
    document.getElementById('s-age-from').value = o.age_from;
    document.getElementById('s-age-to').value = o.age_to;
    document.getElementById('s-gender').value = o.gender_pref === 'Любой' ? '' : o.gender_pref;
    document.getElementById('s-years').value = o.exp_min;
    document.getElementById('s-pay').value = o.pay_max;
    document.getElementById('s-edu').value = o.education_req === 'Любое' ? '' : o.education_req;
    document.getElementById('s-city').value = o.city;
    document.getElementById('s-skills').value = o.key_skills;
  };

  document.getElementById('s-opening').addEventListener('change', (e) => { applyOpening(e.target.value); if (e.target.value) executeSearch(); });
  document.getElementById('s-clear').addEventListener('click', () => { document.getElementById('search-form').reset(); document.getElementById('s-opening').value = ''; executeSearch(); });
  document.getElementById('search-form').addEventListener('submit', (e) => { e.preventDefault(); executeSearch(); });

  if (presetOpeningId) { document.getElementById('s-opening').value = presetOpeningId; applyOpening(presetOpeningId); }
  await executeSearch();
}

async function executeSearch() {
  const errEl = document.getElementById('s-err'); errEl.hidden = true;
  try {
    const res = await req('/api/search', {
      method: 'POST',
      body: JSON.stringify({
        query: document.getElementById('s-query').value,
        ageFrom: document.getElementById('s-age-from').value,
        ageTo: document.getElementById('s-age-to').value,
        gender: document.getElementById('s-gender').value,
        minYears: document.getElementById('s-years').value,
        maxPay: document.getElementById('s-pay').value,
        education: document.getElementById('s-edu').value,
        city: document.getElementById('s-city').value,
        skills: document.getElementById('s-skills').value,
        mode: document.getElementById('s-mode').value
      })
    });
    appState.lastSearch = res;
    paintSearchResults();
  } catch (err) { errEl.innerHTML = '<strong>ПЗ 4–5 (локализация ошибки):</strong> ' + h(err.message); errEl.hidden = false; }
}

window.setSearchView = (mode) => { appState.searchViewMode = mode; paintSearchResults(); };

function paintSearchResults() {
  const res = appState.lastSearch; if (!res) return;
  const presetId = document.getElementById('s-opening')?.value || '';
  const m = res.metrics;
  const target = document.getElementById('search-results');

  const statusStrip = `
    <div class="nav-strip">
      <div class="nav-btns">
        <span class="tag ${res.mode === 'indexed' ? 'tg-ok' : 'tg-copper'}">${h(res.modeLabel)}</span>
        <span class="tag tg-sky">Контракт вывода ПЗ 4–5: OK</span>
      </div>
      <div class="nav-btns">
        <span class="mono" style="font-size:11.5px;color:var(--copper-hi)">НАЙДЕНО ${m.matched}/${m.total} | СКАН ${m.scanned} | СРАВН. ${m.comparisons} | ${m.durationMs} МС</span>
        <button class="btn btn-sm ${appState.searchViewMode === 'table' ? 'btn-copper' : 'btn-steel'}" onclick="setSearchView('table')">Таблица</button>
        <button class="btn btn-sm ${appState.searchViewMode === 'cards' ? 'btn-copper' : 'btn-steel'}" onclick="setSearchView('cards')">Плитки</button>
      </div>
    </div>
  `;

  if (res.items.length === 0) {
    target.innerHTML = statusStrip + '<div class="mod" style="text-align:center;padding:30px;"><h3>Совпадений не найдено</h3><p class="muted-sm">Ослабьте часть параметров фильтра.</p></div>';
    return;
  }

  if (appState.searchViewMode === 'table') {
    target.innerHTML = statusStrip + `
      <div class="tbl-box"><table>
        <thead><tr><th>ФИО и профессия</th><th>Возраст/Пол</th><th>Стаж</th><th>Город</th><th>Оклад</th><th>Компетенции и доп. сведения</th><th>Контакты</th><th>Совп.</th><th></th></tr></thead>
        <tbody>
          ${res.items.map((s) => `
            <tr>
              <td><strong>${h(s.full_name)}</strong><div class="muted-sm">${h(s.profession)} • ${h(s.education)}</div></td>
              <td class="mono">${s.age} / ${h(s.gender[0])}</td>
              <td class="mono">${s.work_years} г.</td>
              <td>${h(s.city)}</td>
              <td class="mono">${rub(s.desired_pay)}</td>
              <td style="font-size:11.5px;max-width:260px;"><div>${h(s.competencies)}</div><div class="muted-sm">${h(s.about)}</div></td>
              <td class="mono" style="font-size:11px">${h(s.phone)}<br>${h(s.email)}</td>
              <td><span class="tag tg-copper mono">${s.fitPercent}%</span></td>
              <td>${canEdit() ? `<button class="btn btn-sky btn-sm" onclick="openPlaceModal(${s.id}, ${s.fitPercent}, '${h(presetId)}')">Направить</button>` : ''}</td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    `;
    return;
  }

  target.innerHTML = statusStrip + `
    <div class="spec-cards">
      ${res.items.map((s) => `
        <div class="spec-card">
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <div><strong>${h(s.full_name)}</strong><div class="muted-sm">${h(s.profession)} • ${h(s.city)}</div></div>
            <span class="tag tg-copper mono">${s.fitPercent}%</span>
          </div>
          <div style="font-size:12px;" class="mono">${s.age} л. (${h(s.gender)}) | Стаж ${s.work_years} г. | ${rub(s.desired_pay)}</div>
          <div class="muted-sm">${h(s.about)}</div>
          <div class="chips">${String(s.competencies || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip">${h(x)}</span>`).join('')}</div>
          <div class="mono" style="font-size:11px;padding-top:6px;border-top:1px solid var(--line);">${h(s.phone)} • ${h(s.email)}</div>
          ${canEdit() ? `<button class="btn btn-sky btn-sm" onclick="openPlaceModal(${s.id}, ${s.fitPercent}, '${h(presetId)}')">Направить (COMMIT)</button>` : ''}
        </div>
      `).join('')}
    </div>
  `;
}

window.openPlaceModal = (specId, fit, presetOpenId) => {
  const sp = appState.specialists.find((x) => x.id === specId);
  showModal('Направление специалиста (SQL COMMIT)', `
    <form id="pl-form" class="stack">
      <div class="muted-sm">Специалист: <strong style="color:var(--text)">${h(sp?.full_name)}</strong> (${fit}%)</div>
      <label class="ctrl"><span>ВАКАНСИЯ</span><select id="pl-open">${appState.openings.map((o) => `<option value="${o.id}" ${String(o.id) === String(presetOpenId) ? 'selected' : ''}>${h(o.position_name)} (${h(o.city)})</option>`).join('')}</select></label>
      <label class="ctrl"><span>ЭТАП</span><select id="pl-stage"><option>Кандидат выбран</option><option>Собеседование</option><option>Проверка СБ</option><option>Оффер</option></select></label>
      <label class="ctrl"><span>КОММЕНТАРИЙ</span><textarea id="pl-note" placeholder="Рекомендован по результатам подбора"></textarea></label>
      <button class="btn btn-copper" type="submit">Зафиксировать (COMMIT)</button>
    </form>
  `);
  document.getElementById('pl-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await req('/api/placements', { method: 'POST', body: JSON.stringify({ opening_id: Number(document.getElementById('pl-open').value), specialist_id: specId, fit_percent: fit, pipeline_stage: document.getElementById('pl-stage').value, recruiter_note: document.getElementById('pl-note').value }) });
      await loadData(); hideModal(); notify('Зафиксировано в БД (COMMIT)');
    } catch (err) { notify(err.message, true); }
  };
};

// 3. ВАКАНСИИ
function viewOpenings() {
  document.getElementById('hdr-title').textContent = '03 // Реестр вакансий (job_openings)';
  document.getElementById('hdr-sub').textContent = 'CRUD и навигатор записей по базе данных';
  if (canEdit()) document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-copper btn-sm" onclick="openOpeningModal()">+ Новая вакансия</button>';
  const list = appState.openings; const cur = list[appState.openCursor] || null;

  document.getElementById('main-stage').innerHTML = `
    <div class="nav-strip">
      <div class="nav-btns">
        <button class="btn btn-steel btn-sm" onclick="moveOpen('first')">|&lt; Первая</button>
        <button class="btn btn-steel btn-sm" onclick="moveOpen('prev')">&lt; Пред.</button>
        <span class="nav-counter mono">${list.length ? appState.openCursor + 1 : 0} / ${list.length}</span>
        <button class="btn btn-steel btn-sm" onclick="moveOpen('next')">След. &gt;</button>
        <button class="btn btn-steel btn-sm" onclick="moveOpen('last')">Последняя &gt;|</button>
      </div>
      ${cur ? `<div class="nav-btns">
        <button class="btn btn-sky btn-sm" onclick="searchForOpening(${cur.id})">Подобрать персонал</button>
        ${canEdit() ? `<button class="btn btn-steel btn-sm" onclick="openOpeningModal(${cur.id})">Изменить</button><button class="btn btn-danger btn-sm" onclick="delOpening(${cur.id})">Удалить</button>` : ''}
      </div>` : ''}
    </div>
    ${cur ? `<div class="focus-card">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
        <div><strong>#${cur.id} — ${h(cur.position_name)}</strong><div class="muted-sm">${h(cur.division_title)} • ${h(cur.city)}</div></div>
        ${pill(cur.state)}
      </div>
      <div class="mono" style="font-size:12px;margin-bottom:6px;">Возраст ${cur.age_from}–${cur.age_to} | Пол: ${h(cur.gender_pref)} | Стаж ≥ ${cur.exp_min} г. | ${rub(cur.pay_min)} – ${rub(cur.pay_max)}</div>
      <div class="muted-sm">${h(cur.details)}</div>
      <div class="chips">${String(cur.key_skills || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip">${h(x)}</span>`).join('')}</div>
    </div>` : ''}
    <div class="tbl-box"><table>
      <thead><tr><th>ID</th><th>Должность</th><th>Подразделение</th><th>Параметры</th><th>Оклад</th><th>Статус</th><th></th></tr></thead>
      <tbody>
        ${list.map((o, i) => `
          <tr class="${i === appState.openCursor ? 'active-row' : ''}" onclick="setOpenCursor(${i})" style="cursor:pointer;">
            <td class="mono">#${o.id}</td>
            <td><strong>${h(o.position_name)}</strong><div class="muted-sm">${h(o.city)}</div></td>
            <td>${h(o.division_title)}</td>
            <td class="mono" style="font-size:11.5px">${o.age_from}–${o.age_to} л., ≥${o.exp_min} г., ${h(o.gender_pref)}</td>
            <td class="mono" style="font-size:11.5px">${rub(o.pay_min)} – ${rub(o.pay_max)}</td>
            <td>${pill(o.state)}</td>
            <td onclick="event.stopPropagation();"><button class="btn btn-sky btn-sm" onclick="searchForOpening(${o.id})">Подбор</button></td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>
  `;
}

window.setOpenCursor = (i) => { appState.openCursor = i; viewOpenings(); };
window.moveOpen = (dir) => {
  const max = Math.max(0, appState.openings.length - 1);
  if (dir === 'first') appState.openCursor = 0;
  else if (dir === 'prev') appState.openCursor = Math.max(0, appState.openCursor - 1);
  else if (dir === 'next') appState.openCursor = Math.min(max, appState.openCursor + 1);
  else if (dir === 'last') appState.openCursor = max;
  viewOpenings();
};
window.searchForOpening = async (id) => {
  appState.tab = 'search';
  document.querySelectorAll('#side-nav .rail-btn').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'search'));
  await viewSearch(id);
};

window.openOpeningModal = (id = null) => {
  const o = id ? appState.openings.find((x) => x.id === id) : null;
  showModal(o ? 'Изменение вакансии #' + o.id : 'Новая вакансия', `
    <form id="op-form" class="stack">
      <label class="ctrl"><span>ДОЛЖНОСТЬ *</span><input id="of-name" value="${h(o?.position_name || '')}" required></label>
      <div class="g-2">
        <label class="ctrl"><span>ПОДРАЗДЕЛЕНИЕ *</span><select id="of-div">${appState.divisions.map((d) => `<option value="${d.id}" ${Number(o?.division_id) === Number(d.id) ? 'selected' : ''}>${h(d.title)}</option>`).join('')}</select></label>
        <label class="ctrl"><span>ГОРОД</span><input id="of-city" value="${h(o?.city || 'Екатеринбург')}"></label>
      </div>
      <div class="g-4">
        <label class="ctrl"><span>ВОЗРАСТ ОТ</span><input id="of-a1" type="number" value="${o?.age_from ?? 22}"></label>
        <label class="ctrl"><span>ВОЗРАСТ ДО</span><input id="of-a2" type="number" value="${o?.age_to ?? 50}"></label>
        <label class="ctrl"><span>ПОЛ</span><select id="of-g">${['Любой', 'Мужской', 'Женский'].map((g) => `<option ${o?.gender_pref === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
        <label class="ctrl"><span>СТАЖ ≥</span><input id="of-exp" type="number" value="${o?.exp_min ?? 2}"></label>
      </div>
      <div class="g-3">
        <label class="ctrl"><span>ОКЛАД ОТ</span><input id="of-p1" type="number" value="${o?.pay_min ?? 80000}"></label>
        <label class="ctrl"><span>ОКЛАД ДО</span><input id="of-p2" type="number" value="${o?.pay_max ?? 140000}"></label>
        <label class="ctrl"><span>СТАТУС</span><select id="of-st">${['Открыта', 'Срочная', 'На паузе', 'Закрыта'].map((s) => `<option ${o?.state === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      </div>
      <div class="g-2">
        <label class="ctrl"><span>ОБРАЗОВАНИЕ</span><select id="of-edu">${['Любое', 'Среднее специальное', 'Неполное высшее', 'Высшее'].map((e) => `<option ${o?.education_req === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
        <label class="ctrl"><span>КОМПЕТЕНЦИИ</span><input id="of-sk" value="${h(o?.key_skills || '')}"></label>
      </div>
      <label class="ctrl"><span>ОПИСАНИЕ</span><textarea id="of-det">${h(o?.details || '')}</textarea></label>
      <div id="of-err" class="alert-err" hidden></div>
      <button class="btn btn-copper" type="submit">${o ? 'Сохранить' : 'Создать'}</button>
    </form>
  `);
  document.getElementById('op-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('of-err'); errEl.hidden = true;
    const body = {
      position_name: document.getElementById('of-name').value, division_id: Number(document.getElementById('of-div').value),
      city: document.getElementById('of-city').value, age_from: Number(document.getElementById('of-a1').value),
      age_to: Number(document.getElementById('of-a2').value), gender_pref: document.getElementById('of-g').value,
      exp_min: Number(document.getElementById('of-exp').value), pay_min: Number(document.getElementById('of-p1').value),
      pay_max: Number(document.getElementById('of-p2').value), state: document.getElementById('of-st').value,
      education_req: document.getElementById('of-edu').value, key_skills: document.getElementById('of-sk').value,
      details: document.getElementById('of-det').value
    };
    try {
      if (o) await req('/api/openings/' + o.id, { method: 'PUT', body: JSON.stringify(body) });
      else await req('/api/openings', { method: 'POST', body: JSON.stringify(body) });
      await loadData(); hideModal(); viewOpenings(); notify('Сохранено');
    } catch (err) { errEl.textContent = err.message; errEl.hidden = false; }
  };
};
window.delOpening = async (id) => { if (!confirm('Удалить вакансию #' + id + '?')) return; await req('/api/openings/' + id, { method: 'DELETE' }); await loadData(); viewOpenings(); notify('Удалено'); };

// 4. БАЗА СПЕЦИАЛИСТОВ
function viewSpecialists() {
  document.getElementById('hdr-title').textContent = '04 // База специалистов (specialists)';
  document.getElementById('hdr-sub').textContent = 'Управление анкетами и навигация по записям БД';
  if (canEdit()) document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-copper btn-sm" onclick="openSpecModal()">+ Добавить специалиста</button>';
  const list = appState.specialists; const cur = list[appState.specCursor] || null;

  document.getElementById('main-stage').innerHTML = `
    <div class="nav-strip">
      <div class="nav-btns">
        <button class="btn btn-steel btn-sm" onclick="moveSpec('first')">|&lt; Первая</button>
        <button class="btn btn-steel btn-sm" onclick="moveSpec('prev')">&lt; Пред.</button>
        <span class="nav-counter mono">${list.length ? appState.specCursor + 1 : 0} / ${list.length}</span>
        <button class="btn btn-steel btn-sm" onclick="moveSpec('next')">След. &gt;</button>
        <button class="btn btn-steel btn-sm" onclick="moveSpec('last')">Последняя &gt;|</button>
      </div>
      ${cur && canEdit() ? `<div class="nav-btns">
        <button class="btn btn-sky btn-sm" onclick="openPlaceModal(${cur.id}, 85, '')">Направить</button>
        <button class="btn btn-steel btn-sm" onclick="openSpecModal(${cur.id})">Изменить</button>
        <button class="btn btn-danger btn-sm" onclick="delSpec(${cur.id})">Удалить</button>
      </div>` : ''}
    </div>
    ${cur ? `<div class="focus-card">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
        <div><strong>#${cur.id} — ${h(cur.full_name)}</strong><div class="muted-sm">${h(cur.profession)} • ${cur.age} л. (${h(cur.gender)}) • Стаж ${cur.work_years} г. • ${h(cur.city)}</div></div>
        ${pill(cur.availability)}
      </div>
      <div class="mono" style="font-size:12px;margin-bottom:6px;">${h(cur.phone)} | ${h(cur.email)} | Оклад: ${rub(cur.desired_pay)}</div>
      <div class="muted-sm">${h(cur.about)}</div>
      <div class="chips">${String(cur.competencies || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip">${h(x)}</span>`).join('')}</div>
    </div>` : ''}
    <div class="tbl-box"><table>
      <thead><tr><th>ID</th><th>ФИО и профессия</th><th>Возраст/Пол</th><th>Стаж</th><th>Город</th><th>Оклад</th><th>Контакты</th><th>Статус</th></tr></thead>
      <tbody>
        ${list.map((s, i) => `
          <tr class="${i === appState.specCursor ? 'active-row' : ''}" onclick="setSpecCursor(${i})" style="cursor:pointer;">
            <td class="mono">#${s.id}</td>
            <td><strong>${h(s.full_name)}</strong><div class="muted-sm">${h(s.profession)}</div></td>
            <td class="mono">${s.age} / ${h(s.gender[0])}</td>
            <td class="mono">${s.work_years} г.</td>
            <td>${h(s.city)}</td>
            <td class="mono">${rub(s.desired_pay)}</td>
            <td class="mono" style="font-size:11px">${h(s.phone)}<br>${h(s.email)}</td>
            <td>${pill(s.availability)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>
  `;
}
window.setSpecCursor = (i) => { appState.specCursor = i; viewSpecialists(); };
window.moveSpec = (dir) => {
  const max = Math.max(0, appState.specialists.length - 1);
  if (dir === 'first') appState.specCursor = 0;
  else if (dir === 'prev') appState.specCursor = Math.max(0, appState.specCursor - 1);
  else if (dir === 'next') appState.specCursor = Math.min(max, appState.specCursor + 1);
  else if (dir === 'last') appState.specCursor = max;
  viewSpecialists();
};

window.openSpecModal = (id = null) => {
  const s = id ? appState.specialists.find((x) => x.id === id) : null;
  showModal(s ? 'Редактирование специалиста #' + s.id : 'Новый специалист', `
    <form id="sp-form" class="stack">
      <div class="g-2"><label class="ctrl"><span>ФИО *</span><input id="sf-name" value="${h(s?.full_name || '')}" required></label><label class="ctrl"><span>ПРОФЕССИЯ *</span><input id="sf-prof" value="${h(s?.profession || '')}" required></label></div>
      <div class="g-4">
        <label class="ctrl"><span>ВОЗРАСТ *</span><input id="sf-age" type="number" value="${s?.age ?? 28}" required></label>
        <label class="ctrl"><span>ПОЛ *</span><select id="sf-g"><option ${s?.gender === 'Мужской' ? 'selected' : ''}>Мужской</option><option ${s?.gender === 'Женский' ? 'selected' : ''}>Женский</option></select></label>
        <label class="ctrl"><span>СТАЖ *</span><input id="sf-y" type="number" value="${s?.work_years ?? 3}" required></label>
        <label class="ctrl"><span>ОКЛАД *</span><input id="sf-pay" type="number" value="${s?.desired_pay ?? 110000}" required></label>
      </div>
      <div class="g-3">
        <label class="ctrl"><span>ОБРАЗОВАНИЕ *</span><select id="sf-edu">${['Среднее специальное', 'Неполное высшее', 'Высшее'].map((e) => `<option ${s?.education === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
        <label class="ctrl"><span>ГОРОД *</span><input id="sf-city" value="${h(s?.city || 'Екатеринбург')}" required></label>
        <label class="ctrl"><span>СТАТУС</span><select id="sf-av">${['Свободен', 'На рассмотрении', 'Предложение', 'Принят', 'Архив'].map((a) => `<option ${s?.availability === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      </div>
      <div class="g-3">
        <label class="ctrl"><span>ТЕЛЕФОН *</span><input id="sf-ph" value="${h(s?.phone || '+7 (912) 000-00-00')}" required></label>
        <label class="ctrl"><span>E-MAIL *</span><input id="sf-em" value="${h(s?.email || '')}" required></label>
        <label class="ctrl"><span>МЕССЕНДЖЕР</span><input id="sf-ms" value="${h(s?.messenger || '')}"></label>
      </div>
      <label class="ctrl"><span>КОМПЕТЕНЦИИ</span><input id="sf-cm" value="${h(s?.competencies || '')}"></label>
      <label class="ctrl"><span>ДОП. СВЕДЕНИЯ</span><textarea id="sf-ab">${h(s?.about || '')}</textarea></label>
      <div id="sf-err" class="alert-err" hidden></div>
      <button class="btn btn-copper" type="submit">${s ? 'Сохранить' : 'Добавить'}</button>
    </form>
  `);
  document.getElementById('sp-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('sf-err'); errEl.hidden = true;
    const body = {
      full_name: document.getElementById('sf-name').value, profession: document.getElementById('sf-prof').value,
      age: Number(document.getElementById('sf-age').value), gender: document.getElementById('sf-g').value,
      work_years: Number(document.getElementById('sf-y').value), desired_pay: Number(document.getElementById('sf-pay').value),
      education: document.getElementById('sf-edu').value, city: document.getElementById('sf-city').value,
      availability: document.getElementById('sf-av').value, phone: document.getElementById('sf-ph').value,
      email: document.getElementById('sf-em').value, messenger: document.getElementById('sf-ms').value,
      competencies: document.getElementById('sf-cm').value, about: document.getElementById('sf-ab').value
    };
    try {
      if (s) await req('/api/specialists/' + s.id, { method: 'PUT', body: JSON.stringify(body) });
      else await req('/api/specialists', { method: 'POST', body: JSON.stringify(body) });
      await loadData(); hideModal(); viewSpecialists(); notify('Сохранено');
    } catch (err) { errEl.textContent = err.message; errEl.hidden = false; }
  };
};
window.delSpec = async (id) => { if (!confirm('Удалить #' + id + '?')) return; await req('/api/specialists/' + id, { method: 'DELETE' }); await loadData(); viewSpecialists(); notify('Удалено'); };

// 5. НАПРАВЛЕНИЯ И SQL-ТРАНЗАКЦИИ
async function viewPlacements() {
  document.getElementById('hdr-title').textContent = '05 // Направления и транзакции SQL (Commit / Rollback)';
  document.getElementById('hdr-sub').textContent = 'Связь job_openings ↔ specialists и проверка атомарности транзакций';
  await loadData();
  document.getElementById('main-stage').innerHTML = `
    <div class="mod" style="margin-bottom:14px;">
      <div class="mod-head">
        <div class="mod-title">Стенд проверки SQL-транзакций (п. 5.1 ПР 1–3)</div>
        ${canEdit() ? `<div class="nav-btns">
          <button class="btn btn-copper btn-sm" onclick="testTx('commit')">Зафиксировать COMMIT</button>
          <button class="btn btn-sky btn-sm" onclick="testTx('rollback')">Проверить откат ROLLBACK</button>
        </div>` : '<span class="tag tg-muted">Режим чтения</span>'}
      </div>
      ${appState.lastTx ? `<div class="console-box">${h(appState.lastTx.trace.join('\n'))}
---
Записей ДО: ${appState.lastTx.before} | ПОСЛЕ: ${appState.lastTx.after}
Итог: ${appState.lastTx.action === 'rollback' ? 'ROLLBACK подтверждён — состояние БД не изменилось.' : 'COMMIT подтверждён — запись зафиксирована.'}</div>`
        : '<div class="muted-sm">Запустите COMMIT или ROLLBACK для наглядной проверки транзакции в PostgreSQL.</div>'}
    </div>

    <div class="tbl-box"><table>
      <thead><tr><th>ID</th><th>Вакансия</th><th>Специалист и контакты</th><th>Совп.</th><th>Этап</th><th>Заметка</th><th></th></tr></thead>
      <tbody>
        ${appState.placements.map((p) => `
          <tr>
            <td class="mono">#${p.id}</td>
            <td><strong>${h(p.position_name)}</strong><div class="muted-sm">${h(p.opening_city)}</div></td>
            <td><strong>${h(p.full_name)}</strong><div class="mono muted-sm">${h(p.phone)} • ${h(p.email)}</div></td>
            <td class="mono" style="color:var(--copper-hi)">${p.fit_percent}%</td>
            <td>${canEdit() ? `<select onchange="chgStage(${p.id}, this.value)" style="width:auto;padding:4px 7px;font-size:12px;">${['Кандидат выбран', 'Собеседование', 'Проверка СБ', 'Оффер', 'Оформлен', 'Отказ'].map((st) => `<option ${p.pipeline_stage === st ? 'selected' : ''}>${st}</option>`).join('')}</select>` : pill(p.pipeline_stage)}</td>
            <td style="font-size:12px">${h(p.recruiter_note || '—')}</td>
            <td>${canEdit() ? `<button class="btn btn-danger btn-sm" onclick="delPlacement(${p.id})">Удалить</button>` : ''}</td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>
  `;
}
window.testTx = async (action) => { appState.lastTx = await req('/api/tx-lab', { method: 'POST', body: JSON.stringify({ action }) }); await viewPlacements(); notify('Транзакция ' + action.toUpperCase() + ' выполнена'); };
window.chgStage = async (id, stage) => { await req('/api/placements/' + id, { method: 'PUT', body: JSON.stringify({ pipeline_stage: stage, recruiter_note: 'Этап: ' + stage }) }); await loadData(); notify('Этап обновлён'); };
window.delPlacement = async (id) => { await req('/api/placements/' + id, { method: 'DELETE' }); await viewPlacements(); notify('Удалено'); };

// 6. ПЗ 4-5 ЗАЩИТА ВВОДА
async function viewGuard() {
  document.getElementById('hdr-title').textContent = '06 // Защитное программирование и локализация ошибок (ПЗ 4–5)';
  document.getElementById('hdr-sub').textContent = 'Локальные проверки входных/выходных данных и трассировка текущих переменных';
  document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-copper btn-sm" onclick="runGuardTests()">Запустить 8 диагностических тестов</button>';
  const journal = await req('/api/journal');

  document.getElementById('main-stage').innerHTML = `
    ${appState.lastDiag ? `
      <div class="mod" style="margin-bottom:14px;">
        <div class="mod-head"><div class="mod-title">Результаты прогона ПЗ 4–5</div><span class="tag tg-ok">УСПЕШНО: ${appState.lastDiag.okCount} / ${appState.lastDiag.total}</span></div>
        <div class="tbl-box"><table>
          <thead><tr><th>Сценарий</th><th>Тип</th><th>Статус</th><th>Локализованная ошибка и снимок переменных</th></tr></thead>
          <tbody>
            ${appState.lastDiag.cases.map((c) => `
              <tr>
                <td><strong>${h(c.title)}</strong></td>
                <td><span class="tag tg-sky">${h(c.kind)}</span></td>
                <td><span class="tag ${c.passed ? 'tg-ok' : 'tg-err'}">${c.passed ? 'ЛОКАЛИЗОВАНО / OK' : 'СБОЙ'}</span></td>
                <td style="font-size:12px;">
                  ${c.errors.length ? c.errors.map((e) => `<div style="color:#fca5a5;">[${h(e.code)}] <code>${h(e.field)}</code>: ${h(e.message)}</div>`).join('') : '<div style="color:#86efac;">Ошибок нет — эталонный запрос валиден.</div>'}
                  <div class="mono muted-sm" style="margin-top:3px;">vars = ${h(JSON.stringify(c.snapshot))}</div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      </div>
    ` : ''}

    <div class="mod">
      <div class="mod-head"><div class="mod-title">Журнал проверок БД (validation_journal)</div></div>
      <div class="tbl-box"><table>
        <thead><tr><th>ID</th><th>Событие</th><th>Уровень</th><th>Компонент</th><th>Описание</th><th>Снимок переменных</th></tr></thead>
        <tbody>
          ${journal.map((j) => `
            <tr>
              <td class="mono">#${j.id}</td><td>${h(j.event_type)}</td>
              <td><span class="tag ${j.level === 'ERROR' ? 'tg-err' : j.level === 'OK' ? 'tg-ok' : j.level === 'WARN' ? 'tg-copper' : 'tg-sky'}">${h(j.level)}</span></td>
              <td class="mono" style="font-size:11.5px">${h(j.component)}</td><td style="font-size:12px">${h(j.summary)}</td>
              <td class="mono muted-sm" style="max-width:240px;word-break:break-all;">${h(j.vars_snapshot)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    </div>
  `;
}
window.runGuardTests = async () => { appState.lastDiag = await req('/api/journal/diagnostics', { method: 'POST' }); await viewGuard(); notify('Тесты ПЗ 4–5 выполнены'); };

// 7. ПЗ 6-7 ОПТИМИЗАЦИЯ
async function viewPerf() {
  document.getElementById('hdr-title').textContent = '07 // Оптимизация алгоритма поиска (ПЗ 6–7)';
  document.getElementById('hdr-sub').textContent = 'Базовый O(n²) (Selection Sort) vs SpecialistBucketIndex + MergeSort O(k log k)';
  document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-copper btn-sm" onclick="runPerfBench()">Запустить бенчмарк (250 – 5 000)</button>';
  const p = appState.lastPerf;

  document.getElementById('main-stage').innerHTML = `
    <div class="g-2" style="margin-bottom:14px;">
      <div class="mod" style="border-left:3px solid var(--copper);"><div class="mod-title" style="margin-bottom:6px;">До оптимизации — Selection Sort O(n²)</div><div class="muted-sm">Полное сканирование массива specialists + сортировка выбором O(M²).</div></div>
      <div class="mod" style="border-left:3px solid var(--sky);"><div class="mod-title" style="margin-bottom:6px;">После оптимизации — Bucket Index + MergeSort</div><div class="muted-sm">Возрастные корзины (шаг 5 лет), хеш-карты города/пола/навыков и рекурсивный MergeSort O(K log K).</div></div>
    </div>

    ${p ? `
      <div class="mod" style="margin-bottom:14px;">
        <div class="mod-head"><div class="mod-title">График замера (ускорение до ×${p.summary.bestTimeGain}, операций меньше в ×${p.summary.bestOpsGain})</div><span class="tag tg-ok">ЭКВИВАЛЕНТНОСТЬ: ${p.summary.verifiedIdentical ? '100%' : 'ОШИБКА'}</span></div>
        ${(() => {
          const maxT = Math.max(0.1, ...p.trials.map((t) => Math.max(t.baseline.durationMs, t.indexed.durationMs)));
          return p.trials.map((t) => `
            <div style="margin-bottom:11px;">
              <div class="mono" style="font-size:12px;margin-bottom:4px;display:flex;justify-content:space-between;"><span>N = ${t.size} записей</span><span style="color:var(--ok)">×${t.timeGain} быстрее</span></div>
              <div class="chart-row"><span class="muted-sm">До (Selection O(n²))</span><div class="chart-track"><div class="chart-bar slow" style="width:${Math.max(3, Math.round(t.baseline.durationMs / maxT * 100))}%"></div></div><span class="mono">${t.baseline.durationMs} мс</span></div>
              <div class="chart-row"><span style="color:var(--sky)">После (Bucket+Merge)</span><div class="chart-track"><div class="chart-bar" style="width:${Math.max(2, Math.round(t.indexed.durationMs / maxT * 100))}%"></div></div><span class="mono">${t.indexed.durationMs} мс</span></div>
            </div>
          `).join('');
        })()}
      </div>

      <div class="tbl-box"><table>
        <thead><tr><th>N</th><th>Найдено</th><th>До: скан</th><th>После: скан</th><th>До: сравн.</th><th>После: сравн.</th><th>До (мс)</th><th>После (мс)</th><th>Ускорение</th></tr></thead>
        <tbody>
          ${p.trials.map((t) => `
            <tr>
              <td class="mono"><strong>${t.size}</strong></td><td class="mono">${t.matched}</td>
              <td class="mono">${t.baseline.scanned}</td><td class="mono" style="color:var(--sky)">${t.indexed.scanned}</td>
              <td class="mono">${t.baseline.comparisons.toLocaleString('ru-RU')}</td><td class="mono" style="color:var(--sky)">${t.indexed.comparisons.toLocaleString('ru-RU')}</td>
              <td class="mono">${t.baseline.durationMs}</td><td class="mono" style="color:var(--ok)">${t.indexed.durationMs}</td>
              <td><span class="tag tg-copper mono">×${t.timeGain}</span></td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    ` : '<div class="mod" style="text-align:center;padding:30px;">Нажмите «Запустить бенчмарк» для измерения производительности обоих алгоритмов.</div>'}
  `;
}
window.runPerfBench = async () => { appState.lastPerf = await req('/api/benchmark', { method: 'POST' }); await viewPerf(); notify('Бенчмарк завершён'); };

// 8. ПОДРАЗДЕЛЕНИЯ
function viewDivisions() {
  document.getElementById('hdr-title').textContent = '08 // Подразделения (divisions)';
  document.getElementById('hdr-sub').textContent = 'Связанная таблица подразделений предприятия';
  if (canEdit()) document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-copper btn-sm" onclick="openDivModal()">+ Новое подразделение</button>';
  document.getElementById('main-stage').innerHTML = `
    <div class="g-3">
      ${appState.divisions.map((d) => `
        <div class="mod">
          <div class="mod-head" style="margin-bottom:8px;"><strong>${h(d.title)}</strong><span class="tag tg-copper">${d.openings_count} вак.</span></div>
          <div class="muted-sm" style="margin-bottom:8px;">Руководитель: <strong style="color:var(--text)">${h(d.manager_name)}</strong> • ${h(d.region)}</div>
          <p class="muted-sm" style="margin:0 0 10px;">${h(d.summary)}</p>
          ${canEdit() ? `<button class="btn btn-danger btn-sm" onclick="delDiv(${d.id})">Удалить</button>` : ''}
        </div>
      `).join('')}
    </div>
  `;
}
window.openDivModal = () => {
  showModal('Новое подразделение', `
    <form id="dv-form" class="stack">
      <label class="ctrl"><span>НАЗВАНИЕ *</span><input id="dv-t" required></label>
      <label class="ctrl"><span>РУКОВОДИТЕЛЬ *</span><input id="dv-m" required></label>
      <label class="ctrl"><span>РЕГИОН *</span><input id="dv-r" value="Екатеринбург" required></label>
      <label class="ctrl"><span>ОПИСАНИЕ</span><textarea id="dv-s"></textarea></label>
      <button class="btn btn-copper" type="submit">Создать</button>
    </form>
  `);
  document.getElementById('dv-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await req('/api/divisions', { method: 'POST', body: JSON.stringify({ title: document.getElementById('dv-t').value, manager_name: document.getElementById('dv-m').value, region: document.getElementById('dv-r').value, summary: document.getElementById('dv-s').value }) });
      await loadData(); hideModal(); viewDivisions(); notify('Добавлено');
    } catch (err) { notify(err.message, true); }
  };
};
window.delDiv = async (id) => { try { await req('/api/divisions/' + id, { method: 'DELETE' }); await loadData(); viewDivisions(); notify('Удалено'); } catch (err) { notify(err.message, true); } };

// 9. ОПЕРАТОРЫ БД
async function viewAccounts() {
  document.getElementById('hdr-title').textContent = '09 // Операторы БД (accounts)';
  document.getElementById('hdr-sub').textContent = 'Управление учётными записями системы';
  const rows = await req('/api/accounts');
  document.getElementById('main-stage').innerHTML = `
    <div class="tbl-box"><table>
      <thead><tr><th>ID</th><th>Логин</th><th>ФИО</th><th>Роль</th><th></th></tr></thead>
      <tbody>
        ${rows.map((a) => `
          <tr>
            <td class="mono">#${a.id}</td><td class="mono"><strong>${h(a.login)}</strong></td><td>${h(a.display_name)}</td>
            <td><span class="tag tg-sky">${h(ROLES[a.access_role] || a.access_role)}</span></td>
            <td>${a.id !== appState.account.id ? `<button class="btn btn-danger btn-sm" onclick="delAcc(${a.id})">Удалить</button>` : '<span class="muted-sm">Текущий</span>'}</td>
          </tr>
        `).join('')}
      </tbody>
    </table></div>
  `;
}
window.delAcc = async (id) => { await req('/api/accounts/' + id, { method: 'DELETE' }); await viewAccounts(); notify('Удалено'); };

initSession();
