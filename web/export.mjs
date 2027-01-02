const labels = { period: '周期报告', compare: '多场与跨房对比', viewer: '观众画像', scene: '单场复盘战报' };
const kpis = {
  chats: '弹幕',
  speakers: '发言人数',
  yuan: '归档营收¥',
  orders: '大航海',
  scOrders: 'SC',
  participated: '参与场次',
  peakOnline: '在线峰值',
  peakRank: '高能峰值',
  peakWatched: '看过峰值',
  interactionRate: '互动率',
};
const ranks = {
  wordRank: '热门词',
  emojiRank: '表情',
  speakerRank: '发言榜',
  payerRank: '贡献榜¥',
  giftRank: '礼物',
};
export function maskName(raw) {
  const chars = [...String(raw || '').trim()];
  if (!chars.length) return '匿名观众';
  if (chars.length === 1) return '*';
  if (chars.length === 2) return chars[0] + '*';
  return chars[0] + '***' + chars[chars.length - 1];
}
function durText(ms) {
  if (!ms || ms < 0) return '—';
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + '小时' + m + '分' : m + '分' + (s % 60) + '秒';
}
function cloneJson(v) {
  return JSON.parse(JSON.stringify(v));
}
export function maskEventDetail(ev, privacy = 'off') {
  const p = privacy === 'full' || privacy === 'audience' ? privacy : 'off';
  if (!ev || typeof ev !== 'object' || p === 'off') return ev;
  const out = { ...ev };
  const grp = String(out.group || '').toLowerCase();
  const type = String(out.type || '').toUpperCase();
  const s = out.structured && typeof out.structured === 'object' ? out.structured : null;
  if (grp === 'block' || type === 'ROOM_BLOCK_MSG') {
    const cnt = Number(s?.count);
    out.detail = Number.isInteger(cnt) && cnt > 0 ? `禁言${cnt}人` : '禁言事件已脱敏';
    delete out.structured;
    return out;
  }
  if (grp === 'lot' || type.startsWith('ANCHOR_LOT_')) {
    const isAward = type === 'ANCHOR_LOT_AWARD' || String(out.title || '').includes('开奖');
    const cnt = Number(s?.winnerCount || s?.awardNum);
    if (isAward) {
      out.detail = s && Number.isInteger(cnt) && cnt > 0 ? `天选开奖${cnt}人` : '天选开奖事件已脱敏';
    } else {
      out.detail = p === 'full' ? '天选事件已脱敏' : (s?.giftName ? `${s.giftName}${cnt > 0 ? ` · 共${cnt}份` : ''}` : '天选开始事件已脱敏');
    }
    delete out.structured;
    return out;
  }
  if (grp === 'pk' || type.startsWith('PK_')) {
    if (p === 'full') {
      const suffix = s ? [s.outcome, s.scoreDiff != null ? `分差${s.scoreDiff}` : ''].filter(Boolean).join(' · ') : '';
      out.detail = suffix ? `PK对手已脱敏 · ${suffix}` : 'PK对手已脱敏';
      delete out.structured;
    } else if (s) {
      // audience mode preserves anchor/opponent info while removing raw structured payload
      delete out.structured;
    }
    return out;
  }
  if (p === 'full' && (grp === 'title' || type === 'TITLE')) {
    out.detail = '标题已脱敏';
  }
  delete out.structured;
  return out;
}
function validateExportPayload(kind, data) {
  if (!Object.hasOwn(labels, kind)) throw Error('不支持的导出报告类型');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('导出数据结构无效');
  if (Array.isArray(data.items) && !Array.isArray(data.people) && !Array.isArray(data.rows)) {
    throw Error('当前为搜索候选列表，请先选择具体对象后再导出');
  }
  if (kind === 'viewer') {
    if (!Array.isArray(data.people)) throw Error('当前为搜索候选列表，请先选择具体观众后再导出画像');
  } else if (kind === 'compare') {
    if (!Array.isArray(data.rows)) throw Error('对比报告数据尚未就绪');
  } else if (kind === 'scene') {
    if (!data.id || !data.room) throw Error('单场战报数据尚未就绪');
  } else if (kind === 'period') {
    if (data.partial) throw Error('周期报告数据尚未就绪');
  }
}
export function applyPrivacy(m, privacy = 'off', options = {}) {
  const p = privacy === 'full' || privacy === 'audience' ? privacy : 'off';
  if (p === 'off') return m;
  const hideFreeText = p === 'full' && Boolean(options.hideFreeText);
  const keepBookmarks = p === 'full' && Boolean(options.keepBookmarks);
  const out = cloneJson(m);
  const roomMap = new Map();
  const sceneMap = new Map();
  const maskRoomId = r => {
    const key = String(r || '').trim();
    if (!key) return '';
    if (key === '跨房') return key;
    if (!roomMap.has(key)) roomMap.set(key, '房间' + String.fromCharCode(65 + (roomMap.size % 26)) + (roomMap.size >= 26 ? roomMap.size : ''));
    return roomMap.get(key);
  };
  const maskSceneId = id => {
    const s = String(id || '').trim();
    if (!s) return '';
    if (!sceneMap.has(s)) sceneMap.set(s, '场次' + (sceneMap.size + 1));
    return sceneMap.get(s);
  };
  const maskPersonRow = r => {
    if (!r || typeof r !== 'object') return;
    if ('user' in r && r.user) r.user = maskName(r.user);
    if ('uid' in r && r.uid) r.uid = '***';
    if ('key' in r && typeof r.key === 'string' && /^(?:uid|name|room):/.test(r.key)) r.key = '***';
    if (hideFreeText && 'text' in r && r.text) r.text = '（正文已隐藏）';
    if (p === 'full') {
      if ('room' in r && r.room) r.room = maskRoomId(r.room);
      if ('sceneId' in r && r.sceneId) r.sceneId = maskSceneId(r.sceneId);
    }
  };
  const maskEntry = x => {
    if (!x || typeof x !== 'object') return;
    if (x.user) x.user = maskName(x.user);
    if (x.uid) x.uid = '***';
    if (Array.isArray(x.names)) x.names = x.names.map(maskName);
    if (Array.isArray(x.nameHistory)) x.nameHistory.forEach(n => { if (n && n.name) n.name = maskName(n.name); });
    for (const k of ['speakerRank', 'payerRank', 'scHighlights', 'highlights', 'guardHighlights', 'scs']) {
      if (Array.isArray(x[k])) x[k].forEach(maskPersonRow);
    }
    if (Array.isArray(x.events)) {
      x.events = x.events.map(ev => maskEventDetail(ev, p));
    }
    if (p === 'full') {
      if (x.room) x.room = maskRoomId(x.room);
      if (x.id) x.id = maskSceneId(x.id);
      if (Array.isArray(x.scenes)) x.scenes = x.scenes.map(maskSceneId);
      if (x.anchorName) x.anchorName = maskName(x.anchorName);
      if (x.title) x.title = '场次标题已脱敏';
      if (Array.isArray(x.titleHistory)) x.titleHistory = x.titleHistory.map(t => ({ ...t, title: '标题已脱敏' }));
      if (x.medal && x.medal.name) x.medal.name = '***';
      if (x.medal && x.medal.room) x.medal.room = maskRoomId(x.medal.room);
      if (Array.isArray(x.footprints)) x.footprints.forEach(f => { if (f && f.room) f.room = maskRoomId(f.room); });
      if (!keepBookmarks) {
        if (Array.isArray(x.bookmarks)) x.bookmarks = [];
        if ('note' in x) x.note = '';
      }
    }
  };
  // Recursive safety net for any nested structured fields across the entire payload.
  const scrubRecursive = (node, parentKey = '') => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) scrubRecursive(item, parentKey);
      return;
    }
    if ('uid' in node && node.uid && node.uid !== '***') node.uid = '***';
    if ('user' in node && typeof node.user === 'string' && node.user && !/^匿名观众$|^\*$|\*\*\*/.test(node.user)) {
      node.user = maskName(node.user);
    }
    if (p === 'full') {
      if ('room' in node && typeof node.room === 'string' && node.room && !/^房间[A-Z]\d*$|^跨房$/.test(node.room)) {
        node.room = maskRoomId(node.room);
      }
      if ('sceneId' in node && typeof node.sceneId === 'string' && node.sceneId && !/^场次\d+$/.test(node.sceneId)) {
        node.sceneId = maskSceneId(node.sceneId);
      }
      if ('anchorName' in node && typeof node.anchorName === 'string' && node.anchorName && !/^\*$|\*\*\*/.test(node.anchorName)) {
        node.anchorName = maskName(node.anchorName);
      }
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'notes' || k === 'version' || k === 'exportedAt' || k === 'privacy') continue;
      if (v && typeof v === 'object') scrubRecursive(v, k);
    }
  };
  if (p === 'full') {
    if (out.scope.room) out.scope.room = maskRoomId(out.scope.room);
    if (Array.isArray(out.scope.rooms)) out.scope.rooms = out.scope.rooms.map(maskRoomId);
    if (Array.isArray(out.scope.scenes)) out.scope.scenes = out.scope.scenes.map(maskSceneId);
  }
  const d = out.data;
  if (d) {
    for (const x of (d.rows || d.people || [d])) maskEntry(x);
    if (p === 'full' && Array.isArray(d.pairs)) {
      d.pairs.forEach(pair => {
        if (pair.a) pair.a = maskRoomId(pair.a);
        if (pair.b) pair.b = maskRoomId(pair.b);
      });
    }
    scrubRecursive(d);
  }
  out.privacy = p;
  out.privacyOptions = { hideFreeText, keepBookmarks };
  out.notes = [
    ...(out.notes || []),
    p === 'full'
      ? ('已启用全部脱敏（房间号、主播名、场次ID、PK对手及观众昵称与UID均已打码，禁言/中奖名单已隐去身份，自定义书签与备注默认隐藏' + (hideFreeText ? '，SC正文已隐藏' : '；注意：SC正文等自由输入内容未自动匿名，如需隐藏可勾选隐藏正文') + '）。')
      : '已启用仅观众脱敏（观众昵称与UID已打码，禁言/中奖名单已隐去身份；保留主播与房间信息；注意：弹幕/SC正文、自定义书签与备注为自由文本，可能包含个人信息）。'
  ];
  return out;
}
const format = (x) =>
  x == null
    ? '—'
    : typeof x === 'number'
      ? x.toLocaleString('zh-CN', { maximumFractionDigits: 3 })
      : String(x);
const safe = (x) =>
  format(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replace(/[\r\n]+/g, ' ')
    .replace(/([\\|`*_[\]])/g, '\\$1');
const date = (x) => (x ? new Date(x + 28800000).toISOString().slice(0, 16).replace('T', ' ') : '');
const caption = (x) =>
  x.user
    ? x.user + ' · UID ' + (x.uid || '未知')
    : x.id
      ? date(x.startedAt) + ' · ' + (x.title || x.id)
      : '房间' + x.room;
const entries = (d) => d.rows || d.people || [d];
const name = (x) => x.word || x.user || x.name || x.uid || x.key;
const baseNotes = [
  '北京时间，区间左闭右开。金额为归档人民币面值。',
  '发言人数含昵称估计。互动率为发言人数除以在线峰值，缺失显示—。',
  '在线峰值/高能峰值/看过峰值自v2.3.0起按分钟最大观测值归档，历史早期场次仍以原已保存分钟采样为准。',
];
function buildNotes(kind, data) {
  const list = [...baseNotes];
  if (kind === 'scene' && data) {
    const total = Number(data.chatTotal ?? data.chats) || 0;
    const sampled = Number(data.chatSampleSize ?? total) || 0;
    if (data.wordSampled && total > sampled) {
      list.push(`本场热词与表情榜采用采样统计：已分析最近${format(sampled)}/${format(total)}条弹幕（其余KPI为全量统计）。`);
    } else if (total > 0) {
      list.push(`本场热词与表情榜已完整分析全部${format(total)}条弹幕。`);
    }
  } else if (kind === 'viewer' && Array.isArray(data?.people)) {
    const anySampled = data.people.some(p => p.contentSampled);
    list.push(anySampled ? '画像内容榜受20,000条上限采样限制，其余场次与金额指标为全量统计。' : '画像内容榜已覆盖当前范围内全部发言（单人上限20,000条）。');
  } else {
    list.push('画像内容榜最多分析最近20,000条发言。');
  }
  return list;
}
export function model(kind, room, data, options = {}) {
  validateExportPayload(kind, data);
  const m = {
    version: '2.3.0',
    exportedAt: new Date().toISOString(),
    scope: {
      kind,
      room,
      rooms: data.pairs ? data.rows.map((x) => x.room) : undefined,
      scenes: data.rows?.map((x) => x.id).filter(Boolean) || (kind === 'scene' && data.id ? [data.id] : undefined),
      period: data.period,
      from: data.from,
      to: data.effectiveTo ?? data.to,
      viewerScope: data.scope,
    },
    notes: buildNotes(kind, data),
    data,
  };
  return applyPrivacy(m, options.privacy || 'off', options);
}
function title(m) {
  const anchor = m.scope.kind === 'scene' && m.data?.anchorName ? m.data.anchorName + ' · ' : '';
  return labels[m.scope.kind] + ' · ' + anchor + (m.scope.rooms?.join(' / ') || m.scope.room || '跨房');
}
function subtitle(m) {
  return [date(m.scope.from), date(m.scope.to)].filter(Boolean).join(' — ') || '所选归档范围';
}
export function markdown(m) {
  const lines = ['# ' + title(m), subtitle(m), '生成于' + m.exportedAt];
  function table(headers, rows) {
    lines.push(
      '',
      '| ' + headers.join(' | ') + ' |',
      '| ' + headers.map(() => '---').join(' | ') + ' |',
      ...rows.map((row) => '| ' + row.map(safe).join(' | ') + ' |'),
      '',
    );
  }
  for (const x of entries(m.data)) {
    lines.push('', '## ' + safe(caption(x)));
    table(
      ['指标', '本期', '上期', '变化量', '环比'],
      Object.entries(kpis)
        .filter(([key]) => key in x)
        .map(([k, label]) => {
          const c = x.changes?.[k];
          return [
            label,
            x[k],
            x.previous?.[k],
            c?.delta,
            !c ? '—' : c.rate == null ? '新增' : format(c.rate * 100) + '%',
          ];
        }),
    );
    if (x.effectiveDurationMs != null || x.coverageRatio != null || x.observedCoverageRatio != null) {
      const covText = x.coverageUncertain
        ? '未知' + (x.observedCoverageRatio != null ? '（截至停采' + (x.observedCoverageRatio * 100).toFixed(1) + '%）' : '')
        : x.coverageRatio != null ? (x.coverageRatio * 100).toFixed(1) + '%' : '—';
      table(['场次概览', '数值'], [
        ['有效时长', durText(x.effectiveDurationMs ?? x.durationMs)],
        ['采集覆盖率', covText],
        ...(x.tags?.length && typeof x.tags[0] === 'string' ? [['场次标签', x.tags.join(' / ')]] : []),
      ]);
    }
    if (x.note) lines.push('> ' + safe(x.note.slice(0, 500)));
    if (x.tags?.length && typeof x.tags[0] === 'object')
      table(
        ['标签', '依据'],
        x.tags.map((t) => [t.label, t.reason]),
      );
    if (x.peaks?.length)
      table(
        ['高能峰值', '时间', '弹幕', '营收¥'],
        x.peaks.map((pk) => [pk.metric === 'yuan' ? '营收峰值' : '弹幕峰值', pk.label, pk.chats, pk.yuan]),
      );
    if (x.bookmarks?.length)
      table(
        ['时间点书签', '分类', '说明'],
        x.bookmarks.map((bm) => [date(bm.at) + ' ' + bm.label, bm.category || '其他', bm.note || '']),
      );
    if (x.scHighlights?.length)
      table(
        ['高额SC', '观众', '金额¥', '留言'],
        x.scHighlights.map((sc) => [date(sc.time), sc.user || '匿名', sc.price, sc.text || '']),
      );
    for (const [k, label] of Object.entries(ranks))
      if (x[k]?.length)
        table(
          [label, '数值'],
          x[k].map((r) => [name(r), r.yuan ?? r.count]),
        );
    if (x.trend)
      table(
        ['时段', '弹幕', '营收¥'],
        x.trend.map((r) => [r.label, r.chats, r.yuan]),
      );
  }
  if (m.data.pairs)
    table(
      ['房间A', '房间B', '共同UID'],
      m.data.pairs.map((x) => [x.a, x.b, x.count]),
    );
  return [...lines, '## 统计口径', ...(m.notes || baseNotes)].join('\n\n').replace(/\|\n\n\|/g, '|\n|');
}
function shortAxisLabel(raw, period) {
  const s = String(raw || '');
  if (period === 'month' && /^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(5);
  if (period === 'week' && /^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(5);
  return s;
}
function axisUnitText(x, period, kind) {
  if (kind === 'scene') return '横轴：北京时间（场内时段） · 纵轴：弹幕数（条）';
  if (!x.trend) return '横轴：北京时间（小时） · 纵轴：弹幕数（条）';
  const xUnit = period === 'day' ? '时段（小时）' : period === 'year' ? '月份' : '日期';
  return '横轴：' + xUnit + ' · 纵轴：弹幕数（条）';
}
function compactTick(v) {
  if (v >= 10000) return (v / 10000).toFixed(v % 10000 === 0 ? 0 : 1) + '万';
  return Math.round(v).toLocaleString('zh-CN');
}
export async function png(m) {
  await document.fonts.ready;
  const styles = getComputedStyle(document.documentElement),
    color = (k) => styles.getPropertyValue('--' + k).trim();
  const canvas = document.createElement('canvas'),
    ctx = canvas.getContext('2d'),
    W = 780,
    ops = [];
  let y = 34;
  function text(str, x, top, size = 17, c = 'text', max = 694, bold = false, align = 'left') {
    ops.push(() => {
      ctx.fillStyle = color(c);
      ctx.font = (bold ? 'bold ' : '') + size + 'px "Microsoft YaHei", sans-serif';
      ctx.textBaseline = 'top';
      ctx.textAlign = align;
      let s = String(str).slice(0, 180);
      if (ctx.measureText(s).width > max) {
        while (s.length && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
        s += '…';
      }
      ctx.fillText(s, x, top);
      ctx.textAlign = 'left';
    });
  }
  function rect(x, top, w, h, c) {
    ops.push(() => {
      ctx.fillStyle = color(c);
      ctx.beginPath();
      ctx.roundRect(x, top, w, h, Math.min(12, h / 2, w / 2));
      ctx.fill();
    });
  }
  text('BILIBILI / LIVE TOOLBOX · ARCHIVE', 36, y, 15, 'accent', 700, true);
  y += 34;
  text(title(m), 36, y, 31, 'text', 700, true);
  y += 50;
  text(subtitle(m), 36, y, 16, 'muted');
  y += 44;
  const items = entries(m.data);
  for (const x of items.slice(0, 12)) {
    if (y > 6000) {
      text('更多结果请查看JSON', 36, y);
      y += 44;
      break;
    }
    text(caption(x), 36, y, 21, 'text', 700, true);
    y += 40;
    if (x.effectiveDurationMs != null || x.coverageRatio != null || x.observedCoverageRatio != null) {
      const covStr = x.coverageUncertain
        ? '覆盖率未知' + (x.observedCoverageRatio != null ? '(停采前' + (x.observedCoverageRatio * 100).toFixed(1) + '%)' : '')
        : x.coverageRatio != null ? '采集覆盖' + (x.coverageRatio * 100).toFixed(1) + '%' : '';
      const metaLine = ['有效时长' + durText(x.effectiveDurationMs ?? x.durationMs), covStr, x.tags?.length && typeof x.tags[0] === 'string' ? '标签：' + x.tags.join(' · ') : ''].filter(Boolean).join(' ｜ ');
      text(metaLine, 36, y, 14, 'muted', 708);
      y += 28;
    }
    const tiles = Object.entries(kpis).filter(([k]) => k in x && x[k] != null);
    tiles.forEach(([k, label], i) => {
      const left = 36 + (i % 3) * 240,
        top = y + Math.floor(i / 3) * 102;
      rect(left, top, 228, 90, 'surface-solid');
      text(label, left + 15, top + 13, 14, 'muted');
      const disp = k === 'interactionRate' ? (x[k] * 100).toFixed(1) + '%' : format(x[k]);
      text(disp, left + 15, top + 40, 23, i ? 'text' : 'accent', 196, true);
    });
    y += Math.ceil(tiles.length / 3) * 102 + 14;
    if (x.tags?.length && typeof x.tags[0] === 'object') {
      text(x.tags.map((t) => t.label).join(' · '), 36, y, 17, 'accent');
      y += 38;
    }
    const series = x.trend?.map((r) => r.chats) || x.hours;
    const xLabels = x.trend
      ? x.trend.map((r) => shortAxisLabel(r.label, m.scope.period))
      : Array.from({ length: series?.length || 0 }, (_, i) => i + '时');
    if (series?.length) {
      text('弹幕趋势 · ' + (m.scope.kind === 'scene' ? '全场时间轴' : x.trend ? '周期内' : '24小时分布'), 36, y, 18, 'text', 360, true);
      text(axisUnitText(x, m.scope.period, m.scope.kind), 744, y + 3, 12, 'muted', 340, false, 'right');
      y += 32;
      const top = y,
        cardH = 228,
        plotLeft = 104,
        plotRight = 724,
        plotTop = top + 34,
        plotBottom = top + 186,
        plotW = plotRight - plotLeft,
        plotH = plotBottom - plotTop;
      const maxVal = Math.max(0, ...series);
      const peak = Math.max(1, maxVal);
      const peakIdx = series.indexOf(maxVal);
      rect(36, top, 708, cardH, 'surface-solid');
      ops.push(() => {
        const muted = color('muted') || '#9ca3af';
        const blue = color('blue') || '#387cdc';
        const pink = color('pink') || '#ee5982';
        ctx.font = '12px "Microsoft YaHei", sans-serif';
        ctx.textBaseline = 'middle';
        // Y-axis gridlines and ticks
        for (let step = 0; step <= 4; step++) {
          const val = (peak * step) / 4;
          const py = plotBottom - (plotH * step) / 4;
          ctx.save();
          ctx.strokeStyle = muted;
          ctx.globalAlpha = step === 0 ? 0.35 : 0.18;
          ctx.lineWidth = 1;
          if (step > 0) ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(plotLeft, py);
          ctx.lineTo(plotRight, py);
          ctx.stroke();
          ctx.restore();
          ctx.fillStyle = muted;
          ctx.textAlign = 'right';
          ctx.fillText(compactTick(val), plotLeft - 10, py);
        }
        // Y-axis unit label
        ctx.fillStyle = muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('弹幕（条）', 48, top + 12);

        // Compute coordinates
        const coords = series.map((v, i) => [
          series.length === 1 ? plotLeft + plotW / 2 : plotLeft + (plotW * i) / (series.length - 1),
          plotBottom - (plotH * v) / peak,
        ]);

        // Area gradient fill
        if (coords.length > 1) {
          ctx.save();
          const grad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
          grad.addColorStop(0, blue);
          grad.addColorStop(1, 'transparent');
          ctx.globalAlpha = 0.22;
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(coords[0][0], plotBottom);
          for (const [cx, cy] of coords) ctx.lineTo(cx, cy);
          ctx.lineTo(coords.at(-1)[0], plotBottom);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Line stroke
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = blue;
        ctx.lineWidth = 2.6;
        ctx.lineJoin = 'round';
        coords.forEach(([cx, cy], i) => (i === 0 ? ctx.moveTo(cx, cy) : ctx.lineTo(cx, cy)));
        ctx.stroke();
        ctx.restore();

        // Peak point highlight
        if (maxVal > 0 && coords[peakIdx]) {
          const [px, py] = coords[peakIdx];
          ctx.save();
          ctx.fillStyle = pink;
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
          ctx.textBaseline = 'bottom';
          ctx.textAlign = px > plotRight - 110 ? 'right' : px < plotLeft + 110 ? 'left' : 'center';
          ctx.fillText('峰值' + format(maxVal) + '条', px, Math.max(top + 24, py - 8));
          ctx.restore();
        }

        // X-axis labels (up to 6 evenly spaced, always including first and last)
        const count = xLabels.length;
        const indices = new Set([0, count - 1]);
        const ticks = Math.min(6, count);
        for (let k = 1; k < ticks - 1; k++) indices.add(Math.round((k * (count - 1)) / (ticks - 1)));
        ctx.fillStyle = muted;
        ctx.font = '12px "Microsoft YaHei", sans-serif';
        ctx.textBaseline = 'top';
        for (const i of [...indices].sort((a, b) => a - b)) {
          const cx = coords[i][0];
          ctx.textAlign = i === 0 ? 'left' : i === count - 1 ? 'right' : 'center';
          ctx.fillText(xLabels[i], cx, plotBottom + 10);
        }
        ctx.textAlign = 'left';
      });
      y += cardH + 22;
    }
    if (x.peaks?.length) {
      text('高能峰值时刻', 36, y, 19, 'text', 650, true);
      y += 34;
      for (const pk of x.peaks.slice(0, 6)) {
        const tag = pk.metric === 'yuan' ? '营收峰值' : '弹幕峰值';
        const val = pk.metric === 'yuan' ? '¥' + format(pk.yuan) : format(pk.chats) + '条弹幕';
        text(pk.label + ' · ' + tag + ' · ' + val, 36, y, 15, pk.metric === 'yuan' ? 'accent' : 'text', 708);
        y += 26;
      }
      y += 12;
    }
    if (x.bookmarks?.length) {
      text('时间点书签', 36, y, 19, 'text', 650, true);
      y += 34;
      for (const bm of x.bookmarks.slice(0, 8)) {
        text(date(bm.at).slice(11) + ' [' + (bm.category || '其他') + '] ' + bm.label, 36, y, 15, 'text', 708);
        y += 26;
      }
      y += 12;
    }
    if (x.scHighlights?.length) {
      text('高额SC摘录', 36, y, 19, 'text', 650, true);
      y += 34;
      for (const sc of x.scHighlights.slice(0, 6)) {
        text('¥' + format(sc.price) + ' · ' + (sc.user || '匿名') + '：' + (sc.text || ''), 36, y, 15, 'text', 708);
        y += 26;
      }
      y += 12;
    }
    for (const [key, label] of Object.entries(ranks)) {
      const rows = x[key]?.slice(0, 10);
      if (!rows?.length) continue;
      text(label, 36, y, 19, 'text', 650, true);
      y += 38;
      const max = Math.max(1, ...rows.map((r) => r.yuan ?? r.count));
      for (const r of rows) {
        const v = r.yuan ?? r.count;
        text(name(r), 36, y, 16, 'text', 206);
        rect(256, y + 6, (350 * v) / max, 9, 'pink');
        text(format(v), 624, y, 16, 'text', 120);
        y += 31;
      }
      y += 20;
    }
  }
  if (items.length > 12) {
    text('仅展示前12项，完整数据见JSON', 36, y);
    y += 36;
  }
  for (const line of (m.notes || baseNotes)) {
    text(line, 36, y, 14, 'muted');
    y += 25;
  }
  text('Bilibili Live Toolbox · v' + m.version + ' / ' + m.exportedAt, 36, y, 14, 'muted');
  y += 56;
  canvas.width = W * 2;
  canvas.height = y * 2;
  ctx.scale(2, 2);
  ctx.fillStyle = color('bg');
  ctx.fillRect(0, 0, W, y);
  for (const op of ops) op();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error('长图生成失败'))), 'image/png'),
  );
}
