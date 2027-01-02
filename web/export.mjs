const labels = { period: '周期报告', compare: '多场与跨房对比', viewer: '观众画像' };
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
const notes = [
  '北京时间，区间左闭右开。金额为归档人民币面值。',
  '发言人数含昵称估计。互动率为发言人数除以在线峰值，缺失显示—。',
  '画像内容榜最多分析最近20,000条发言。',
];
export function model(kind, room, data) {
  return {
    version: '2.1.0',
    exportedAt: new Date().toISOString(),
    scope: {
      kind,
      room,
      rooms: data.pairs ? data.rows.map((x) => x.room) : undefined,
      scenes: data.rows?.map((x) => x.id).filter(Boolean),
      period: data.period,
      from: data.from,
      to: data.effectiveTo ?? data.to,
      viewerScope: data.scope,
    },
    notes,
    data,
  };
}
function title(m) {
  return labels[m.scope.kind] + ' · ' + (m.scope.rooms?.join(' / ') || m.scope.room);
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
    if (x.tags?.length)
      table(
        ['标签', '依据'],
        x.tags.map((t) => [t.label, t.reason]),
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
  return [...lines, '## 统计口径', ...notes].join('\n\n').replace(/\|\n\n\|/g, '|\n|');
}
function shortAxisLabel(raw, period) {
  const s = String(raw || '');
  if (period === 'month' && /^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(5);
  if (period === 'week' && /^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(5);
  return s;
}
function axisUnitText(x, period) {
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
    const tiles = Object.entries(kpis).filter(([k]) => k in x);
    tiles.forEach(([k, label], i) => {
      const left = 36 + (i % 3) * 240,
        top = y + Math.floor(i / 3) * 102;
      rect(left, top, 228, 90, 'surface-solid');
      text(label, left + 15, top + 13, 14, 'muted');
      text(format(x[k]), left + 15, top + 40, 23, i ? 'text' : 'accent', 196, true);
    });
    y += Math.ceil(tiles.length / 3) * 102 + 14;
    if (x.tags?.length) {
      text(x.tags.map((t) => t.label).join(' · '), 36, y, 17, 'accent');
      y += 38;
    }
    const series = x.trend?.map((r) => r.chats) || x.hours;
    const xLabels = x.trend
      ? x.trend.map((r) => shortAxisLabel(r.label, m.scope.period))
      : Array.from({ length: series?.length || 0 }, (_, i) => i + '时');
    if (series?.length) {
      text('弹幕趋势 · ' + (x.trend ? '周期内' : '24小时分布'), 36, y, 18, 'text', 360, true);
      text(axisUnitText(x, m.scope.period), 744, y + 3, 12, 'muted', 340, false, 'right');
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
  for (const line of notes) {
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
