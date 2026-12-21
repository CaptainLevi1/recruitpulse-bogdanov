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
  searchViewMode: 'cards',
  lastSearch: null,
  lastTx: null,
  lastDiag: null,
  lastPerf: null
};

const ROLES = { admin: 'Администратор', recruiter: 'Рекрутер', viewer: 'Наблюдатель' };

function h(val) {
  return String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function rub(n) { return Number(n || 0).toLocaleString('ru-RU') + ' ₽'; }
function canEdit() { return appState.account && appState.account.access_role !== 'viewer'; }

function notify(text, err = false) {
  const box = document.getElementById('toasts');
  const div = document.createElement('div');
  div.className = 'toast-item' + (err ? ' err' : '');
  div.textContent = text;
  box.appendChild(div);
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
    'Открыта': 'tag-green', 'Срочная': 'tag-amber', 'На паузе': 'tag-gray', 'Закрыта': 'tag-rose',
    'Свободен': 'tag-green', 'На рассмотрении': 'tag-violet', 'Предложение': 'tag-amber', 'Принят': 'tag-green', 'Архив': 'tag-gray',
    'Кандидат выбран': 'tag-violet', 'Собеседование': 'tag-amber', 'Проверка СБ': 'tag-violet', 'Оффер': 'tag-amber', 'Оформлен': 'tag-green', 'Отказ': 'tag-rose'
  }[status] || 'tag-gray';
  return '<span class="tag ' + cls + '">' + h(status) + '</span>';
}

function showModal(title, html) {
  const wrap = document.getElementById('modal-wrap');
  wrap.innerHTML = '<div class="modal-card"><div class="modal-top"><h3>' + h(title) + '</h3><button class="modal-x" id="m-close">&times;</button></div>' + html + '</div>';
  wrap.hidden = false;
  document.getElementById('m-close').onclick = hideModal;
  wrap.onclick = (e) => { if (e.target === wrap) hideModal(); };
}
function hideModal() { const w = document.getElementById('modal-wrap'); w.hidden = true; w.innerHTML = ''; }

// Auth events
document.querySelectorAll('[data-auth]').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-auth]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    document.getElementById('form-login').hidden = b.dataset.auth !== 'login';
    document.getElementById('form-reg').hidden = b.dataset.auth !== 'register';
  });
});

document.querySelectorAll('.q-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.getElementById('in-login').value = chip.dataset.l;
    document.getElementById('in-pass').value = chip.dataset.p;
    document.getElementById('form-login').requestSubmit();
  });
});

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('err-login');
  errEl.hidden = true;
  try {
    const res = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ login: document.getElementById('in-login').value, password: document.getElementById('in-pass').value })
    });
    appState.token = res.token;
    localStorage.setItem('rp_token', res.token);
    await initSession();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

document.getElementById('form-reg').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('err-reg');
  errEl.hidden = true;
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
    appState.token = res.token;
    localStorage.setItem('rp_token', res.token);
    notify('Учётная запись создана');
    await initSession();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

document.getElementById('btn-logout').addEventListener('click', () => {
  appState.token = '';
  localStorage.removeItem('rp_token');
  document.getElementById('workspace').hidden = true;
  document.getElementById('auth-gate').hidden = false;
});

document.querySelectorAll('#side-nav .side-item').forEach((btn) => {
  btn.addEventListener('click', () => goTab(btn.dataset.tab));
});

async function loadData() {
  const [divisions, openings, specialists, placements] = await Promise.all([
    req('/api/divisions'),
    req('/api/openings'),
    req('/api/specialists'),
    req('/api/placements')
  ]);
  appState.divisions = divisions;
  appState.openings = openings;
  appState.specialists = specialists;
  appState.placements = placements;
  appState.openCursor = Math.min(appState.openCursor, Math.max(0, openings.length - 1));
  appState.specCursor = Math.min(appState.specCursor, Math.max(0, specialists.length - 1));
}

async function initSession() {
  if (!appState.token) return;
  try {
    const me = await req('/api/auth/me');
    appState.account = me.account;
    appState.dbLabel = me.dbLabel;
    document.getElementById('auth-gate').hidden = true;
    document.getElementById('workspace').hidden = false;
    document.getElementById('acc-name').textContent = me.account.display_name;
    document.getElementById('acc-role').textContent = ROLES[me.account.access_role] || me.account.access_role;
    document.getElementById('acc-avatar').textContent = (me.account.display_name || 'П')[0].toUpperCase();
    document.getElementById('side-db-pill').textContent = me.dbLabel;
    document.getElementById('foot-db').textContent = me.dbLabel;
    document.getElementById('nav-accounts').hidden = me.account.access_role !== 'admin';
    await loadData();
    await goTab('overview');
  } catch (_) {
    appState.token = '';
    localStorage.removeItem('rp_token');
  }
}

async function goTab(tab) {
  appState.tab = tab;
  document.querySelectorAll('#side-nav .side-item').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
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

// 1. СВОДКА
async function viewOverview() {
  document.getElementById('hdr-title').textContent = 'Сводка по кадровой БД «СпецПодбор»';
  document.getElementById('hdr-sub').textContent = 'Производственно-технический и коммерческий подбор персонала • ПР 1–7';
  const d = await req('/api/summary');
  const maxDiv = Math.max(1, ...d.byDivision.map((x) => x.count));
  const maxCity = Math.max(1, ...d.byCity.map((x) => x.count));

  document.getElementById('hdr-actions').innerHTML = `
    <button class="btn btn-amber" onclick="goTab('search')">Подбор специалиста</button>
    <button class="btn btn-violet" onclick="goTab('perf')">Бенчмарк ПЗ 6–7</button>
  `;

  document.getElementById('main-stage').innerHTML = `
    <div class="stat-grid">
      <div class="stat-card"><div class="stat-label">Открытые вакансии</div><div class="stat-num">${d.kpi.openingsTotal}</div><div class="stat-sub">Срочных: ${d.kpi.urgentOpenings}</div></div>
      <div class="stat-card"><div class="stat-label">База специалистов</div><div class="stat-num">${d.kpi.specialistsTotal}</div><div class="stat-sub">Свободны сейчас: ${d.kpi.freeSpecialists}</div></div>
      <div class="stat-card"><div class="stat-label">Подборы и интервью</div><div class="stat-num">${d.kpi.placementsTotal}</div><div class="stat-sub">Подразделений: ${d.kpi.divisionsTotal}</div></div>
      <div class="stat-card"><div class="stat-label">Средний оклад</div><div class="stat-num">${rub(d.kpi.avgPay)}</div><div class="stat-sub">СУБД: ${h(d.dbEngine.toUpperCase())}</div></div>
    </div>

    <div class="cols-2" style="margin-bottom:18px;">
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Вакансии по подразделениям</div></div>
        ${d.byDivision.map((x) => `
          <div class="chart-row">
            <span>${h(x.title)}</span>
            <div class="chart-track"><div class="chart-bar" style="width:${Math.round((x.count / maxDiv) * 100)}%"></div></div>
            <strong class="mono">${x.count} шт.</strong>
          </div>
        `).join('')}
      </div>
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Специалисты по городам УрФО</div></div>
        ${d.byCity.map((x) => `
          <div class="chart-row">
            <span>${h(x.city)}</span>
            <div class="chart-track"><div class="chart-bar" style="width:${Math.round((x.count / maxCity) * 100)}%"></div></div>
            <strong class="mono">${x.count} чел.</strong>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="cols-2">
      <div class="panel">
        <div class="panel-head"><div class="panel-title">Актуальные направления</div><button class="btn btn-outline btn-sm" onclick="goTab('placements')">Открыть все →</button></div>
        <div class="tbl-box">
          <table>
            <thead><tr><th>Специалист</th><th>Должность</th><th>Совп.</th><th>Этап</th></tr></thead>
            <tbody>
              ${d.recentPlacements.map((p) => `
                <tr>
                  <td><strong>${h(p.full_name)}</strong><div class="muted" style="font-size:11px">${h(p.profession)}</div></td>
                  <td>${h(p.position_name)}</td>
                  <td class="mono" style="color:var(--amber-2)">${p.fit_percent}%</td>
                  <td>${pill(p.pipeline_stage)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><div class="panel-title">События журнала проверок (ПЗ 4–5)</div><button class="btn btn-outline btn-sm" onclick="goTab('guard')">Журнал →</button></div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${d.recentJournal.map((j) => `
            <div style="padding:10px 12px;border-radius:10px;background:rgba(8,9,20,0.72);border:1px solid rgba(152,160,194,0.12);font-size:12px;">
              <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
                <span class="tag ${j.level === 'ERROR' ? 'tag-rose' : j.level === 'OK' ? 'tag-green' : j.level === 'WARN' ? 'tag-amber' : 'tag-violet'}">${h(j.event_type)}</span>
                <span class="mono muted">${h(j.component)}</span>
              </div>
              <div>${h(j.summary)}</div>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;
}

// 2. МНОГОКРИТЕРИАЛЬНЫЙ ПОДБОР СПЕЦИАЛИСТОВ (ПР 1-3 + ПЗ 4-5 + ПЗ 6-7)
async function viewSearch(presetOpeningId = null) {
  document.getElementById('hdr-title').textContent = 'Многокритериальный подбор специалистов';
  document.getElementById('hdr-sub').textContent = 'Внесите параметры поиска в поля таблицы БД (заполнять все поля не обязательно)';

  const cities = [...new Set(appState.specialists.map((s) => s.city))].sort();
  document.getElementById('main-stage').innerHTML = `
    <div class="panel" style="margin-bottom:18px;">
      <div class="panel-head">
        <div class="panel-title">Конструктор критериев поиска по банку данных</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <select id="s-opening" style="width:auto;min-width:290px;">
            <option value="">— Загрузить параметры из вакансии —</option>
            ${appState.openings.map((o) => `<option value="${o.id}">${h(o.position_name)} (${h(o.city)})</option>`).join('')}
          </select>
          <button class="btn btn-outline btn-sm" type="button" id="s-clear">Очистить</button>
        </div>
      </div>

      <form id="search-form">
        <div class="cols-4" style="margin-bottom:12px;">
          <label class="inp-group"><span>Профессия / ключевое слово</span><input id="s-query" placeholder="Механик, логист, КИПиА..."></label>
          <label class="inp-group"><span>Возраст от</span><input id="s-age-from" type="number" placeholder="Любой"></label>
          <label class="inp-group"><span>Возраст до</span><input id="s-age-to" type="number" placeholder="Любой"></label>
          <label class="inp-group"><span>Пол</span>
            <select id="s-gender"><option value="">Любой</option><option>Мужской</option><option>Женский</option></select>
          </label>
        </div>
        <div class="cols-4" style="margin-bottom:12px;">
          <label class="inp-group"><span>Минимальный стаж (лет)</span><input id="s-years" type="number" placeholder="0"></label>
          <label class="inp-group"><span>Максимальный оклад (₽)</span><input id="s-pay" type="number" placeholder="Например: 150000"></label>
          <label class="inp-group"><span>Образование (не ниже)</span>
            <select id="s-edu">
              <option value="">Любое</option>
              <option>Среднее специальное</option>
              <option>Неполное высшее</option>
              <option>Высшее</option>
            </select>
          </label>
          <label class="inp-group"><span>Город</span>
            <input id="s-city" list="rp-cities" placeholder="Все города">
            <datalist id="rp-cities">${cities.map((c) => `<option value="${h(c)}">`).join('')}</datalist>
          </label>
        </div>
        <div class="cols-2" style="align-items:end;margin-bottom:10px;">
          <label class="inp-group"><span>Требуемые компетенции (через запятую)</span><input id="s-skills" placeholder="Диагностика, 1С, WMS, AutoCAD..."></label>
          <div style="display:flex;gap:10px;align-items:end;flex-wrap:wrap;">
            <label class="inp-group" style="flex:1;min-width:220px;"><span>Алгоритм поиска (ПЗ 6–7)</span>
              <select id="s-mode">
                <option value="indexed">Оптимизированный (Бакет-индекс + MergeSort O(k log k))</option>
                <option value="baseline">Базовый (Перебор + Selection Sort O(n²))</option>
              </select>
            </label>
            <button class="btn btn-amber" type="submit" style="height:42px;">Подобрать специалистов</button>
          </div>
        </div>
        <div id="s-err" class="err-box" hidden></div>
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

  document.getElementById('s-opening').addEventListener('change', (e) => {
    applyOpening(e.target.value);
    if (e.target.value) executeSearch();
  });
  document.getElementById('s-clear').addEventListener('click', () => {
    document.getElementById('search-form').reset();
    document.getElementById('s-opening').value = '';
    executeSearch();
  });
  document.getElementById('search-form').addEventListener('submit', (e) => { e.preventDefault(); executeSearch(); });

  if (presetOpeningId) {
    document.getElementById('s-opening').value = presetOpeningId;
    applyOpening(presetOpeningId);
  }
  await executeSearch();
}

async function executeSearch() {
  const errEl = document.getElementById('s-err');
  errEl.hidden = true;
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
  } catch (err) {
    errEl.innerHTML = '<strong>ПЗ 4–5 — Ошибка ввода локализована:</strong> ' + h(err.message);
    errEl.hidden = false;
  }
}

window.setSearchView = (mode) => { appState.searchViewMode = mode; paintSearchResults(); };

function paintSearchResults() {
  const res = appState.lastSearch;
  if (!res) return;
  const presetId = document.getElementById('s-opening')?.value || '';
  const m = res.metrics;
  const target = document.getElementById('search-results');

  const headerBar = `
    <div class="panel" style="padding:14px 18px;margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div>
          <span class="tag ${res.mode === 'indexed' ? 'tag-green' : 'tag-amber'}">${h(res.modeLabel)}</span>
          <span class="tag tag-violet" style="margin-left:6px;">Контракт вывода ПЗ 4–5: OK</span>
        </div>
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          <span class="mono" style="font-size:12px;color:var(--amber-2);">Найдено: <strong>${m.matched}</strong>/${m.total} • Просмотрено: ${m.scanned} • Сравнений: ${m.comparisons} • ${m.durationMs} мс</span>
          <div style="display:flex;gap:5px;">
            <button class="btn btn-sm ${appState.searchViewMode === 'cards' ? 'btn-amber' : 'btn-outline'}" onclick="setSearchView('cards')">Карточки</button>
            <button class="btn btn-sm ${appState.searchViewMode === 'table' ? 'btn-amber' : 'btn-outline'}" onclick="setSearchView('table')">Таблица</button>
          </div>
        </div>
      </div>
    </div>
  `;

  if (res.items.length === 0) {
    target.innerHTML = headerBar + '<div class="panel" style="text-align:center;padding:34px;"><h3>Специалисты по заданным условиям не найдены</h3><p class="muted">Смягчите часть параметров фильтра — заполнять все поля не требуется.</p></div>';
    return;
  }

  if (appState.searchViewMode === 'table') {
    target.innerHTML = headerBar + `
      <div class="panel"><div class="tbl-box"><table>
        <thead><tr><th>ФИО и профиль</th><th>Возраст / Пол</th><th>Стаж</th><th>Город</th><th>Оклад</th><th>Контакты</th><th>Совп.</th><th></th></tr></thead>
        <tbody>
          ${res.items.map((s) => `
            <tr>
              <td><strong>${h(s.full_name)}</strong><div class="muted" style="font-size:11px">${h(s.profession)}</div></td>
              <td>${s.age} л., ${h(s.gender)}</td>
              <td>${s.work_years} г.</td>
              <td>${h(s.city)}</td>
              <td class="mono">${rub(s.desired_pay)}</td>
              <td class="mono" style="font-size:11px">${h(s.phone)}<br>${h(s.email)}</td>
              <td><span class="tag tag-amber mono">${s.fitPercent}%</span></td>
              <td>${canEdit() ? `<button class="btn btn-violet btn-sm" onclick="openPlaceModal(${s.id}, ${s.fitPercent}, '${h(presetId)}')">Направить</button>` : ''}</td>
            </tr>
          `).join('')}
        </tbody>
      </table></div></div>
    `;
    return;
  }

  target.innerHTML = headerBar + `
    <div class="spec-cards">
      ${res.items.map((s) => `
        <div class="spec-card">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
            <div><h3 style="font-size:16px;">${h(s.full_name)}</h3><div class="muted" style="font-size:13px;">${h(s.profession)} • ${h(s.city)}</div></div>
            <span class="tag tag-amber mono">${s.fitPercent}%</span>
          </div>
          <div class="meter"><div class="meter-fill" style="width:${s.fitPercent}%"></div></div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            <span class="tag tag-gray">${s.age} лет • ${h(s.gender)}</span>
            <span class="tag tag-gray">Стаж ${s.work_years} г.</span>
            <span class="tag tag-violet">${rub(s.desired_pay)}</span>
            ${pill(s.availability)}
          </div>
          <div style="font-size:12px;color:var(--muted);">
            <strong>Образование:</strong> ${h(s.education)}<br>
            <strong>О специалисте:</strong> ${h(s.about || '—')}
          </div>
          <div class="chips">${String(s.competencies || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip">${h(x)}</span>`).join('')}</div>
          <div class="contacts-panel">
            <div><strong>Телефон:</strong> <span class="mono">${h(s.phone)}</span></div>
            <div><strong>E-mail:</strong> <span class="mono">${h(s.email)}</span></div>
            ${s.messenger ? `<div><strong>Мессенджер:</strong> <span class="mono" style="color:var(--amber-2)">${h(s.messenger)}</span></div>` : ''}
          </div>
          ${canEdit() ? `<button class="btn btn-violet btn-sm" onclick="openPlaceModal(${s.id}, ${s.fitPercent}, '${h(presetId)}')">Направить на вакансию (COMMIT)</button>` : ''}
        </div>
      `).join('')}
    </div>
  `;
}

window.openPlaceModal = (specId, fit, presetOpenId) => {
  const sp = appState.specialists.find((x) => x.id === specId);
  showModal('Закрепление специалиста за вакансией (SQL-транзакция)', `
    <form id="pl-form" class="v-form">
      <div class="muted">Специалист: <strong style="color:var(--text)">${h(sp?.full_name)}</strong> (${fit}%)</div>
      <label class="inp-group"><span>Вакансия</span>
        <select id="pl-open">${appState.openings.map((o) => `<option value="${o.id}" ${String(o.id) === String(presetOpenId) ? 'selected' : ''}>${h(o.position_name)} (${h(o.city)})</option>`).join('')}</select>
      </label>
      <label class="inp-group"><span>Этап подбора</span>
        <select id="pl-stage"><option>Кандидат выбран</option><option>Собеседование</option><option>Проверка СБ</option><option>Оффер</option></select>
      </label>
      <label class="inp-group"><span>Заметка рекрутера</span><textarea id="pl-note" placeholder="Рекомендован по результатам подбора..."></textarea></label>
      <button class="btn btn-amber" type="submit">Сохранить (COMMIT)</button>
    </form>
  `);
  document.getElementById('pl-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await req('/api/placements', {
        method: 'POST',
        body: JSON.stringify({
          opening_id: Number(document.getElementById('pl-open').value),
          specialist_id: specId,
          fit_percent: fit,
          pipeline_stage: document.getElementById('pl-stage').value,
          recruiter_note: document.getElementById('pl-note').value
        })
      });
      await loadData();
      hideModal();
      notify('Специалист закреплён за вакансией (COMMIT)');
    } catch (err) {
      notify(err.message, true);
    }
  };
};

// 3. ВАКАНСИИ (CRUD + НАВИГАТОР БД)
function viewOpenings() {
  document.getElementById('hdr-title').textContent = 'Реестр вакансий';
  document.getElementById('hdr-sub').textContent = 'Добавление, редактирование, удаление и навигация по таблице job_openings';
  if (canEdit()) document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-amber" onclick="openOpeningModal()">+ Новая вакансия</button>';

  const list = appState.openings;
  const cur = list[appState.openCursor] || null;

  document.getElementById('main-stage').innerHTML = `
    <div class="nav-strip">
      <div class="nav-btns">
        <button class="btn btn-outline btn-sm" onclick="moveOpen('first')">|&lt; Первая</button>
        <button class="btn btn-outline btn-sm" onclick="moveOpen('prev')">&lt; Пред.</button>
        <span class="nav-counter">Запись ${list.length ? appState.openCursor + 1 : 0} / ${list.length}</span>
        <button class="btn btn-outline btn-sm" onclick="moveOpen('next')">След. &gt;</button>
        <button class="btn btn-outline btn-sm" onclick="moveOpen('last')">Последняя &gt;|</button>
      </div>
      ${cur ? `
        <div class="nav-btns">
          <button class="btn btn-violet btn-sm" onclick="searchForOpening(${cur.id})">Подобрать персонал</button>
          ${canEdit() ? `<button class="btn btn-outline btn-sm" onclick="openOpeningModal(${cur.id})">Изменить</button><button class="btn btn-danger btn-sm" onclick="delOpening(${cur.id})">Удалить</button>` : ''}
        </div>
      ` : ''}
    </div>

    ${cur ? `
      <div class="focus-card">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
          <div><h3>#${cur.id} — ${h(cur.position_name)}</h3><div class="muted" style="font-size:13px;">${h(cur.division_title)} • ${h(cur.city)}</div></div>
          ${pill(cur.state)}
        </div>
        <div style="font-size:13px;margin-bottom:6px;">Возраст: <strong>${cur.age_from}–${cur.age_to}</strong> • Пол: <strong>${h(cur.gender_pref)}</strong> • Стаж ≥ <strong>${cur.exp_min} г.</strong> • Оклад: <strong>${rub(cur.pay_min)} – ${rub(cur.pay_max)}</strong></div>
        <div class="muted" style="font-size:13px;">${h(cur.details)}</div>
        <div class="chips">${String(cur.key_skills || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip">${h(x)}</span>`).join('')}</div>
      </div>
    ` : ''}

    <div class="panel"><div class="tbl-box"><table>
      <thead><tr><th>ID</th><th>Должность</th><th>Подразделение</th><th>Параметры</th><th>Оклад</th><th>Статус</th><th></th></tr></thead>
      <tbody>
        ${list.map((o, i) => `
          <tr class="${i === appState.openCursor ? 'active-row' : ''}" onclick="setOpenCursor(${i})" style="cursor:pointer;">
            <td class="mono">#${o.id}</td>
            <td><strong>${h(o.position_name)}</strong><div class="muted" style="font-size:11px">${h(o.city)}</div></td>
            <td>${h(o.division_title)}</td>
            <td style="font-size:12px">${o.age_from}–${o.age_to} л., стаж ≥ ${o.exp_min} г., ${h(o.gender_pref)}</td>
            <td class="mono" style="font-size:12px">${rub(o.pay_min)} – ${rub(o.pay_max)}</td>
            <td>${pill(o.state)}</td>
            <td onclick="event.stopPropagation();"><button class="btn btn-violet btn-sm" onclick="searchForOpening(${o.id})">Подбор</button></td>
          </tr>
        `).join('')}
      </tbody>
    </table></div></div>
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
  document.querySelectorAll('#side-nav .side-item').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'search'));
  await viewSearch(id);
};

window.openOpeningModal = (id = null) => {
  const o = id ? appState.openings.find((x) => x.id === id) : null;
  showModal(o ? 'Изменение вакансии #' + o.id : 'Добавление вакансии', `
    <form id="op-form" class="v-form">
      <label class="inp-group"><span>Должность *</span><input id="of-name" value="${h(o?.position_name || '')}" required></label>
      <div class="cols-2">
        <label class="inp-group"><span>Подразделение *</span>
          <select id="of-div">${appState.divisions.map((d) => `<option value="${d.id}" ${Number(o?.division_id) === Number(d.id) ? 'selected' : ''}>${h(d.title)}</option>`).join('')}</select>
        </label>
        <label class="inp-group"><span>Город</span><input id="of-city" value="${h(o?.city || 'Екатеринбург')}"></label>
      </div>
      <div class="cols-4">
        <label class="inp-group"><span>Возраст от</span><input id="of-a1" type="number" value="${o?.age_from ?? 22}"></label>
        <label class="inp-group"><span>Возраст до</span><input id="of-a2" type="number" value="${o?.age_to ?? 50}"></label>
        <label class="inp-group"><span>Пол</span><select id="of-g">${['Любой', 'Мужской', 'Женский'].map((g) => `<option ${o?.gender_pref === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
        <label class="inp-group"><span>Стаж от</span><input id="of-exp" type="number" value="${o?.exp_min ?? 2}"></label>
      </div>
      <div class="cols-3">
        <label class="inp-group"><span>Оклад от (₽)</span><input id="of-p1" type="number" value="${o?.pay_min ?? 80000}"></label>
        <label class="inp-group"><span>Оклад до (₽)</span><input id="of-p2" type="number" value="${o?.pay_max ?? 140000}"></label>
        <label class="inp-group"><span>Статус</span><select id="of-st">${['Открыта', 'Срочная', 'На паузе', 'Закрыта'].map((s) => `<option ${o?.state === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      </div>
      <div class="cols-2">
        <label class="inp-group"><span>Образование</span><select id="of-edu">${['Любое', 'Среднее специальное', 'Неполное высшее', 'Высшее'].map((e) => `<option ${o?.education_req === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
        <label class="inp-group"><span>Компетенции</span><input id="of-sk" value="${h(o?.key_skills || '')}"></label>
      </div>
      <label class="inp-group"><span>Описание</span><textarea id="of-det">${h(o?.details || '')}</textarea></label>
      <div id="of-err" class="err-box" hidden></div>
      <button class="btn btn-amber" type="submit">${o ? 'Сохранить' : 'Создать вакансию'}</button>
    </form>
  `);
  document.getElementById('op-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('of-err'); errEl.hidden = true;
    const body = {
      position_name: document.getElementById('of-name').value,
      division_id: Number(document.getElementById('of-div').value),
      city: document.getElementById('of-city').value,
      age_from: Number(document.getElementById('of-a1').value),
      age_to: Number(document.getElementById('of-a2').value),
      gender_pref: document.getElementById('of-g').value,
      exp_min: Number(document.getElementById('of-exp').value),
      pay_min: Number(document.getElementById('of-p1').value),
      pay_max: Number(document.getElementById('of-p2').value),
      state: document.getElementById('of-st').value,
      education_req: document.getElementById('of-edu').value,
      key_skills: document.getElementById('of-sk').value,
      details: document.getElementById('of-det').value
    };
    try {
      if (o) await req('/api/openings/' + o.id, { method: 'PUT', body: JSON.stringify(body) });
      else await req('/api/openings', { method: 'POST', body: JSON.stringify(body) });
      await loadData(); hideModal(); viewOpenings();
      notify(o ? 'Вакансия обновлена' : 'Вакансия добавлена');
    } catch (err) { errEl.textContent = err.message; errEl.hidden = false; }
  };
};

window.delOpening = async (id) => {
  if (!confirm('Удалить вакансию #' + id + '?')) return;
  await req('/api/openings/' + id, { method: 'DELETE' });
  await loadData(); viewOpenings(); notify('Вакансия удалена');
};

// 4. БАЗА СПЕЦИАЛИСТОВ (CRUD + НАВИГАТОР БД)
function viewSpecialists() {
  document.getElementById('hdr-title').textContent = 'База специалистов';
  document.getElementById('hdr-sub').textContent = 'Таблица specialists: анкеты, компетенции, ожидания и контактные данные';
  if (canEdit()) document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-amber" onclick="openSpecModal()">+ Добавить специалиста</button>';

  const list = appState.specialists;
  const cur = list[appState.specCursor] || null;

  document.getElementById('main-stage').innerHTML = `
    <div class="nav-strip">
      <div class="nav-btns">
        <button class="btn btn-outline btn-sm" onclick="moveSpec('first')">|&lt; Первая</button>
        <button class="btn btn-outline btn-sm" onclick="moveSpec('prev')">&lt; Пред.</button>
        <span class="nav-counter">Запись ${list.length ? appState.specCursor + 1 : 0} / ${list.length}</span>
        <button class="btn btn-outline btn-sm" onclick="moveSpec('next')">След. &gt;</button>
        <button class="btn btn-outline btn-sm" onclick="moveSpec('last')">Последняя &gt;|</button>
      </div>
      ${cur && canEdit() ? `
        <div class="nav-btns">
          <button class="btn btn-violet btn-sm" onclick="openPlaceModal(${cur.id}, 85, '')">Направить на вакансию</button>
          <button class="btn btn-outline btn-sm" onclick="openSpecModal(${cur.id})">Изменить</button>
          <button class="btn btn-danger btn-sm" onclick="delSpec(${cur.id})">Удалить</button>
        </div>
      ` : ''}
    </div>

    ${cur ? `
      <div class="focus-card">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
          <div><h3>#${cur.id} — ${h(cur.full_name)}</h3><div class="muted" style="font-size:13px;">${h(cur.profession)} • ${cur.age} л. (${h(cur.gender)}) • Стаж ${cur.work_years} г. • ${h(cur.city)}</div></div>
          ${pill(cur.availability)}
        </div>
        <div style="font-size:13px;margin-bottom:6px;"><strong>Контакты:</strong> <span class="mono">${h(cur.phone)}</span> • <span class="mono">${h(cur.email)}</span> • <strong>Оклад:</strong> ${rub(cur.desired_pay)}</div>
        <div class="muted" style="font-size:13px;">${h(cur.about)}</div>
        <div class="chips">${String(cur.competencies || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => `<span class="chip">${h(x)}</span>`).join('')}</div>
      </div>
    ` : ''}

    <div class="panel"><div class="tbl-box"><table>
      <thead><tr><th>ID</th><th>ФИО и профессия</th><th>Возраст / Пол</th><th>Стаж</th><th>Город</th><th>Оклад</th><th>Контакты</th><th>Статус</th></tr></thead>
      <tbody>
        ${list.map((s, i) => `
          <tr class="${i === appState.specCursor ? 'active-row' : ''}" onclick="setSpecCursor(${i})" style="cursor:pointer;">
            <td class="mono">#${s.id}</td>
            <td><strong>${h(s.full_name)}</strong><div class="muted" style="font-size:11px">${h(s.profession)}</div></td>
            <td>${s.age} л., ${h(s.gender)}</td>
            <td>${s.work_years} г.</td>
            <td>${h(s.city)}</td>
            <td class="mono">${rub(s.desired_pay)}</td>
            <td class="mono" style="font-size:11px">${h(s.phone)}<br>${h(s.email)}</td>
            <td>${pill(s.availability)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table></div></div>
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
  showModal(s ? 'Редактирование анкеты #' + s.id : 'Новый специалист', `
    <form id="sp-form" class="v-form">
      <div class="cols-2">
        <label class="inp-group"><span>ФИО *</span><input id="sf-name" value="${h(s?.full_name || '')}" required></label>
        <label class="inp-group"><span>Профессия *</span><input id="sf-prof" value="${h(s?.profession || '')}" required></label>
      </div>
      <div class="cols-4">
        <label class="inp-group"><span>Возраст *</span><input id="sf-age" type="number" value="${s?.age ?? 28}" required></label>
        <label class="inp-group"><span>Пол *</span><select id="sf-g"><option ${s?.gender === 'Мужской' ? 'selected' : ''}>Мужской</option><option ${s?.gender === 'Женский' ? 'selected' : ''}>Женский</option></select></label>
        <label class="inp-group"><span>Стаж (лет) *</span><input id="sf-y" type="number" value="${s?.work_years ?? 3}" required></label>
        <label class="inp-group"><span>Оклад (₽) *</span><input id="sf-pay" type="number" value="${s?.desired_pay ?? 110000}" required></label>
      </div>
      <div class="cols-3">
        <label class="inp-group"><span>Образование *</span><select id="sf-edu">${['Среднее специальное', 'Неполное высшее', 'Высшее'].map((e) => `<option ${s?.education === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
        <label class="inp-group"><span>Город *</span><input id="sf-city" value="${h(s?.city || 'Екатеринбург')}" required></label>
        <label class="inp-group"><span>Статус</span><select id="sf-av">${['Свободен', 'На рассмотрении', 'Предложение', 'Принят', 'Архив'].map((a) => `<option ${s?.availability === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      </div>
      <div class="cols-3">
        <label class="inp-group"><span>Телефон *</span><input id="sf-ph" value="${h(s?.phone || '+7 (912) 000-00-00')}" required></label>
        <label class="inp-group"><span>E-mail *</span><input id="sf-em" value="${h(s?.email || '')}" required></label>
        <label class="inp-group"><span>Мессенджер</span><input id="sf-ms" value="${h(s?.messenger || '')}" placeholder="@handle"></label>
      </div>
      <label class="inp-group"><span>Компетенции (через запятую)</span><input id="sf-cm" value="${h(s?.competencies || '')}"></label>
      <label class="inp-group"><span>Дополнительные сведения</span><textarea id="sf-ab">${h(s?.about || '')}</textarea></label>
      <div id="sf-err" class="err-box" hidden></div>
      <button class="btn btn-amber" type="submit">${s ? 'Сохранить' : 'Добавить в БД'}</button>
    </form>
  `);
  document.getElementById('sp-form').onsubmit = async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('sf-err'); errEl.hidden = true;
    const body = {
      full_name: document.getElementById('sf-name').value,
      profession: document.getElementById('sf-prof').value,
      age: Number(document.getElementById('sf-age').value),
      gender: document.getElementById('sf-g').value,
      work_years: Number(document.getElementById('sf-y').value),
      desired_pay: Number(document.getElementById('sf-pay').value),
      education: document.getElementById('sf-edu').value,
      city: document.getElementById('sf-city').value,
      availability: document.getElementById('sf-av').value,
      phone: document.getElementById('sf-ph').value,
      email: document.getElementById('sf-em').value,
      messenger: document.getElementById('sf-ms').value,
      competencies: document.getElementById('sf-cm').value,
      about: document.getElementById('sf-ab').value
    };
    try {
      if (s) await req('/api/specialists/' + s.id, { method: 'PUT', body: JSON.stringify(body) });
      else await req('/api/specialists', { method: 'POST', body: JSON.stringify(body) });
      await loadData(); hideModal(); viewSpecialists();
      notify(s ? 'Анкета обновлена' : 'Специалист добавлен');
    } catch (err) { errEl.textContent = err.message; errEl.hidden = false; }
  };
};

window.delSpec = async (id) => {
  if (!confirm('Удалить специалиста #' + id + '?')) return;
  await req('/api/specialists/' + id, { method: 'DELETE' });
  await loadData(); viewSpecialists(); notify('Запись удалена');
};

// 5. НАПРАВЛЕНИЯ И SQL-ТРАНЗАКЦИИ (ПР 1-3)
async function viewPlacements() {
  document.getElementById('hdr-title').textContent = 'Направления и транзакции SQL (Commit / Rollback)';
  document.getElementById('hdr-sub').textContent = 'Связь таблиц job_openings ↔ specialists и проверка атомарности транзакций';
  await loadData();

  document.getElementById('main-stage').innerHTML = `
    <div class="panel" style="margin-bottom:18px;">
      <div class="panel-head">
        <div>
          <div class="panel-title">Стенд проверки транзакций БД (п. 5.1 ПР 1–3)</div>
          <div class="muted" style="font-size:12px;">Фиксация изменений командой COMMIT или возврат в исходное состояние командой ROLLBACK</div>
        </div>
        ${canEdit() ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-amber btn-sm" onclick="testTx('commit')">Зафиксировать COMMIT</button>
            <button class="btn btn-violet btn-sm" onclick="testTx('rollback')">Проверить откат ROLLBACK</button>
          </div>
        ` : '<span class="tag tag-gray">Только для редакторов</span>'}
      </div>
      ${appState.lastTx ? `
        <div class="console-box">${h(appState.lastTx.trace.join('\n'))}
---
Записей в validation_journal ДО: ${appState.lastTx.before} | ПОСЛЕ: ${appState.lastTx.after}
Результат: ${appState.lastTx.action === 'rollback'
  ? (appState.lastTx.unchanged ? 'ROLLBACK подтверждён — база осталась в исходном состоянии!' : 'Ошибка')
  : 'COMMIT подтверждён — изменения сохранены в БД!'}</div>
      ` : '<div class="muted" style="font-size:13px;">Запустите COMMIT или ROLLBACK, чтобы проследить выполнение SQL-транзакции.</div>'}
    </div>

    <div class="panel">
      <div class="panel-head"><div class="panel-title">Таблица направлений (placements)</div></div>
      <div class="tbl-box"><table>
        <thead><tr><th>ID</th><th>Вакансия</th><th>Специалист и контакты</th><th>Совп.</th><th>Этап</th><th>Заметка</th><th></th></tr></thead>
        <tbody>
          ${appState.placements.map((p) => `
            <tr>
              <td class="mono">#${p.id}</td>
              <td><strong>${h(p.position_name)}</strong><div class="muted" style="font-size:11px">${h(p.opening_city)}</div></td>
              <td><strong>${h(p.full_name)}</strong><div class="mono muted" style="font-size:11px">${h(p.phone)} • ${h(p.email)}</div></td>
              <td class="mono" style="color:var(--amber-2)">${p.fit_percent}%</td>
              <td>
                ${canEdit() ? `
                  <select onchange="chgStage(${p.id}, this.value)" style="width:auto;padding:5px 8px;font-size:12px;">
                    ${['Кандидат выбран', 'Собеседование', 'Проверка СБ', 'Оффер', 'Оформлен', 'Отказ'].map((st) => `<option ${p.pipeline_stage === st ? 'selected' : ''}>${st}</option>`).join('')}
                  </select>
                ` : pill(p.pipeline_stage)}
              </td>
              <td style="font-size:12px">${h(p.recruiter_note || '—')}</td>
              <td>${canEdit() ? `<button class="btn btn-danger btn-sm" onclick="delPlacement(${p.id})">Удалить</button>` : ''}</td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    </div>
  `;
}

window.testTx = async (action) => {
  appState.lastTx = await req('/api/tx-lab', { method: 'POST', body: JSON.stringify({ action }) });
  await viewPlacements();
  notify(action === 'rollback' ? 'Откат ROLLBACK выполнен' : 'Транзакция COMMIT зафиксирована');
};
window.chgStage = async (id, stage) => {
  await req('/api/placements/' + id, { method: 'PUT', body: JSON.stringify({ pipeline_stage: stage, recruiter_note: 'Переведён на этап «' + stage + '»' }) });
  await loadData(); notify('Этап обновлён');
};
window.delPlacement = async (id) => {
  await req('/api/placements/' + id, { method: 'DELETE' });
  await viewPlacements(); notify('Удалено');
};

// 6. ПЗ 4-5 ЗАЩИТНОЕ ПРОГРАММИРОВАНИЕ
async function viewGuard() {
  document.getElementById('hdr-title').textContent = 'Обнаружение и локализация ошибок (ПЗ 4–5)';
  document.getElementById('hdr-sub').textContent = 'Защитное программирование: проверка входных/выходных данных и трассировка переменных';
  document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-amber" onclick="runGuardTests()">Запустить 8 диагностических тестов</button>';

  const journal = await req('/api/journal');
  document.getElementById('main-stage').innerHTML = `
    ${appState.lastDiag ? `
      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head"><div class="panel-title">Отчёт локализации ошибок (ПЗ 4–5)</div><span class="tag tag-green">Успешно: ${appState.lastDiag.okCount} / ${appState.lastDiag.total}</span></div>
        <div class="tbl-box"><table>
          <thead><tr><th>Тестовый сценарий</th><th>Тип ошибки</th><th>Результат</th><th>Локализованное сообщение и переменные</th></tr></thead>
          <tbody>
            ${appState.lastDiag.cases.map((c) => `
              <tr>
                <td><strong>${h(c.title)}</strong></td>
                <td><span class="tag tag-violet">${h(c.kind)}</span></td>
                <td><span class="tag ${c.passed ? 'tag-green' : 'tag-rose'}">${c.passed ? 'ОК / ЛОКАЛИЗОВАНО' : 'СБОЙ'}</span></td>
                <td style="font-size:12px;">
                  ${c.errors.length
                    ? c.errors.map((e) => `<div style="color:#fda4af;">[${h(e.code)}] <code>${h(e.field)}</code>: ${h(e.message)}</div>`).join('')
                    : '<div style="color:#6ee7b7;">Ошибок не обнаружено — данные валидны.</div>'}
                  <div class="mono muted" style="font-size:11px;margin-top:4px;">Снимок переменных: ${h(JSON.stringify(c.snapshot))}</div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      </div>
    ` : ''}

    <div class="panel">
      <div class="panel-head"><div class="panel-title">Журнал проверок и событий БД (validation_journal)</div></div>
      <div class="tbl-box"><table>
        <thead><tr><th>ID</th><th>Событие</th><th>Уровень</th><th>Компонент</th><th>Описание</th><th>Переменные</th></tr></thead>
        <tbody>
          ${journal.map((j) => `
            <tr>
              <td class="mono">#${j.id}</td>
              <td>${h(j.event_type)}</td>
              <td><span class="tag ${j.level === 'ERROR' ? 'tag-rose' : j.level === 'OK' ? 'tag-green' : j.level === 'WARN' ? 'tag-amber' : 'tag-violet'}">${h(j.level)}</span></td>
              <td class="mono" style="font-size:12px">${h(j.component)}</td>
              <td style="font-size:12px">${h(j.summary)}</td>
              <td class="mono muted" style="font-size:11px;max-width:250px;word-break:break-all;">${h(j.vars_snapshot)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table></div>
    </div>
  `;
}

window.runGuardTests = async () => {
  appState.lastDiag = await req('/api/journal/diagnostics', { method: 'POST' });
  await viewGuard();
  notify('Диагностика ПЗ 4–5 завершена!');
};

// 7. ПЗ 6-7 ОПТИМИЗАЦИЯ АЛГОРИТМА ПОИСКА
async function viewPerf() {
  document.getElementById('hdr-title').textContent = 'Оптимизация алгоритма поиска (ПЗ 6–7)';
  document.getElementById('hdr-sub').textContent = 'Базовый O(n²) (перебор + Selection Sort) против Бакет-индексации + MergeSort O(k log k)';
  document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-amber" onclick="runPerfBench()">Запустить сравнение алгоритмов</button>';

  const p = appState.lastPerf;
  document.getElementById('main-stage').innerHTML = `
    <div class="cols-2" style="margin-bottom:18px;">
      <div class="panel">
        <div class="panel-title" style="color:#fda4af;margin-bottom:8px;">До оптимизации — Базовый алгоритм O(n²)</div>
        <ul style="margin:0;padding-left:18px;font-size:13px;color:var(--muted);">
          <li>Полное сканирование всех анкет <span class="mono">O(N)</span> с разбором строк компетенций на каждом запросе.</li>
          <li>Сортировка отобранного массива выбором <span class="mono">Selection Sort O(M²)</span>.</li>
        </ul>
      </div>
      <div class="panel">
        <div class="panel-title" style="color:#6ee7b7;margin-bottom:8px;">После оптимизации — SpecialistBucketIndex + MergeSort</div>
        <ul style="margin:0;padding-left:18px;font-size:13px;color:var(--muted);">
          <li>Возрастные корзины (шаг 5 лет), хеш-карты городов/пола и инвертированный индекс навыков <span class="mono">O(1)</span>.</li>
          <li>Пересечение множеств от наименьшего + сортировка слиянием <span class="mono">MergeSort O(K log K)</span>.</li>
        </ul>
      </div>
    </div>

    ${p ? `
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-label">Ускорение по времени</div><div class="stat-num">×${p.summary.bestTimeGain}</div><div class="stat-sub">На 5 000 анкетах</div></div>
        <div class="stat-card"><div class="stat-label">Снижение операций</div><div class="stat-num">×${p.summary.bestOpsGain}</div><div class="stat-sub">Меньше сравнений</div></div>
        <div class="stat-card"><div class="stat-label">Точность результатов</div><div class="stat-num">${p.summary.verifiedIdentical ? '100%' : 'Ошибка'}</div><div class="stat-sub">Идентичная выдача</div></div>
      </div>

      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head"><div class="panel-title">Сравнение времени выполнения (мс)</div></div>
        ${(() => {
          const maxT = Math.max(0.1, ...p.trials.map((t) => Math.max(t.baseline.durationMs, t.indexed.durationMs)));
          return p.trials.map((t) => `
            <div style="margin-bottom:14px;">
              <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">
                <strong>Объём: ${t.size.toLocaleString('ru-RU')} записей</strong>
                <span class="mono" style="color:var(--amber-2)">Ускорение ×${t.timeGain} (операций меньше в ×${t.opsGain})</span>
              </div>
              <div class="chart-row" style="margin-bottom:5px;">
                <span class="muted">До (Selection O(n²))</span>
                <div class="chart-track"><div class="chart-bar slow" style="width:${Math.max(3, Math.round((t.baseline.durationMs / maxT) * 100))}%"></div></div>
                <span class="mono">${t.baseline.durationMs} мс</span>
              </div>
              <div class="chart-row" style="margin-bottom:0;">
                <span style="color:#6ee7b7">После (Bucket+Merge)</span>
                <div class="chart-track"><div class="chart-bar" style="width:${Math.max(2, Math.round((t.indexed.durationMs / maxT) * 100))}%"></div></div>
                <span class="mono">${t.indexed.durationMs} мс</span>
              </div>
            </div>
          `).join('');
        })()}
      </div>

      <div class="panel">
        <div class="panel-head"><div class="panel-title">Таблица замеров для отчёта ПЗ 6–7</div></div>
        <div class="tbl-box"><table>
          <thead><tr><th>Объём N</th><th>Найдено</th><th>До: Просмотрено</th><th>После: Просмотрено</th><th>До: Сравнений</th><th>После: Сравнений</th><th>До: Время</th><th>После: Время</th><th>Прирост</th></tr></thead>
          <tbody>
            ${p.trials.map((t) => `
              <tr>
                <td class="mono"><strong>${t.size}</strong></td>
                <td class="mono">${t.matched}</td>
                <td class="mono" style="color:#fda4af">${t.baseline.scanned}</td>
                <td class="mono" style="color:#6ee7b7">${t.indexed.scanned}</td>
                <td class="mono" style="color:#fda4af">${t.baseline.comparisons.toLocaleString('ru-RU')}</td>
                <td class="mono" style="color:#6ee7b7">${t.indexed.comparisons.toLocaleString('ru-RU')}</td>
                <td class="mono">${t.baseline.durationMs} мс</td>
                <td class="mono" style="color:#6ee7b7">${t.indexed.durationMs} мс</td>
                <td><span class="tag tag-amber mono">×${t.timeGain}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table></div>
      </div>
    ` : '<div class="panel" style="text-align:center;padding:34px;">Нажмите «Запустить сравнение алгоритмов» для реального серверного замера на 250 – 5 000 записях.</div>'}
  `;
}

window.runPerfBench = async () => {
  notify('Запуск бенчмарка...');
  appState.lastPerf = await req('/api/benchmark', { method: 'POST' });
  await viewPerf();
  notify('Бенчмарк ПЗ 6–7 готов!');
};

// 8. ПОДРАЗДЕЛЕНИЯ
function viewDivisions() {
  document.getElementById('hdr-title').textContent = 'Подразделения предприятия';
  document.getElementById('hdr-sub').textContent = 'Связанная таблица divisions (1:N с job_openings)';
  if (canEdit()) document.getElementById('hdr-actions').innerHTML = '<button class="btn btn-amber" onclick="openDivModal()">+ Добавить подразделение</button>';
  document.getElementById('main-stage').innerHTML = `
    <div class="cols-3">
      ${appState.divisions.map((d) => `
        <div class="panel">
          <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:8px;"><h3>${h(d.title)}</h3><span class="tag tag-amber">${d.openings_count} вак.</span></div>
          <div class="muted" style="font-size:13px;margin-bottom:8px;">Руководитель: <strong style="color:var(--text)">${h(d.manager_name)}</strong> • ${h(d.region)}</div>
          <p class="muted" style="font-size:13px;margin:0 0 12px;">${h(d.summary)}</p>
          ${canEdit() ? `<button class="btn btn-danger btn-sm" onclick="delDiv(${d.id})">Удалить</button>` : ''}
        </div>
      `).join('')}
    </div>
  `;
}

window.openDivModal = () => {
  showModal('Новое подразделение', `
    <form id="dv-form" class="v-form">
      <label class="inp-group"><span>Название *</span><input id="dv-t" required></label>
      <label class="inp-group"><span>Руководитель *</span><input id="dv-m" required></label>
      <label class="inp-group"><span>Регион *</span><input id="dv-r" value="Екатеринбург" required></label>
      <label class="inp-group"><span>Описание</span><textarea id="dv-s"></textarea></label>
      <button class="btn btn-amber" type="submit">Создать</button>
    </form>
  `);
  document.getElementById('dv-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await req('/api/divisions', {
        method: 'POST',
        body: JSON.stringify({ title: document.getElementById('dv-t').value, manager_name: document.getElementById('dv-m').value, region: document.getElementById('dv-r').value, summary: document.getElementById('dv-s').value })
      });
      await loadData(); hideModal(); viewDivisions(); notify('Подразделение добавлено');
    } catch (err) { notify(err.message, true); }
  };
};

window.delDiv = async (id) => {
  try {
    await req('/api/divisions/' + id, { method: 'DELETE' });
    await loadData(); viewDivisions(); notify('Удалено');
  } catch (err) { notify(err.message, true); }
};

// 9. УЧЁТНЫЕ ЗАПИСИ
async function viewAccounts() {
  document.getElementById('hdr-title').textContent = 'Учётные записи';
  document.getElementById('hdr-sub').textContent = 'Управление доступом пользователей БД №2';
  const rows = await req('/api/accounts');
  document.getElementById('main-stage').innerHTML = `
    <div class="panel"><div class="tbl-box"><table>
      <thead><tr><th>ID</th><th>Логин</th><th>ФИО</th><th>Роль</th><th></th></tr></thead>
      <tbody>
        ${rows.map((a) => `
          <tr>
            <td class="mono">#${a.id}</td>
            <td class="mono"><strong>${h(a.login)}</strong></td>
            <td>${h(a.display_name)}</td>
            <td><span class="tag tag-violet">${h(ROLES[a.access_role] || a.access_role)}</span></td>
            <td>${a.id !== appState.account.id ? `<button class="btn btn-danger btn-sm" onclick="delAcc(${a.id})">Удалить</button>` : '<span class="muted">Текущий</span>'}</td>
          </tr>
        `).join('')}
      </tbody>
    </table></div></div>
  `;
}
window.delAcc = async (id) => { await req('/api/accounts/' + id, { method: 'DELETE' }); await viewAccounts(); notify('Удалено'); };

initSession();
