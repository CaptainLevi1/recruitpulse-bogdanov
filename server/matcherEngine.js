// Модуль подбора и оптимизации алгоритма (ПЗ 6-7 — Богданов А.А.)
// Сравнение: Базовый (линейный перебор + Selection Sort O(n^2)) vs Оптимизированный (Bucket-индекс + MergeSort O(k log k))
const { performance } = require('perf_hooks');

function norm(s) {
  return String(s || '').trim().toLowerCase();
}

function splitCompetencies(text) {
  return String(text || '')
    .split(/[,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

const EDU_WEIGHT = {
  'любое': 0,
  'среднее': 1,
  'среднее специальное': 2,
  'неполное высшее': 3,
  'высшее': 4
};

function scoreSpecialist(spec, filter, reqSkills, stats) {
  let pts = 0;
  let maxPts = 0;
  const hits = [];

  if (filter.ageFrom !== null || filter.ageTo !== null) {
    maxPts += 15;
    stats.comparisons += 2;
    const minOk = filter.ageFrom === null || Number(spec.age) >= filter.ageFrom;
    const maxOk = filter.ageTo === null || Number(spec.age) <= filter.ageTo;
    if (!minOk || !maxOk) return null;
    pts += 15;
    hits.push(`Возраст ${spec.age} л.`);
  }

  if (filter.gender && filter.gender !== 'Любой') {
    maxPts += 10;
    stats.comparisons += 1;
    if (spec.gender !== filter.gender) return null;
    pts += 10;
    hits.push(spec.gender);
  }

  if (filter.minYears !== null) {
    maxPts += 20;
    stats.comparisons += 1;
    if (Number(spec.work_years) < filter.minYears) return null;
    pts += 20;
    hits.push(`Стаж ${spec.work_years} г.`);
  }

  if (filter.maxPay !== null) {
    maxPts += 15;
    stats.comparisons += 1;
    if (Number(spec.desired_pay) > filter.maxPay) return null;
    pts += 15;
    hits.push(`Оклад ${Number(spec.desired_pay).toLocaleString('ru-RU')} ₽`);
  }

  if (filter.city) {
    maxPts += 15;
    stats.comparisons += 1;
    if (!norm(spec.city).includes(norm(filter.city))) return null;
    pts += 15;
    hits.push(spec.city);
  }

  if (filter.education && norm(filter.education) !== 'любое') {
    maxPts += 10;
    stats.comparisons += 1;
    if ((EDU_WEIGHT[norm(spec.education)] ?? 0) < (EDU_WEIGHT[norm(filter.education)] ?? 0)) return null;
    pts += 10;
    hits.push(spec.education);
  }

  if (filter.availability) {
    maxPts += 5;
    stats.comparisons += 1;
    if (spec.availability !== filter.availability) return null;
    pts += 5;
  }

  if (filter.query) {
    maxPts += 15;
    stats.comparisons += 3;
    const hay = `${spec.full_name} ${spec.profession} ${spec.competencies} ${spec.about}`.toLowerCase();
    if (!hay.includes(norm(filter.query))) return null;
    pts += 15;
    hits.push(`Поиск: ${filter.query}`);
  }

  if (reqSkills.length > 0) {
    maxPts += 35;
    const skillSet = spec._skillSet || new Set(splitCompetencies(spec.competencies));
    let matched = 0;
    for (const req of reqSkills) {
      stats.comparisons += 1;
      let ok = skillSet.has(req);
      if (!ok) {
        for (const s of skillSet) {
          stats.comparisons += 1;
          if (s.includes(req)) { ok = true; break; }
        }
      }
      if (ok) { matched += 1; hits.push(req); }
    }
    if (matched === 0) return null;
    pts += Math.round((matched / reqSkills.length) * 35);
  }

  const fitPercent = maxPts === 0
    ? Math.min(100, 62 + Math.min(30, Number(spec.work_years) * 2))
    : Math.min(100, Math.round((pts / maxPts) * 100));

  return { ...spec, _skillSet: undefined, fitPercent, matchedTags: hits };
}

function compareRanked(a, b) {
  if (b.fitPercent !== a.fitPercent) return b.fitPercent - a.fitPercent;
  if (Number(b.work_years) !== Number(a.work_years)) return Number(b.work_years) - Number(a.work_years);
  return Number(a.id) - Number(b.id);
}

// 1. БАЗОВЫЙ АЛГОРИТМ (до оптимизации): линейный обход + Selection Sort O(n^2)
function runBaselineSearch(specialists, filter) {
  const t0 = performance.now();
  const stats = { scanned: 0, comparisons: 0, swaps: 0 };
  const reqSkills = splitCompetencies(filter.skills);
  const found = [];

  for (let i = 0; i < specialists.length; i++) {
    stats.scanned += 1;
    const item = scoreSpecialist({ ...specialists[i], _skillSet: undefined }, filter, reqSkills, stats);
    if (item) found.push(item);
  }

  // Сортировка выбором O(m^2)
  for (let i = 0; i < found.length - 1; i++) {
    let bestIdx = i;
    for (let j = i + 1; j < found.length; j++) {
      stats.comparisons += 1;
      if (compareRanked(found[j], found[bestIdx]) < 0) {
        bestIdx = j;
      }
    }
    if (bestIdx !== i) {
      const tmp = found[i];
      found[i] = found[bestIdx];
      found[bestIdx] = tmp;
      stats.swaps += 1;
    }
  }

  return {
    mode: 'baseline',
    modeLabel: 'Базовый алгоритм (линейный перебор + сортировка выбором O(n²))',
    items: found,
    metrics: {
      total: specialists.length,
      scanned: stats.scanned,
      matched: found.length,
      comparisons: stats.comparisons,
      swaps: stats.swaps,
      durationMs: Number((performance.now() - t0).toFixed(3))
    }
  };
}

// Рекурсивная сортировка слиянием MergeSort O(k log k)
function mergeSort(arr, stats) {
  if (arr.length <= 1) return arr;
  const mid = arr.length >>> 1;
  const left = mergeSort(arr.slice(0, mid), stats);
  const right = mergeSort(arr.slice(mid), stats);
  const merged = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    stats.comparisons += 1;
    if (compareRanked(left[i], right[j]) <= 0) merged.push(left[i++]);
    else merged.push(right[j++]);
  }
  while (i < left.length) merged.push(left[i++]);
  while (j < right.length) merged.push(right[j++]);
  return merged;
}

// 2. ВСПОМОГАТЕЛЬНЫЙ КЛАСС БАКЕТ-ИНДЕКСАЦИИ (ПЗ 6-7)
class SpecialistBucketIndex {
  constructor(specialists) {
    this.mapById = new Map();
    this.cityIndex = new Map();
    this.genderIndex = new Map();
    this.skillIndex = new Map();
    this.ageBuckets = new Map(); // шаг 5 лет: 15..19, 20..24, 25..29...

    for (const raw of specialists) {
      const sp = { ...raw, _skillSet: new Set(splitCompetencies(raw.competencies)) };
      this.mapById.set(sp.id, sp);

      const cityKey = norm(sp.city);
      if (!this.cityIndex.has(cityKey)) this.cityIndex.set(cityKey, new Set());
      this.cityIndex.get(cityKey).add(sp.id);

      if (!this.genderIndex.has(sp.gender)) this.genderIndex.set(sp.gender, new Set());
      this.genderIndex.get(sp.gender).add(sp.id);

      const bucketKey = Math.floor(Number(sp.age) / 5) * 5;
      if (!this.ageBuckets.has(bucketKey)) this.ageBuckets.set(bucketKey, new Set());
      this.ageBuckets.get(bucketKey).add(sp.id);

      for (const sk of sp._skillSet) {
        if (!this.skillIndex.has(sk)) this.skillIndex.set(sk, new Set());
        this.skillIndex.get(sk).add(sp.id);
      }
    }
  }

  search(filter) {
    const t0 = performance.now();
    const stats = { scanned: 0, comparisons: 0, swaps: 0 };
    const reqSkills = splitCompetencies(filter.skills);
    const sets = [];

    if (filter.city) {
      const q = norm(filter.city);
      const exact = this.cityIndex.get(q);
      if (exact) {
        sets.push(exact);
      } else {
        const union = new Set();
        for (const [k, ids] of this.cityIndex.entries()) {
          stats.comparisons += 1;
          if (k.includes(q)) for (const id of ids) union.add(id);
        }
        sets.push(union);
      }
    }

    if (filter.gender && filter.gender !== 'Любой') {
      sets.push(this.genderIndex.get(filter.gender) || new Set());
    }

    if (filter.ageFrom !== null || filter.ageTo !== null) {
      const bMin = filter.ageFrom !== null ? Math.floor(filter.ageFrom / 5) * 5 : 15;
      const bMax = filter.ageTo !== null ? Math.floor(filter.ageTo / 5) * 5 : 80;
      const ageIds = new Set();
      for (let b = bMin; b <= bMax; b += 5) {
        stats.comparisons += 1;
        const bucket = this.ageBuckets.get(b);
        if (bucket) for (const id of bucket) ageIds.add(id);
      }
      sets.push(ageIds);
    }

    if (reqSkills.length > 0) {
      const skillIds = new Set();
      for (const req of reqSkills) {
        const exact = this.skillIndex.get(req);
        if (exact) {
          for (const id of exact) skillIds.add(id);
        } else {
          for (const [k, ids] of this.skillIndex.entries()) {
            stats.comparisons += 1;
            if (k.includes(req)) for (const id of ids) skillIds.add(id);
          }
        }
      }
      sets.push(skillIds);
    }

    let candidateIds;
    if (sets.length === 0) {
      candidateIds = Array.from(this.mapById.keys());
    } else {
      sets.sort((a, b) => a.size - b.size);
      candidateIds = [];
      for (const id of sets[0]) {
        let matchAll = true;
        for (let idx = 1; idx < sets.length; idx++) {
          stats.comparisons += 1;
          if (!sets[idx].has(id)) { matchAll = false; break; }
        }
        if (matchAll) candidateIds.push(id);
      }
    }

    const found = [];
    for (const id of candidateIds) {
      stats.scanned += 1;
      const scored = scoreSpecialist(this.mapById.get(id), filter, reqSkills, stats);
      if (scored) found.push(scored);
    }

    const sorted = mergeSort(found, stats);
    return {
      mode: 'indexed',
      modeLabel: 'Оптимизированный алгоритм (Бакет-индекс + Инвертированный индекс + MergeSort O(k log k))',
      items: sorted,
      metrics: {
        total: this.mapById.size,
        scanned: stats.scanned,
        matched: sorted.length,
        comparisons: stats.comparisons,
        swaps: 0,
        durationMs: Number((performance.now() - t0).toFixed(3))
      }
    };
  }
}

function buildBenchPool(base, count) {
  const cities = ['Екатеринбург', 'Челябинск', 'Тюмень', 'Пермь', 'Курган'];
  const skills = ['Диагностика', 'Автосервис', '1С', 'WMS', 'AutoCAD', 'КОМПАС-3Д', 'ПЛК', 'SCADA', 'Excel', '44-ФЗ', 'CRM', 'Охрана труда', 'Бюджетирование', 'ГОСТ', 'Маршрутизация'];
  const edus = ['Среднее специальное', 'Неполное высшее', 'Высшее'];
  const arr = base.map((x) => ({ ...x }));
  let nextId = 20000;
  while (arr.length < count) {
    const i = arr.length;
    const age = 21 + (i * 5) % 36;
    arr.push({
      id: nextId++,
      full_name: `Кандидат #${i + 1}`,
      age,
      gender: i % 2 === 0 ? 'Мужской' : 'Женский',
      work_years: Math.min(age - 18, (i * 3) % 16),
      education: edus[i % edus.length],
      profession: i % 3 === 0 ? 'Инженер-механик' : i % 3 === 1 ? 'Логист' : 'Экономист',
      desired_pay: 70000 + (i % 15) * 8000,
      city: cities[i % cities.length],
      competencies: `${skills[i % skills.length]}, ${skills[(i * 3 + 1) % skills.length]}, ${skills[(i * 5 + 2) % skills.length]}`,
      availability: 'Свободен',
      phone: '+7 (900) 111-22-33',
      email: `pool_${i}@rp.local`,
      messenger: '',
      about: 'Запись для замера производительности'
    });
  }
  return arr.slice(0, count);
}

function runPerfComparison(baseSpecialists) {
  const sizes = [250, 1000, 2500, 5000];
  const filter = {
    ageFrom: 25,
    ageTo: 44,
    minYears: 2,
    maxPay: 155000,
    gender: 'Мужской',
    city: 'Екатеринбург',
    education: 'Высшее',
    query: '',
    skills: 'Диагностика, 1С',
    availability: ''
  };

  const trials = sizes.map((size) => {
    const pool = buildBenchPool(baseSpecialists, size);
    const index = new SpecialistBucketIndex(pool);
    const base = runBaselineSearch(pool, filter);
    const opt = index.search(filter);
    const exactMatch =
      base.items.length === opt.items.length &&
      base.items.every((row, idx) => row.id === opt.items[idx].id && row.fitPercent === opt.items[idx].fitPercent);

    const safeOpt = Math.max(opt.metrics.durationMs, 0.01);
    return {
      size,
      matched: opt.metrics.matched,
      exactMatch,
      baseline: base.metrics,
      indexed: opt.metrics,
      timeGain: Number((base.metrics.durationMs / safeOpt).toFixed(2)),
      opsGain: opt.metrics.comparisons > 0 ? Number((base.metrics.comparisons / opt.metrics.comparisons).toFixed(2)) : 1
    };
  });

  return {
    filter,
    trials,
    summary: {
      bestTimeGain: Math.max(...trials.map((t) => t.timeGain)),
      bestOpsGain: Math.max(...trials.map((t) => t.opsGain)),
      verifiedIdentical: trials.every((t) => t.exactMatch)
    }
  };
}

module.exports = {
  runBaselineSearch,
  SpecialistBucketIndex,
  runPerfComparison
};
