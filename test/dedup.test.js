/* Автотесты движка дедупликации (core.js). Запуск: node --test */
const test = require('node:test');
const assert = require('node:assert');
const DC = require('../core.js');

const MB = DC.MB;
const ids = (arr) => arr.map(f => f.id).sort();

test('categoryOf: типы определяются корректно', () => {
  assert.equal(DC.categoryOf('image/jpeg'), 'images');
  assert.equal(DC.categoryOf('video/mp4'), 'video');
  assert.equal(DC.categoryOf('audio/mpeg'), 'audio');
  assert.equal(DC.categoryOf('application/zip'), 'archives');
  assert.equal(DC.categoryOf('application/pdf'), 'documents');
  assert.equal(DC.categoryOf('text/plain'), 'documents');
  assert.equal(DC.categoryOf('application/json'), 'code');
  assert.equal(DC.categoryOf('text/html'), 'code');
  assert.equal(DC.categoryOf('application/octet-stream'), 'other');
  assert.equal(DC.categoryOf(null), 'other');
});

test('sizeBucket: границы диапазонов', () => {
  assert.equal(DC.sizeBucket(0), 'lt1');
  assert.equal(DC.sizeBucket(MB - 1), 'lt1');
  assert.equal(DC.sizeBucket(MB), '1to10');          // ровно 1 МБ -> следующий диапазон
  assert.equal(DC.sizeBucket(10 * MB), '10to100');
  assert.equal(DC.sizeBucket(100 * MB), '100to200');
  assert.equal(DC.sizeBucket(200 * MB), 'gt200');    // ровно 200 МБ -> >200
  assert.equal(DC.sizeBucket(null), 'unknown');      // нет размера (Google-документ)
  assert.equal(DC.sizeBucket('bad'), 'unknown');
});

test('buildGroups (hash): группы, без одиночек, сортировка по waste', () => {
  const g = DC.buildGroups(DC.sampleFiles(), 'hash');
  // 6 групп: A,B,C,D(gdoc),E,G — F без md5 и уникальный U1 исключены
  assert.equal(g.length, 6);
  for (const grp of g) assert.ok(grp.files.length >= 2, 'нет одиночных групп');
  // сортировка по «лишнему» месту: B(300МБ) > E(50МБ) > A(4МБ) > C(0.5МБ) > G(48КБ) > D(0)
  assert.deepEqual(g.map(x => x.files[0].name),
    ['movie.mp4', 'backup.zip', 'photo.jpg', 'report.pdf', 'app.js', 'Бюджет']);
  // waste группы A = 2МБ * (3-1)
  const A = g.find(x => x.files[0].name === 'photo.jpg');
  assert.equal(A.files.length, 3);
  assert.equal(A.waste, 2 * MB * 2);
});

test('buildGroups (hash): Google-документ группируется по имени+типу', () => {
  const g = DC.buildGroups(DC.sampleFiles(), 'hash');
  const D = g.find(x => x.gdoc);
  assert.ok(D, 'есть gdoc-группа');
  assert.equal(D.files[0].name, 'Бюджет');
  assert.equal(D.files.length, 2);
  assert.equal(D.waste, 0);
});

test('buildGroups (hash): обычные файлы без md5 не группируются по имени', () => {
  const g = DC.buildGroups(DC.sampleFiles(), 'hash');
  assert.equal(g.find(x => x.files[0].name === 'draft.txt'), undefined);
  const ns = DC.buildGroups(DC.sampleFiles(), 'name_size');
  assert.ok(ns.find(x => x.files[0].name === 'draft.txt'));
});

test('buildGroups (name_type_size): строгая группировка по имени, MIME и размеру', () => {
  const g = DC.buildGroups(DC.sampleFiles(), 'name_type_size');
  const names = g.map(x => x.files[0].name);
  assert.ok(names.includes('draft.txt'));
  assert.ok(names.includes('Бюджет')); // Google-документы группируются по имени+типу
  assert.ok(g.every(grp => grp.files.length >= 2));
});

test('buildGroups (size/name_size): файлы без размера исключаются', () => {
  const gs = DC.buildGroups(DC.sampleFiles(), 'size');
  // у Бюджет(D) размера нет -> не группируется; остальные по размеру:
  // 2МБ(A x3), 300МБ(B x2), 0.5МБ(C x2), 50МБ(E x2), 2КБ(F x2), 48КБ(G x2).
  assert.ok(gs.every(grp => grp.files.every(f => f.size != null)));
  const ns = DC.buildGroups(DC.sampleFiles(), 'name_size');
  assert.ok(ns.every(grp => grp.files.every(f => f.size != null)));
});

test('fileVisible / visibleGroups: фильтры категорий и размера', () => {
  const groups = DC.buildGroups(DC.sampleFiles(), 'hash');
  // только архивы
  let v = DC.visibleGroups(groups, new Set(['archives']), new Set());
  assert.equal(v.length, 1);
  assert.equal(v[0].files[0].name, 'backup.zip');
  // только размер >200 МБ -> только видео
  v = DC.visibleGroups(groups, new Set(), new Set(['gt200']));
  assert.equal(v.length, 1);
  assert.equal(v[0].vfiles[0].name, 'movie.mp4');
  // изображения + размер 1–10 МБ -> группа photo (3 файла)
  v = DC.visibleGroups(groups, new Set(['images']), new Set(['1to10']));
  assert.equal(v.length, 1);
  assert.equal(v[0].vfiles.length, 3);
  // файлы без размера -> Google-документ
  v = DC.visibleGroups(groups, new Set(), new Set(['unknown']));
  assert.equal(v.length, 1);
  assert.equal(v[0].vfiles[0].name, 'Бюджет');
  // текстовый поиск по пути/имени -> исходники
  v = DC.visibleGroups(groups, new Set(), new Set(), 'код');
  assert.equal(v.length, 1);
  assert.equal(v[0].vfiles[0].name, 'app.js');
  // пустые фильтры -> все 6 групп
  assert.equal(DC.visibleGroups(groups, new Set(), new Set()).length, 6);
});

test('autoSelect: keepNewest/keepOldest/keepLargest на группе из 3', () => {
  const groups = DC.buildGroups(DC.sampleFiles(), 'hash');
  const v = DC.visibleGroups(groups, new Set(['images']), new Set()); // только photo.jpg x3

  const newest = DC.autoSelect(v, 'keepNewest'); // оставить A2 (2026-03-01)
  assert.ok(!newest.has('A2'));
  assert.ok(newest.has('A1') && newest.has('A3'));
  assert.equal(newest.size, 2);

  const oldest = DC.autoSelect(v, 'keepOldest'); // оставить A1 (2026-01-01)
  assert.ok(!oldest.has('A1'));
  assert.ok(oldest.has('A2') && oldest.has('A3'));

  const shortestPath = DC.autoSelect(v, 'keepShortestPath'); // оставить A1 (/Фото/...)
  assert.ok(!shortestPath.has('A1'));
  assert.ok(shortestPath.has('A2') && shortestPath.has('A3'));
});

test('autoSelect: keepModifiedNewest и keepSmallest', () => {
  const groups = DC.buildGroups(DC.sampleFiles(), 'hash');
  const code = DC.visibleGroups(groups, new Set(['code']), new Set());
  const modified = DC.autoSelect(code, 'keepModifiedNewest'); // G1 изменён позже G2
  assert.ok(!modified.has('G1'));
  assert.ok(modified.has('G2'));

  const photo = DC.visibleGroups(groups, new Set(['images']), new Set());
  const smallest = DC.autoSelect(photo, 'keepSmallest'); // размеры равны, tie-breaker оставит самый новый
  assert.ok(!smallest.has('A2'));
  assert.equal(smallest.size, 2);
});

test('autoSelect по всем группам оставляет ровно один файл в каждой', () => {
  const groups = DC.buildGroups(DC.sampleFiles(), 'hash');
  const v = DC.visibleGroups(groups, new Set(), new Set());
  const sel = DC.autoSelect(v, 'keepNewest');
  // суммарно файлов в группах: 3+2+2+2+2+2 = 13; остаётся по одному в 6 группах -> выбрано 7
  const total = v.reduce((n, g) => n + g.vfiles.length, 0);
  assert.equal(total, 13);
  assert.equal(sel.size, total - v.length); // 13 - 6 = 7
});

test('groupWaste: для разных размеров считает total - largest', () => {
  const files = [
    {id:'x1', name:'x', size:10},
    {id:'x2', name:'x', size:20},
    {id:'x3', name:'x', size:30},
  ];
  assert.equal(DC.groupWaste(files), 30);
});

test('protectSelect: полностью выбранная группа сохраняет самый новый', () => {
  const groups = DC.buildGroups(DC.sampleFiles(), 'hash');
  // выбрать ВСЕ файлы группы photo (A1,A2,A3)
  const sel = new Set(['A1', 'A2', 'A3']);
  const { ids: keptToDelete, adjusted } = DC.protectSelect(groups, sel);
  assert.equal(adjusted, 1);
  // A2 — самый новый -> должен быть исключён из удаления
  assert.ok(!keptToDelete.includes('A2'));
  assert.ok(keptToDelete.includes('A1') && keptToDelete.includes('A3'));
});

test('protectSelect: частичный выбор не трогается', () => {
  const groups = DC.buildGroups(DC.sampleFiles(), 'hash');
  const sel = new Set(['A1', 'A3']); // не вся группа
  const { ids: del, adjusted } = DC.protectSelect(groups, sel);
  assert.equal(adjusted, 0);
  assert.deepEqual(del.sort(), ['A1', 'A3']);
});

test('parseBatchResponse: разбор multipart-ответа (200 + 404)', () => {
  const body = [
    '--batch_xyz',
    'Content-Type: application/http',
    'Content-ID: <response-A1>',
    '',
    'HTTP/1.1 204 No Content',
    'Content-Type: application/json',
    '',
    '{"id":"A1"}',
    '--batch_xyz',
    'Content-Type: application/http',
    'Content-ID: response-A3',
    '',
    'HTTP/1.1 404 Not Found',
    'Content-Type: application/json',
    '',
    '{"error":{}}',
    '--batch_xyz--',
  ].join('\r\n');
  const r = DC.parseBatchResponse(body);
  assert.ok(r.okIds.has('A1'));
  assert.ok(!r.okIds.has('A3'));
  assert.equal(r.fails.length, 1);
  assert.equal(r.fails[0].id, 'A3');
  assert.equal(r.fails[0].code, 404);
});
