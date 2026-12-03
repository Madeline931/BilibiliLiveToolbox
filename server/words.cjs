'use strict';
// Adapted from the supplied v1.5.3 userscript (GPL-3.0).

const normalize = (text) => String(text || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 拼音首字母与中英统一 A-Z 排序（基于浏览器原生 ICU zh-Hans-CN-u-co-pinyin）
const pinyinCollator = (() => {
    try { return new Intl.Collator('zh-Hans-CN-u-co-pinyin', { sensitivity: 'base' }); }
    catch { return new Intl.Collator('zh-CN', { sensitivity: 'base' }); }
})();
const PINYIN_BOUNDS = [
    ['A', '阿'], ['B', '八'], ['C', '擦'], ['D', '咑'], ['E', '妸'], ['F', '发'],
    ['G', '旮'], ['H', '哈'], ['J', '丌'], ['K', '咔'], ['L', '垃'], ['M', '妈'],
    ['N', '拿'], ['O', '噢'], ['P', '妑'], ['Q', '七'], ['R', '呥'], ['S', '仨'],
    ['T', '他'], ['W', '屲'], ['X', '夕'], ['Y', '丫'], ['Z', '帀']
];

function getWordInitialLetter(word) {
    const ch = String(word || '').trim()[0] || '';
    if (/^[a-zA-Z]$/.test(ch)) return ch.toUpperCase();
    if (/^[\u4e00-\u9fff]$/.test(ch)) {
        for (let i = PINYIN_BOUNDS.length - 1; i >= 0; i--) {
            if (pinyinCollator.compare(ch, PINYIN_BOUNDS[i][1]) >= 0) return PINYIN_BOUNDS[i][0];
        }
        return 'A';
    }
    return '#';
}

function sortWordsAlphaPinyin(list) {
    return [...list].sort((a, b) => {
        const ia = getWordInitialLetter(a);
        const ib = getWordInitialLetter(b);
        const ba = ia === '#' ? '{' : ia;
        const bb = ib === '#' ? '{' : ib;
        if (ba !== bb) return ba.localeCompare(bb);
        return pinyinCollator.compare(a, b);
    });
}

const wordSegmenter = typeof Intl?.Segmenter === 'function'
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : null;
const SINGLE_CHAR_MEMES = new Set([
    '草', '牛', '绝', '赢', '寄', '典', '孝', '急', '绷', '乐', '冲', '赞',
    '润', '燃', '爽', '香', '菜', '强', '帅', '美', '萌', '稳', '爱', '哭', '笑', '懂',
    '唐', '麻', '串', '鼠', '盒', '批', '爆', '炸', '溜', '危', '惨', '泪', '顶', '滚', '爬', '爹', '假', '真'
]);
// 常见直播网络梗、谐音词与固定短语（按长度降序优先整词匹配，避免被通用分词器拆散或丢弃）
const LIVE_SLANG_PHRASES = [
    '差不多得了', '太有生活了', '太抽象了', '真绷不住', '你诗人啊', '你是人啊',
    '牛魔酬宾', '蚌埠住了', '汗流浃背', '阿米诺斯', '太幽默了', '有一说一',
    '阴阳怪气', '啊对对对', '真的假的', '难绷死了', '这是否', '活全家',
    '带节奏', '查成分', '乐子人', '小黑子', '纯路人', '典中典', '赢麻了',
    '开香槟', '好家伙', '逆大天', '太草了', '哈基米', '叮咚鸡', '大狗叫',
    '绷不住', '笑死了', '燃尽了', '何意味', '含金量', '孩子们', '想你了',
    '不是人', '诗人啊', '破大防', '真下头', '不好说', '懂完了', '老资历',
    '玉玉症', '串麻了', '唐完了', '爆金币', '打螺丝', '小仙女', '沸羊羊',
    '回旋镖', '太典了', '太乐了', '太急了', '太孝了', '太唐了', '太纯了',
    '丈育', '扎啤', '杜甫', '飞舞', '罕见', '也够', '牛魔',
    '难绷', '好似', '神人', '小丑', '乐子', '串子', '反串', '帆船',
    '结晶', '唐氏', '唐人', '逆天', '哈人', '抽象', '纯良', '铸币',
    '猪鼻', '弱智', '狗叫', '红温', '玉玉', '爆了', '炸了', '燃尽',
    '破防', '急了', '急眼', '黑子', '洗地', '孝子', '开盒', '成分',
    '节奏', '离谱', '幽默', '牢大', '曼巴', '肘击', '笑死', '绝了',
    '牛逼', '牛批', '卧槽', '我超', '草生', '生草', '好活', '整活',
    '烂活', '狠活', '锐评', '狠狠', '寄了', '麻了', '急死', '绷死',
    '纯唐', '纯度', '啥比', '傻逼', '沙壁', '煞笔', '出生', '畜生',
    '初生', '孝死', '乐死', '典死', '龟男', '舔狗', '塔了', '进厂',
    '爆米', '米线', '底线', '滑坡', '虚空', '对线', '冲塔', '起飞',
    '下头', '上头', '难评', '懂王', '资历', '小登', '老登', '中登',
    '大登', '鼠鼠', '发电', '发癫', '确实'
].sort((a, b) => b.length - a.length);
const LIVE_SLANG_RE = new RegExp(
    LIVE_SLANG_PHRASES.map(escapeRegExp).join('|'),
    'g'
);
// 常见直播英文/拼音缩写（即使紧贴中文也能完整识别，大小写归一化为小写）
const ASCII_SLANG_RE = /(?:^|[^a-z0-9_])(iceb|ylg|slg|wdnmd|nmsl|yygq|xswl|awsl|yyds|u1s1|gachi|ciallo|mana|emmm|woc|tql|mmr|mxz|xdz|ljt|cnm|xdm|hxd|afk|mvp|wtf|omg|lol|qaq|qwq|awa|orz|otz|bro|fw|sb|nt|zz|xs|bd|dd|ky|op|sz|lj|rn|nb|ks|gg|ez|sc|pk|v8)(?=$|[^a-z0-9_])/gi;
const WORD_STOP = new Set([
    '这个', '那个', '什么', '怎么', '为什么', '就是', '不是', '可以', '没有', '一下',
    '一个', '已经', '还是', '或者', '因为', '所以', '但是', '不过', '如果', '这样',
    '那样', '自己', '我们', '你们', '他们', '这里', '那里', '现在', '时候', '感觉',
    '其实', '应该', '可能', '觉得', '真的', '有点', '这么', '那么', '然后', '比较',
    'the', 'and', 'for', 'are', 'you', 'this', 'that', 'with', 'is', 'am', 'it',
    'in', 'on', 'to', 'of', 'at', 'by', 'or', 'an', 'as', 'so', 'do', 'if', 'no', 'be'
]);

// 全局用户自定义专属分词词库 & 忽略词（所有直播间共用，按中英统一 A-Z 拼音排序保存，按长度降序优先匹配）
let customWordsRaw = '';
let ignoreWordsRaw = '';
let customWordsSorted = [];
let ignoreWordsSorted = [];
let customWordsList = [];
let customWordCanonical = new Map();
let customWordRe = null;
let customIgnoreSet = new Set();

function parseCustomList(raw) {
    const seen = new Map();
    for (const part of String(raw || '').split(/[\r\n,，、;；]+/)) {
        const w = normalize(part);
        if (!w || w.length > 24) continue;
        const key = w.toLowerCase();
        if (!seen.has(key)) seen.set(key, w);
    }
    return [...seen.values()];
}

function compileCustomDict(wordsRaw, ignoreRaw) {
    customWordsSorted = sortWordsAlphaPinyin(parseCustomList(wordsRaw));
    ignoreWordsSorted = sortWordsAlphaPinyin(parseCustomList(ignoreRaw));
    customWordsRaw = customWordsSorted.join('\n');
    ignoreWordsRaw = ignoreWordsSorted.join('\n');
    customWordsList = [...customWordsSorted].sort((a, b) => b.length - a.length);
    customWordCanonical = new Map(customWordsList.map(w => [w.toLowerCase(), w]));
    customWordRe = customWordsList.length
        ? new RegExp(customWordsList.map(escapeRegExp).join('|'), 'gi')
        : null;
    customIgnoreSet = new Set(ignoreWordsSorted.map(w => w.toLowerCase()));
}
function normalizeWordToken(raw) {
    let w = String(raw || '').trim().toLowerCase();
    if (!w) return '';
    if (/^哈{2,}$/.test(w)) return w.length >= 3 ? '哈哈哈' : '哈哈';
    if (/^6{3,}$/.test(w)) return '666';
    if (/^23{2,}$/.test(w)) return '2333';
    if (/^w{3,}$/.test(w)) return 'www';
    if (/^e+m{2,}$/.test(w)) return 'emmm';
    if (/^a{3,}$/.test(w) || /^啊{3,}$/.test(w)) return '啊啊啊';
    if (/^草{2,}$/.test(w)) return '草';
    if (/^\d+$/.test(w) && w.length < 2) return '';
    if (w.length === 1) return SINGLE_CHAR_MEMES.has(w) ? w : '';
    if (w.length > 16 || WORD_STOP.has(w) || customIgnoreSet.has(w)) return '';
    return w;
}

function extractWords(text, imageOnly = false) {
    if (imageOnly || !text) return [];
    let cleaned = normalize(text)
        .replace(/\[(?:UPOWER|UP)_\d+_[^\]\n]{1,100}\]/gi, ' ')
        .replace(/\b(?:room|official|emoji)_\d+(?:_\d+)*\b/gi, ' ')
        .replace(/\[[^\]\s]{1,16}\]/g, ' ')
        .trim();
    if (!cleaned) return [];
    const unique = new Set();

    // 0. 最高优先级：用户全局自定义专属分词表（按长度降序整词提取，例如「小松绿」）
    if (customWordRe) {
        cleaned = cleaned.replace(customWordRe, (matched) => {
            const canon = customWordCanonical.get(matched.toLowerCase()) || matched;
            if (!customIgnoreSet.has(canon.toLowerCase())) unique.add(canon);
            return ' ';
        });
    }

    // 1. 单个或多个问号识别（NFKC 已将全角「？」归一化为半角「?」）
    if (/\?{2,}/.test(cleaned)) {
        if (!customIgnoreSet.has('？？？') && !customIgnoreSet.has('???')) unique.add('？？？');
        cleaned = cleaned.replace(/\?{2,}/g, ' ');
    }
    if (/^\s*\?\s*$/.test(cleaned) || /(?:^|\s)\?(?:\s|$)/.test(cleaned)) {
        if (!customIgnoreSet.has('？') && !customIgnoreSet.has('?')) unique.add('？');
        cleaned = cleaned.replace(/(?:^|\s)\?(?=\s|$)/g, ' ');
    }

    // 2. 优先归并 B站高频连打热词，避免分词器把“哈哈哈哈哈”切碎
    const memeRules = [
        [/哈{3,}/g, '哈哈哈'],
        [/6{3,}/g, '666'],
        [/23{2,}/g, '2333'],
        [/\bw{3,}\b/gi, 'www'],
        [/\be+m{2,}\b/gi, 'emmm'],
        [/啊{3,}/g, '啊啊啊'],
        [/草{2,}/g, '草']
    ];
    for (const [re, label] of memeRules) {
        if (re.test(cleaned)) {
            if (!customIgnoreSet.has(label.toLowerCase())) unique.add(label);
            cleaned = cleaned.replace(re, ' ');
        }
    }

    // 3. 常见直播英文/拼音缩写优先提取（兼容“纯iceb”“这ylg”等中英混排）
    cleaned = cleaned.replace(ASCII_SLANG_RE, (full, token) => {
        const lower = token.toLowerCase();
        if (!customIgnoreSet.has(lower)) unique.add(lower);
        return full.slice(0, full.length - token.length) + ' ';
    });

    // 4. 常见直播网络梗/谐音词典整词提取（防止“丈育”“也够”“牛魔”“你诗人啊”等被拆散）
    cleaned = cleaned.replace(LIVE_SLANG_RE, (matched) => {
        if (!customIgnoreSet.has(matched.toLowerCase())) unique.add(matched);
        return ' ';
    });

    // 5. 其余文本交由分词器补充常规热词
    if (wordSegmenter) {
        for (const seg of wordSegmenter.segment(cleaned)) {
            if (!seg.isWordLike) continue;
            const token = normalizeWordToken(seg.segment);
            if (token) unique.add(token);
        }
    } else {
        const matches = cleaned.match(/[a-zA-Z0-9_]{2,16}|[\u4e00-\u9fa5]{1,4}/g) || [];
        for (const m of matches) {
            const token = normalizeWordToken(m);
            if (token) unique.add(token);
        }
    }
    return [...unique];
}
module.exports = { compileCustomDict, extractWords, getWordInitialLetter, parseCustomList, sortWordsAlphaPinyin };
