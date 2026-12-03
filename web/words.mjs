// A–Z collation from the supplied v1.5.3 userscript (GPL-3.0).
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
function parseCustomList(raw) {
    const seen = new Map();
    for (const part of String(raw || '').split(/[\r\n,，、;；]+/)) {
        const word = part.normalize('NFKC').trim().replace(/\s+/g, ' ');
        if (!word || word.length > 24) continue;
        const key = word.toLowerCase();
        if (!seen.has(key)) seen.set(key, word);
    }
    return [...seen.values()];
}
function normalizeDict(raw) { return sortWordsAlphaPinyin(parseCustomList(raw)).join('\n'); }
export { sortWordsAlphaPinyin, getWordInitialLetter, parseCustomList, normalizeDict };
