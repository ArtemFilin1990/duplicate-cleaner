/* =========================================================================
   core.js — чистый движок дедупликации (без DOM).
   Используется и приложением (window.DC), и автотестами на Node (require).
   ========================================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CATS = [
    {id:'images',label:'Изображения'},{id:'video',label:'Видео'},{id:'audio',label:'Аудио'},
    {id:'archives',label:'Архивы'},{id:'documents',label:'Документы'},{id:'code',label:'Исходный код'},
    {id:'other',label:'Прочее'}
  ];
  const MB = 1048576;
  const SIZES = [
    {id:'lt1',     label:'<1 МБ',     min:0,        max:MB},
    {id:'1to10',   label:'1–10 МБ',   min:MB,       max:10*MB},
    {id:'10to100', label:'10–100 МБ', min:10*MB,    max:100*MB},
    {id:'100to200',label:'100–200 МБ',min:100*MB,   max:200*MB},
    {id:'gt200',   label:'>200 МБ',   min:200*MB,   max:Infinity},
  ];

  function categoryOf(m){
    if(!m) return 'other';
    if(m.startsWith('image/')) return 'images';
    if(m.startsWith('video/')) return 'video';
    if(m.startsWith('audio/')) return 'audio';
    if(/(zip|rar|7z|tar|gzip|x-bzip|x-xz|compress)/.test(m)) return 'archives';
    if(/(pdf|word|excel|powerpoint|presentation|spreadsheet|document|opendocument|rtf|csv|text\/plain|vnd\.ms-)/.test(m)) return 'documents';
    if(/(json|xml|html|css|javascript|typescript|x-python|x-java|x-c|x-sh|x-php|sql|yaml|markdown|x-ruby|x-go)/.test(m)) return 'code';
    return 'other';
  }
  function sizeBucket(size){
    if(size==null) return null;
    const s=Number(size);
    for(const b of SIZES){ if(s>=b.min && s<b.max) return b.id; }
    return 'gt200';
  }
  function isGoogleDoc(f){ return (f.mimeType||'').startsWith('application/vnd.google-apps'); }
  function gdocKey(f){ return 'g:'+(f.name||'')+'|'+(f.mimeType||''); }

  /** Ключ группировки. null => файл не участвует в данном режиме. */
  function keyFor(f, mode){
    if(mode==='hash')      return f.md5Checksum ? 'h:'+f.md5Checksum : gdocKey(f);
    if(mode==='name_size'){ if(f.size==null) return null; return 'ns:'+f.name+'|'+f.size; }
    if(mode==='name')      return 'n:'+f.name;
    if(mode==='size'){      if(f.size==null) return null; return 's:'+f.size; }
    return null;
  }

  /** Группы дубликатов (>=2 файлов), отсортированные по «лишнему» месту. */
  function buildGroups(files, mode){
    const map=new Map();
    for(const f of files){
      const k=keyFor(f,mode); if(k==null) continue;
      if(!map.has(k)) map.set(k,[]);
      map.get(k).push(f);
    }
    const groups=[];
    for(const [k,fs] of map){
      if(fs.length<2) continue;
      const gdoc=k.startsWith('g:');
      const size=Number(fs[0].size||0);
      groups.push({key:k, files:fs, gdoc, size, waste:size*(fs.length-1), name:fs[0].name||''});
    }
    groups.sort((a,b)=> b.waste-a.waste || b.files.length-a.files.length);
    return groups;
  }

  function fileVisible(f, cats, sizes){
    if(cats && cats.size && !cats.has(categoryOf(f.mimeType))) return false;
    if(sizes && sizes.size){ const b=sizeBucket(f.size); if(b==null || !sizes.has(b)) return false; }
    return true;
  }
  /** Группы с учётом фильтров; добавляет vfiles, оставляет группы с >=2 видимыми. */
  function visibleGroups(groups, cats, sizes){
    return groups
      .map(g=>Object.assign({}, g, {vfiles:g.files.filter(f=>fileVisible(f,cats,sizes))}))
      .filter(g=>g.vfiles.length>=2);
  }

  /** Какой файл оставить по правилу. */
  function pickKeep(files, rule){
    if(rule==='keepNewest') return files.reduce((a,b)=> new Date(a.createdTime)>=new Date(b.createdTime)?a:b);
    if(rule==='keepOldest') return files.reduce((a,b)=> new Date(a.createdTime)<=new Date(b.createdTime)?a:b);
    return files.reduce((a,b)=> Number(a.size||0)>=Number(b.size||0)?a:b); // keepLargest
  }
  /** Множество id к удалению по правилу (в каждой группе остаётся один). */
  function autoSelect(vgroups, rule){
    const sel=new Set();
    for(const g of vgroups){
      const files=g.vfiles||g.files;
      if(files.length<2) continue;
      const keep=pickKeep(files, rule);
      files.forEach(f=>{ if(f.id!==keep.id) sel.add(f.id); });
    }
    return sel;
  }
  /** Защита: не удалять группу целиком — в полностью выбранной группе оставить самый новый. */
  function protectSelect(groups, selection){
    const adj=new Set(selection); let adjusted=0;
    for(const g of groups){
      const ids=g.files.map(f=>f.id);
      const sel=ids.filter(id=>adj.has(id));
      if(sel.length>0 && sel.length===ids.length){
        const keep=pickKeep(g.files,'keepNewest');
        adj.delete(keep.id); adjusted++;
      }
    }
    return {ids:[...adj], adjusted};
  }

  /** Разбор multipart-ответа Drive Batch API. */
  function parseBatchResponse(text){
    const okIds=new Set(); const fails=[];
    const parts=String(text||'').split(/Content-Type:\s*application\/http/i).slice(1);
    for(const p of parts){
      const idm=p.match(/Content-ID:\s*response-([^\r\n;]+)/i);
      const sm =p.match(/HTTP\/\d\.\d\s+(\d{3})/);
      const code=sm?parseInt(sm[1],10):0;
      const id=idm?idm[1].trim():null;
      if(code>=200 && code<300){ if(id) okIds.add(id); }
      else fails.push({id:id||'?', code:code||0});
    }
    return {okIds, fails, parts:parts.length};
  }

  /** Синтетические данные для демо-режима и тестов (всегда свежая копия). */
  function sampleFiles(){
    return [
      // Группа A: изображение, 3 копии (один хеш) — для авто-правил
      {id:'A1', name:'photo.jpg', mimeType:'image/jpeg', size:2*MB, md5Checksum:'AAA111',
       createdTime:'2026-01-01T10:00:00Z', modifiedTime:'2026-02-01T10:00:00Z',
       webViewLink:'#A1', _path:'/Мой диск/Фото/photo.jpg', _parent:'Фото'},
      {id:'A2', name:'photo.jpg', mimeType:'image/jpeg', size:2*MB, md5Checksum:'AAA111',
       createdTime:'2026-03-01T10:00:00Z', modifiedTime:'2026-03-01T10:00:00Z',
       webViewLink:'#A2', _path:'/Мой диск/Загрузки/photo.jpg', _parent:'Загрузки'},
      {id:'A3', name:'photo.jpg', mimeType:'image/jpeg', size:2*MB, md5Checksum:'AAA111',
       createdTime:'2026-02-01T10:00:00Z', modifiedTime:'2026-02-15T10:00:00Z',
       webViewLink:'#A3', _path:'/Мой диск/Резерв/photo.jpg', _parent:'Резерв'},
      // Группа B: видео >200 МБ, 2 копии — самый большой «лишний» объём
      {id:'B1', name:'movie.mp4', mimeType:'video/mp4', size:300*MB, md5Checksum:'BBB222',
       createdTime:'2026-04-01T10:00:00Z', modifiedTime:'2026-04-01T10:00:00Z',
       webViewLink:'#B1', _path:'/Мой диск/Видео/movie.mp4', _parent:'Видео'},
      {id:'B2', name:'movie.mp4', mimeType:'video/mp4', size:300*MB, md5Checksum:'BBB222',
       createdTime:'2026-04-02T10:00:00Z', modifiedTime:'2026-04-02T10:00:00Z',
       webViewLink:'#B2', _path:'/Мой диск/Видео/копии/movie.mp4', _parent:'копии'},
      // Группа C: PDF <1 МБ, 2 копии
      {id:'C1', name:'report.pdf', mimeType:'application/pdf', size:512*1024, md5Checksum:'CCC333',
       createdTime:'2026-05-01T10:00:00Z', modifiedTime:'2026-05-01T10:00:00Z',
       webViewLink:'#C1', _path:'/Мой диск/Документы/report.pdf', _parent:'Документы'},
      {id:'C2', name:'report.pdf', mimeType:'application/pdf', size:512*1024, md5Checksum:'CCC333',
       createdTime:'2026-05-02T10:00:00Z', modifiedTime:'2026-05-02T10:00:00Z',
       webViewLink:'#C2', _path:'/Мой диск/Документы/архив/report.pdf', _parent:'архив'},
      // Группа D: Google-документ (нет md5/размера) — группировка по имени+типу
      {id:'D1', name:'Бюджет', mimeType:'application/vnd.google-apps.document', size:null, md5Checksum:null,
       createdTime:'2026-03-10T10:00:00Z', modifiedTime:'2026-03-10T10:00:00Z',
       webViewLink:'#D1', _path:'/Мой диск/Бюджет', _parent:'Мой диск'},
      {id:'D2', name:'Бюджет', mimeType:'application/vnd.google-apps.document', size:null, md5Checksum:null,
       createdTime:'2026-03-12T10:00:00Z', modifiedTime:'2026-03-12T10:00:00Z',
       webViewLink:'#D2', _path:'/Мой диск/Копии/Бюджет', _parent:'Копии'},
      // Группа E: архив 50 МБ (10–100 МБ), 2 копии
      {id:'E1', name:'backup.zip', mimeType:'application/zip', size:50*MB, md5Checksum:'EEE555',
       createdTime:'2026-02-20T10:00:00Z', modifiedTime:'2026-02-20T10:00:00Z',
       webViewLink:'#E1', _path:'/Мой диск/Архивы/backup.zip', _parent:'Архивы'},
      {id:'E2', name:'backup.zip', mimeType:'application/zip', size:50*MB, md5Checksum:'EEE555',
       createdTime:'2026-02-21T10:00:00Z', modifiedTime:'2026-02-21T10:00:00Z',
       webViewLink:'#E2', _path:'/Мой диск/Архивы/old/backup.zip', _parent:'old'},
      // Уникальный файл — не должен попасть ни в одну группу
      {id:'U1', name:'unique.txt', mimeType:'text/plain', size:1234, md5Checksum:'ZZZ999',
       createdTime:'2026-06-01T10:00:00Z', modifiedTime:'2026-06-01T10:00:00Z',
       webViewLink:'#U1', _path:'/Мой диск/unique.txt', _parent:'Мой диск'},
    ];
  }

  return {CATS, SIZES, MB, categoryOf, sizeBucket, isGoogleDoc, keyFor, buildGroups,
          fileVisible, visibleGroups, pickKeep, autoSelect, protectSelect,
          parseBatchResponse, sampleFiles};
});
