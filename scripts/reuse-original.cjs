'use strict';

// Reuses GPL-3.0 code from the supplied v1.5.3 userscript.
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..');
const lines = readFileSync(process.argv[2], 'utf8').split(/\r?\n/);
if (lines.length < 11472 || !lines[3].includes('1.5.3')) throw Error('Expected the original v1.5.3 source');
const section = (start, end, spaces) => lines.slice(start - 1, end).map(line => line.replace(new RegExp('^ {' + spaces + '}'), '')).join('\n');
const save = (file, body) => writeFileSync(join(root, file),
    "'use strict';\n// Adapted from the supplied v1.5.3 userscript (GPL-3.0).\n\n" + body + '\n');

save('server/original-config.cjs', section(134, 151, 4) + '\nmodule.exports = { CONFIG_SCHEMA };');
save('server/words.cjs', section(2612, 2730, 8) + '\n' + section(2734, 2824, 8) +
    '\nmodule.exports = { compileCustomDict, extractWords, getWordInitialLetter, parseCustomList, sortWordsAlphaPinyin };');
save('server/original-events.cjs', [
    section(549, 552, 4), section(615, 649, 4), section(3812, 3818, 8),
    'function createEventParser(readConfig) {',
    '    const Config = { get: readConfig };',
    '    const decoder = new TextDecoder();',
    "    const LOG_PREFIX = '[直播工具箱]';",
    '    const giftCatalogById = new Map(), giftCatalogByName = new Map(), seenComboIds = new Map();',
    "    const UserBadgeCache = createBadgeCache();",
    section(3491, 3543, 4), section(3562, 3777, 4),
    section(3820, 4006, 4)
        .replace("bagValued: isBagValued\n", "bagValued: isBagValued, comboId: batchComboId, isCombo: true\n")
        .replace("isBlind: Boolean(blind || /盲盒/.test(text))", "isBlind: Boolean(blind || /盲盒/.test(text)), comboId: batchComboId"),
    '    return { extractRecord, extractSendGiftV2Records, ingestGiftConfigData, UserBadgeCache };',
    '}',
    'function createBadgeCache() {',
    "    // The original browser tracks the active room. Each collector owns its own cache.",
    "    const getLiveRoomId = () => '';",
    section(423, 547, 0).replace(/(^|\n)    const UserBadgeCache =/, '$1    return'),
    '}',
    'module.exports = { createEventParser, extractDanmuWsBadges, timestamp };'
].join('\n'));

writeFileSync(join(root, 'web', 'original-tiers.css'),
    '/* Badge and amount colors from the supplied v1.5.3 userscript (GPL-3.0). */\n' +
    [section(6601, 6616, 0), section(6741, 6750, 0), section(6778, 6789, 0)].join('\n') + '\n');
writeFileSync(join(root, 'web', 'words.mjs'),
    '// A–Z collation from the supplied v1.5.3 userscript (GPL-3.0).\n' +
    section(2615, 2648, 8) + '\nexport { sortWordsAlphaPinyin, getWordInitialLetter };\n');
