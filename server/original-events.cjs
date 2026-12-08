'use strict';
// Adapted from the supplied v1.5.3 userscript (GPL-3.0).

function parseGuardNumber(raw) {
    const n = Number(raw);
    return (n === 1 || n === 2 || n === 3) ? n : 0;
}
function extractWsBadges(data) {
    if (!data || typeof data !== 'object') return { wealthLevel: 0, medalName: '', medalLevel: 0, medalGuard: 0, guardLevel: 0 };
    const uinfo = data.sender_uinfo || data.uinfo || {};
    const wealthLevel = Number(
        data.wealth_level ??
        uinfo.wealth?.level ??
        data.user_info?.wealth_level ??
        0
    ) || 0;
    const mInfo = data.medal_info || {};
    const uMedal = uinfo.medal || {};
    const medalName = String(mInfo.medal_name || uMedal.name || '').trim();
    const medalLevel = Number(mInfo.medal_level ?? uMedal.level ?? 0) || 0;
    const medalGuard = parseGuardNumber(mInfo.guard_level ?? uMedal.guard_level ?? 0);
    const guardLevel = parseGuardNumber(data.guard_level ?? uinfo.guard?.level ?? data.user_info?.guard_level ?? 0);
    return { wealthLevel, medalName, medalLevel, medalGuard: medalGuard || guardLevel, guardLevel };
}

function extractDanmuWsBadges(parsed) {
    const info = parsed?.info;
    if (!Array.isArray(info)) return null;
    const metaUser = info[0]?.[15]?.user || {};
    const userTuple = Array.isArray(info[2]) ? info[2] : [];
    const medalTuple = Array.isArray(info[3]) ? info[3] : [];
    const wealthTuple = Array.isArray(info[16]) ? info[16] : [];
    const uid = String(userTuple[0] ?? metaUser.uid ?? '').trim();
    const user = String(userTuple[1] ?? metaUser.base?.name ?? '').trim();
    if (!uid && !user) return null;
    const wealthLevel = Number(wealthTuple[0] ?? metaUser.wealth?.level ?? 0) || 0;
    const medalLevel = Number(medalTuple[0] ?? metaUser.medal?.level ?? 0) || 0;
    const medalName = String(medalTuple[1] ?? metaUser.medal?.name ?? '').trim();
    const medalGuard = parseGuardNumber(medalTuple[10] ?? metaUser.medal?.guard_level ?? 0);
    const guardLevel = parseGuardNumber(info[7] ?? metaUser.guard?.level ?? 0);
    return { uid, user, wealthLevel, medalName, medalLevel, medalGuard, guardLevel };
}
function timestamp(raw) {
    const time = Number(raw);
    if (!Number.isFinite(time) || time <= 0) return Date.now();
    return time < 1e12 ? time * 1000 : time;
}

const GUARD_NAMES = { 1: '总督', 2: '提督', 3: '舰长' };
function createEventParser(readConfig) {
    const Config = { get: readConfig };
    const decoder = new TextDecoder();
    const LOG_PREFIX = '[直播工具箱]';
    const giftCatalogById = new Map(), giftCatalogByName = new Map(), seenComboIds = new Map();
    const UserBadgeCache = createBadgeCache();
    const KNOWN_GOLD_GIFTS = [
        ['粉丝团灯牌', 100], ['人气票', 100], ['盛典门票', 100], ['小花花', 100],
        ['牛哇牛哇', 100], ['薯条', 100], ['大碗宽面', 100], ['粉丝团应援棒', 100],
        ['鼓鼓掌', 500], ['比心', 1000], ['棒棒糖', 1000], ['干杯', 1000],
        ['辣条', 0], ['小心心', 0],
        ['疯狂打call', 5200], ['情书', 5200], ['能量加油', 5200], ['玫瑰', 1000],
        ['心动盲盒', 15000], ['星座盲盒', 25000], ['闪耀盲盒', 50000],
        ['浪漫盲盒', 50000], ['至尊盲盒', 100000], ['挚爱盲盒', 100000],
        ['星愿水晶球', 100000], ['花式夸夸', 52000], ['B坷垃', 9900],
        ['告白气球', 520000], ['摩天大楼', 450000], ['小电视飞船', 1245000]
    ];
    for (const [name, price] of KNOWN_GOLD_GIFTS) {
        giftCatalogByName.set(name, { id: 0, name, price, coinType: price > 0 ? 'gold' : 'silver', builtin: true });
    }

    function learnGiftPrice(id, name, unitCoin, coinType) {
        const cleanName = String(name || '').trim();
        const numId = Number(id);
        if (!cleanName && !(Number.isFinite(numId) && numId > 0)) return;
        if (!Number.isFinite(unitCoin) || unitCoin <= 0) return;
        const entry = {
            id: Number.isFinite(numId) && numId > 0 ? numId : 0,
            name: cleanName,
            price: unitCoin,
            coinType: coinType === 'gold' ? 'gold' : 'silver'
        };
        if (entry.id) giftCatalogById.set(entry.id, entry);
        if (cleanName) {
            const existing = giftCatalogByName.get(cleanName);
            if (!existing) {
                giftCatalogByName.set(cleanName, entry);
            } else if (existing.builtin) {
                if (existing.price === entry.price && existing.coinType === entry.coinType && !existing.id && entry.id) {
                    giftCatalogByName.set(cleanName, { ...existing, id: entry.id });
                } else if (existing.price !== entry.price && entry.coinType === 'gold') {
                    giftCatalogByName.set(cleanName, { ...existing, hasVariants: true });
                }
            } else if (existing.price !== entry.price || existing.coinType !== entry.coinType) {
                const chosen = existing.coinType === 'gold' && entry.coinType === 'gold'
                    ? (entry.price < existing.price ? entry : existing)
                    : (entry.coinType === 'gold' ? entry : existing);
                giftCatalogByName.set(cleanName, { ...chosen, ambiguous: true });
            }
        }
    }

    function ingestGiftConfigData(data) {
        if (!data || typeof data !== 'object') return;
        const groups = [
            { arr: data.room_gift_list?.gold_list, fromRoomPanel: true },
            { arr: data.room_gift_list?.silver_list, fromRoomPanel: true },
            { arr: data.list, fromRoomPanel: false },
            { arr: data.global_gift?.list, fromRoomPanel: false },
            { arr: data.activity_list, fromRoomPanel: false },
            { arr: data.discount_gift_list, fromRoomPanel: false },
            { arr: data.tab_list?.flatMap?.(t => t?.list || []), fromRoomPanel: false }
        ];
        for (const { arr, fromRoomPanel } of groups) {
            if (!Array.isArray(arr)) continue;
            for (const g of arr) {
                const id = Number(g?.id ?? g?.gift_id);
                const name = String(g?.name || '').trim();
                const price = Number(g?.price) || 0;
                const coinType = String(g?.coin_type || '').toLowerCase() === 'gold' ? 'gold' : 'silver';
                if (Number.isFinite(id) && id > 0) giftCatalogById.set(id, { id, name, price, coinType });
                if (!name) continue;
                const existing = giftCatalogByName.get(name);
                if (!existing) {
                    giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel });
                } else if (existing.builtin) {
                    if (existing.price === price && existing.coinType === coinType && !existing.id && Number.isFinite(id) && id > 0) {
                        giftCatalogByName.set(name, { ...existing, id });
                    } else if (coinType === 'gold' && price > 0 && existing.price !== price) {
                        giftCatalogByName.set(name, { ...existing, hasVariants: true });
                    }
                } else if (fromRoomPanel && !existing.fromRoomPanel) {
                    const diffGold = existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0 && existing.price !== price;
                    giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel: true, ambiguous: Boolean(existing.ambiguous || diffGold) });
                } else if (existing.fromRoomPanel && !fromRoomPanel) {
                    if (existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0 && existing.price !== price) {
                        giftCatalogByName.set(name, { ...existing, ambiguous: true });
                    }
                } else if (existing.coinType === 'gold' && coinType === 'gold' && existing.price > 0 && price > 0) {
                    if (existing.price !== price) {
                        const chosen = price < existing.price ? { id, name, price, coinType, fromRoomPanel } : existing;
                        giftCatalogByName.set(name, { ...chosen, ambiguous: true });
                    }
                } else if (coinType === 'gold' && price > 0 && (existing.coinType !== 'gold' || existing.price <= 0)) {
                    giftCatalogByName.set(name, { id, name, price, coinType, fromRoomPanel, ambiguous: Boolean(existing.ambiguous) });
                }
            }
        }
    }
    function lookupGiftCatalog(id, name) {
        const numId = Number(id);
        if (Number.isFinite(numId) && numId > 0 && giftCatalogById.has(numId)) return { ...giftCatalogById.get(numId), byId: true };
        const key = String(name || '').trim();
        if (!key) return null;
        if (giftCatalogByName.has(key)) return { ...giftCatalogByName.get(key), byId: false };
        // 兼容限时改名/活动副标题礼物，如「喜欢你（钟意你）」回退匹配「喜欢你」
        const stripped = key.replace(/[（(][^）)]*[）)]\s*$/, '').trim();
        if (stripped && stripped !== key && giftCatalogByName.has(stripped)) return { ...giftCatalogByName.get(stripped), byId: false };
        return null;
    }

    // 零依赖轻量化 Protobuf Wire-Format 解码器（适配 B站 2026 SEND_GIFT_V2 data.pb）
    function base64ToBytes(b64) {
        const bin = atob(String(b64 || ''));
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function decodeProtobufFields(bytes) {
        const fields = new Map();
        let pos = 0;
        const len = bytes.length;
        const readVarint = () => {
            let res = 0n;
            let shift = 0n;
            while (pos < len) {
                const b = bytes[pos++];
                res |= BigInt(b & 0x7f) << shift;
                if ((b & 0x80) === 0) return res;
                shift += 7n;
                if (shift > 64n) return res;
            }
            return res;
        };
        while (pos < len) {
            const tag = Number(readVarint());
            const fieldNum = tag >>> 3;
            const wire = tag & 7;
            if (!fieldNum) break;
            let value;
            if (wire === 0) {
                value = readVarint();
            } else if (wire === 1) {
                if (pos + 8 > len) break;
                value = bytes.subarray(pos, pos + 8);
                pos += 8;
            } else if (wire === 2) {
                const size = Number(readVarint());
                if (size < 0 || pos + size > len) break;
                value = bytes.subarray(pos, pos + size);
                pos += size;
            } else if (wire === 5) {
                if (pos + 4 > len) break;
                value = bytes.subarray(pos, pos + 4);
                pos += 4;
            } else {
                break;
            }
            if (!fields.has(fieldNum)) fields.set(fieldNum, []);
            fields.get(fieldNum).push({ wire, value });
        }
        return fields;
    }

    function pbNum(fields, num, def = 0) {
        const arr = fields.get(num);
        if (!arr || !arr.length || arr[0].wire !== 0) return def;
        const n = Number(arr[0].value);
        return Number.isFinite(n) ? n : def;
    }

    function pbStr(fields, num) {
        const arr = fields.get(num);
        if (!arr || !arr.length || arr[0].wire !== 2) return '';
        try { return decoder.decode(arr[0].value); } catch { return ''; }
    }

    function extractPbSender(fields, room) {
        const subArr = fields.get(2);
        if (subArr?.length && subArr[0].wire === 2) {
            const sub = decodeProtobufFields(subArr[0].value);
            const uid = pbNum(sub, 1, 0);
            let name = '';
            const f2 = sub.get(2);
            if (f2?.length && f2[0].wire === 2) {
                const rawStr = pbStr(sub, 2);
                const nested = decodeProtobufFields(f2[0].value);
                const nestedName = pbStr(nested, 1);
                if (nestedName && /^[\S ]{1,40}$/.test(nestedName) && !/[\x00-\x1f]/.test(nestedName)) {
                    name = nestedName;
                } else if (rawStr && !/[\x00-\x1f]/.test(rawStr)) {
                    name = rawStr;
                }
            }
            if (!name) {
                const f3 = pbStr(sub, 3);
                if (f3 && !/[\x00-\x1f]/.test(f3)) name = f3;
            }
            // 尝试读取 PBUser 内的粉丝牌 (field 3) 与荣耀等级 (field 4 / 5)
            let medalName = '', medalLevel = 0, medalGuard = 0, wealthLevel = 0;
            const mArr = sub.get(3);
            if (mArr?.length && mArr[0].wire === 2) {
                const mSub = decodeProtobufFields(mArr[0].value);
                const mn = pbStr(mSub, 1) || pbStr(mSub, 2);
                const ml = pbNum(mSub, 2, 0) || pbNum(mSub, 3, 0);
                if (mn && !/[\x00-\x1f]/.test(mn) && ml > 0 && ml <= 120) {
                    medalName = mn;
                    medalLevel = ml;
                    medalGuard = pbNum(mSub, 6, 0) || pbNum(mSub, 7, 0);
                }
            }
            for (const wf of [4, 5, 6]) {
                const wArr = sub.get(wf);
                if (wArr?.length && wArr[0].wire === 2) {
                    const wSub = decodeProtobufFields(wArr[0].value);
                    const wl = pbNum(wSub, 1, 0);
                    if (wl > 0 && wl <= 120) { wealthLevel = wl; break; }
                }
            }
            if (uid || name) {
                const uidStr = uid ? String(uid) : '';
                const userStr = name || '未知用户';
                const badge = UserBadgeCache.resolve(uidStr, userStr, { wealthLevel, medalName, medalLevel, medalGuard }, room);
                return { uid: uidStr, user: userStr, ...badge };
            }
        }
        const flatUid = pbNum(fields, 1, 0) || pbNum(fields, 3, 0);
        const flatName = pbStr(fields, 2) || pbStr(fields, 4);
        const uidStr = flatUid ? String(flatUid) : '';
        const userStr = (flatName && !/[\x00-\x1f]/.test(flatName)) ? flatName : '未知用户';
        const badge = UserBadgeCache.resolve(uidStr, userStr, null, room);
        return { uid: uidStr, user: userStr, ...badge };
    }

    function extractSendGiftV2Records(room, payload) {
        const data = payload?.data;
        if (!data) return [];
        const results = [];
        const roomKey = room + '|';

        // 1. 兼容若 SEND_GIFT_V2 带有明文 JSON 字段
        if (data.giftName || data.gift_name) {
            const rec = extractRecord(room, { cmd: 'SEND_GIFT', data });
            if (rec) results.push(rec);
            return results;
        }

        // 2. 解码 Base64 Protobuf (data.pb)
        if (typeof data.pb !== 'string' || !data.pb) return [];
        try {
            const root = decodeProtobufFields(base64ToBytes(data.pb));
            const sender = extractPbSender(root, room);
            // B站 SEND_GIFT_V2 礼物项列表通常位于 field 10 (repeated EventGiftItem) 或 field 11/12
            const itemEntries = root.get(10) || root.get(11) || root.get(12) || [];
            const giftSubMsgs = itemEntries.filter(e => e.wire === 2).map(e => decodeProtobufFields(e.value));
            // 若顶层本身是平铺单个礼物
            const candidates = giftSubMsgs.length ? giftSubMsgs : [root];

            for (let idx = 0; idx < candidates.length; idx++) {
                const gf = candidates[idx];
                const giftId = pbNum(gf, 1, 0);
                let giftName = pbStr(gf, 2).trim();
                const num = Math.max(1, pbNum(gf, 3, 1));
                const pbTotalCoin = pbNum(gf, 8, 0);
                const pbUnitCoin = pbNum(gf, 6, 0) || pbNum(gf, 7, 0);
                let rawCoin = pbTotalCoin || pbUnitCoin;
                const tid = pbStr(gf, 9) || pbStr(gf, 5) || '';
                const tsRaw = pbNum(gf, 10, 0) || pbNum(gf, 11, 0);

                const catalog = lookupGiftCatalog(giftId, giftName);
                if (!giftName && catalog?.name) giftName = catalog.name;
                if (!giftName || /[\x00-\x1f]/.test(giftName)) continue;

                let coinType = catalog?.coinType || (rawCoin > 0 ? 'gold' : 'silver');
                const unitLooksTotal = num > 1 && pbUnitCoin > 0 && catalog && (catalog.byId || !catalog.ambiguous) && catalog.price > 0
                    && pbUnitCoin === catalog.price * num;
                let totalCoin = pbTotalCoin > 0 && pbUnitCoin > 0
                    ? Math.max(pbTotalCoin, unitLooksTotal ? pbUnitCoin : pbUnitCoin * num)
                    : (pbTotalCoin > 0 ? pbTotalCoin : (unitLooksTotal ? pbUnitCoin : pbUnitCoin * num));
                // 若协议只传了单价（如薯条×10传了100），仅在无单价且目录非歧义时按数量乘以单价修正总价
                if (num > 1 && pbUnitCoin <= 0 && catalog && (catalog.byId || !catalog.ambiguous) && catalog.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                    totalCoin = catalog.price * num;
                }
                if (totalCoin <= 0 && catalog && catalog.coinType === 'gold' && catalog.price > 0) {
                    totalCoin = catalog.price * num;
                }
                const isFree = coinType !== 'gold' || totalCoin <= 0;
                if (isFree && Config.get('ignoreFreeGifts')) continue;
                if (!isFree && giftName) {
                    learnGiftPrice(giftId, giftName, Math.round(totalCoin / num), 'gold');
                }

                const price = !isFree ? Math.round(totalCoin / 10) / 100 : 0;
                const time = timestamp(tsRaw);
                const eventId = tid ? `${tid}|${idx}` : JSON.stringify(['v2', time, sender.uid, sender.user, giftId, giftName, num, idx]);
                const wsBadge = extractWsBadges(data);
                const resolvedBadge = UserBadgeCache.resolve(sender.uid, sender.user, { ...sender, guardLevel: wsBadge.guardLevel || sender.guardLevel || 0 }, room);
                results.push({
                    key: roomKey + 'gift|' + eventId,
                    room, kind: 'gift', time,
                    uid: sender.uid || resolvedBadge.uid || '',
                    user: sender.user,
                    wealthLevel: resolvedBadge.wealthLevel || 0,
                    medalName: resolvedBadge.medalName || '',
                    medalLevel: resolvedBadge.medalLevel || 0,
                    medalGuard: resolvedBadge.medalGuard || 0,
                    guardLevel: resolvedBadge.guardLevel || 0,
                    giftId: Number(giftId) || 0,
                    text: giftName,
                    quantity: num,
                    coinType,
                    price
                });
            }
        } catch (error) {
            if (Config.get('emoteDebug')) console.warn(LOG_PREFIX, 'SEND_GIFT_V2 Protobuf 解码失败', error);
        }
        return results;
    }
    function extractRecord(room, payload) {
        const cmd = String(payload?.cmd || '').split(':', 1)[0];
        const data = payload?.data;
        if (!data) return null;

        const roomKey = room + '|';

        if (cmd === 'GUARD_BUY' || cmd === 'USER_TOAST_MSG' || cmd === 'USER_TOAST_MSG_V2') {
            const isV2 = cmd === 'USER_TOAST_MSG_V2';
            const guardInfo = isV2 ? (data.guard_info || {}) : data;
            const payInfo = isV2 ? (data.pay_info || {}) : data;
            const senderInfo = isV2 ? (data.sender_uinfo || {}) : data;

            const guardLevel = Number(guardInfo.guard_level ?? data.guard_level);
            if (![1, 2, 3].includes(guardLevel)) return null;
            const uid = String(senderInfo.uid ?? data.user_info?.uid ?? data.uid ?? '');
            const user = String(senderInfo.base?.name || data.user_info?.uname || data.username || data.uname || '未知用户');
            const quantity = Math.max(1, Number(payInfo.num ?? data.num) || 1);
            const unit = String(payInfo.unit || data.unit || '月');
            const roleName = String(guardInfo.role_name || data.role_name || data.gift_name || GUARD_NAMES[guardLevel] || '大航海');

            // B站包月优惠/折扣价仅在 USER_TOAST_MSG / V2 的 price 字段中准确下发，不写死原价兜底
            const rawPrice = Number(payInfo.price ?? data.price);
            const price = Number.isFinite(rawPrice) && rawPrice > 0
                ? Math.round(rawPrice / 10) / 100
                : null;
            const priceExact = cmd !== 'GUARD_BUY' && price !== null;

            const time = timestamp(guardInfo.start_time || data.start_time || data.ts || data.timestamp);
            const orderId = String(payInfo.order_id || data.order_id || '').trim();
            const eventId = orderId && orderId !== '0' ? `order|${orderId}` :
                JSON.stringify([uid && uid !== '0' ? uid : user, guardLevel, quantity, time, cmd]);
            const badge = UserBadgeCache.resolve(uid, user, { ...extractWsBadges(data), guardLevel }, room);
            return {
                key: roomKey + 'guard|' + eventId,
                room, kind: 'guard', time, uid, user,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard || guardLevel,
                text: roleName,
                guardLevel,
                quantity,
                unit,
                price,
                priceExact,
                orderId: orderId === '0' ? '' : orderId,
                guardCommand: cmd,
                guardCommands: [cmd],
                coinType: 'gold'
            };
        }

        if (cmd !== 'SEND_GIFT' && cmd !== 'COMBO_SEND' && cmd !== 'SUPER_CHAT_MESSAGE') return null;

        const sender = data.sender_uinfo || data.uinfo;
        const rawUid = String(data.uid ?? data.user_info?.uid ?? sender?.uid ?? '').trim();
        const user = String(data.user_info?.uname || data.uname || sender?.base?.name || '未知用户');
        const badge = UserBadgeCache.resolve(rawUid, user, extractWsBadges(data), room);
        const uid = rawUid && rawUid !== '0' ? rawUid : '';

        if (cmd === 'SUPER_CHAT_MESSAGE') {
            const time = timestamp(data.start_time || data.ts || data.timestamp);
            const text = String(data.message || '');
            const price = data.price == null ? null : Number(data.price);
            const eventId = String(data.id || data.message_id || JSON.stringify([time, uid, user, text, price]));
            return {
                key: roomKey + 'sc|' + eventId,
                room, kind: 'sc', time, uid, user,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: badge.guardLevel,
                text, price, coinType: 'gold'
            };
        }

        // COMBO_SEND 仅作为兜底：若同一 batch_combo_id 已由 SEND_GIFT 记录则跳过，避免重复统计
        const batchComboId = String(data.batch_combo_id || '');
        if (cmd === 'COMBO_SEND') {
            if (batchComboId && seenComboIds.has(batchComboId)) return null;
            const text = String(data.gift_name || data.giftName || '');
            const quantity = Number(data.combo_num ?? data.total_num ?? data.num);
            if (!text || !Number.isSafeInteger(quantity) || quantity < 1) return null;
            const catalog = lookupGiftCatalog(data.gift_id ?? data.giftId, text);
            const rawTotalCoin = Number(data.combo_total_coin ?? data.total_coin ?? 0);
            const rawUnitPrice = Number(data.price) || 0;
            const rawCoinType = String(data.coin_type ?? '').toLowerCase();
            const isExplicitSilver = rawCoinType === 'silver' || rawCoinType === '0';
            const effectiveCoin = (Number.isFinite(rawTotalCoin) && rawTotalCoin > 0)
                ? rawTotalCoin
                : (rawUnitPrice > 0 ? rawUnitPrice * quantity
                    : (catalog && catalog.coinType === 'gold' && catalog.price > 0 ? catalog.price * quantity : 0));
            const isBagValued = isExplicitSilver && effectiveCoin > 0 && catalog?.coinType === 'gold';
            const coinType = (rawCoinType === 'gold' || rawCoinType === '1' || isBagValued || (!isExplicitSilver && effectiveCoin > 0)) ? 'gold' : 'silver';
            const isFree = coinType !== 'gold' || effectiveCoin <= 0;
            if (isFree && Config.get('ignoreFreeGifts')) return null;
            if (!isFree && !isBagValued && effectiveCoin > 0) {
                learnGiftPrice(data.gift_id ?? data.giftId, text, Math.round(effectiveCoin / quantity), 'gold');
            }
            const price = !isFree ? Math.round(effectiveCoin / 10) / 100 : 0;
            const time = timestamp(data.timestamp || data.current_time);
            const eventId = batchComboId || JSON.stringify(['combo', time, uid, user, text, quantity]);
            return {
                key: roomKey + 'gift|' + eventId,
                room, kind: 'gift', time, uid, user,
                wealthLevel: badge.wealthLevel,
                medalName: badge.medalName,
                medalLevel: badge.medalLevel,
                medalGuard: badge.medalGuard,
                guardLevel: badge.guardLevel,
                giftId: Number(data.gift_id ?? data.giftId) || 0,
                text, quantity,
                coinType, price, bagValued: isBagValued, comboId: batchComboId, isCombo: true
            };
        }

        const blind = data.blind_gift && typeof data.blind_gift === 'object' ? data.blind_gift : null;
        const rawGiftName = String(data.giftName || data.gift_name || data.gift_info?.name || data.batch_combo_send?.gift_name || '');
        const blindOrigName = String(blind?.original_gift_name || '').trim();
        const text = (blindOrigName && rawGiftName && blindOrigName !== rawGiftName)
            ? `${blindOrigName} → ${rawGiftName}`
            : (rawGiftName || blindOrigName);
        const quantity = Number(data.num ?? data.gift_num ?? data.batch_combo_send?.gift_num ?? 1);
        if (!text || !Number.isSafeInteger(quantity) || quantity < 1) return null;

        const discountCoin = Number(data.discount_price);
        const rawPriceCoin = Number(data.price);
        const blindOrigCoin = Number(blind?.original_gift_price ?? blind?.gift_tip_price);
        const unitCoin = (Number.isFinite(discountCoin) && discountCoin > 0)
            ? discountCoin
            : (Number.isFinite(rawPriceCoin) && rawPriceCoin > 0
                ? rawPriceCoin
                : (Number.isFinite(blindOrigCoin) && blindOrigCoin > 0 ? blindOrigCoin : 0));
        const rawTotalCoin = Number(data.total_coin);
        const giftIdNum = Number(data.giftId ?? data.gift_id) || 0;
        const catalog = lookupGiftCatalog(giftIdNum, rawGiftName)
            || (blindOrigName ? lookupGiftCatalog(blind?.original_gift_id, blindOrigName) : null);
        let totalCoin = (Number.isFinite(rawTotalCoin) && rawTotalCoin > 0)
            ? rawTotalCoin
            : (unitCoin > 0
                ? unitCoin * quantity
                : (catalog && catalog.coinType === 'gold' && catalog.price > 0 ? catalog.price * quantity : 0));
        // 防止 B站部分批量/连击包 total_coin 只返回单件价格（如薯条×10 返回 100 金瓜子）导致少乘数量
        if (quantity > 1) {
            if (unitCoin > 0) {
                if (totalCoin > 0 && totalCoin < unitCoin * quantity && totalCoin === unitCoin) {
                    totalCoin = unitCoin * quantity;
                }
            } else if (catalog && (catalog.byId || !catalog.ambiguous) && catalog.coinType === 'gold' && catalog.price > 0 && totalCoin === catalog.price) {
                totalCoin = catalog.price * quantity;
            }
        }

        const rawCoinType = String(data.coin_type ?? '').toLowerCase();
        const isExplicitSilver = rawCoinType === 'silver' || rawCoinType === '0';
        // 若是背包送出的高价值礼物/盲盒（coin_type=silver 但实际存在标价或目录金瓜子价），按背包估值保留，不再误判为免费礼物
        const isKnownPaidGift = Boolean(blind) || /盲盒/.test(text) || catalog?.coinType === 'gold' || unitCoin > 0;
        const isBagValued = isExplicitSilver && isKnownPaidGift && totalCoin > 0;
        const coinType = (rawCoinType === 'gold' || rawCoinType === '1' || isBagValued || (!isExplicitSilver && totalCoin > 0))
            ? 'gold' : 'silver';
        const isFree = coinType !== 'gold' || totalCoin <= 0;
        if (isFree && Config.get('ignoreFreeGifts')) return null;

        if (!isFree && !isBagValued && rawGiftName && !blind) {
            learnGiftPrice(data.giftId ?? data.gift_id, rawGiftName, Math.round(totalCoin / quantity), 'gold');
        }

        if (batchComboId) {
            const now = Date.now();
            seenComboIds.set(batchComboId, now);
            if (seenComboIds.size > 300) {
                for (const [k, t] of seenComboIds) if (now - t > 60000) seenComboIds.delete(k);
            }
        }

        const price = !isFree ? Math.round(totalCoin / 10) / 100 : 0;
        const time = timestamp(data.timestamp || data.current_time);
        const packetId = data.tid || data.rnd || data.transaction_id || '';
        const comboStep = data.batch_combo_num || data.batch_combo_send?.batch_combo_num || '';
        const eventId = packetId && String(packetId) !== '0' ? String(packetId) + '|' + comboStep
            : JSON.stringify([batchComboId, comboStep, time, uid, user, data.giftId, text, quantity]);
        return {
            key: roomKey + 'gift|' + eventId,
            room, kind: 'gift', time, uid, user,
            wealthLevel: badge.wealthLevel,
            medalName: badge.medalName,
            medalLevel: badge.medalLevel,
            medalGuard: badge.medalGuard,
            guardLevel: badge.guardLevel,
            giftId: giftIdNum,
            text, quantity,
            coinType, price, bagValued: isBagValued, isBlind: Boolean(blind || /盲盒/.test(text)), comboId: batchComboId
        };
    }
    return { extractRecord, extractSendGiftV2Records, ingestGiftConfigData, UserBadgeCache };
}
function createBadgeCache() {
    // The original browser tracks the active room. Each collector owns its own cache.
    const getLiveRoomId = () => '';
    return (() => {
        const byUid = new Map();
        const byName = new Map();
        const sessionUids = new Map();
        let identityRoom = '';
        let identityStarted = 0;

        function setIdentityRoom(room) {
            if (identityRoom === room) return;
            identityRoom = room;
            identityStarted = Date.now();
            sessionUids.clear();
        }

        function recordIdentity(record) {
            const uid = String(record.uid || '').trim();
            if (/^[1-9]\d*$/.test(uid)) return { uid, uidInferred: Boolean(record.uidInferred) };
            const observedUid = sessionUids.get(String(record.user || '').trim());
            if (observedUid && record.room === identityRoom && record.time >= identityStarted) {
                return { uid: observedUid, uidInferred: true };
            }
            return { uid: '', uidInferred: false };
        }

        function cleanBadge(raw, explicitUid = '') {
            if (!raw || typeof raw !== 'object') {
                const u = String(explicitUid || '').trim();
                return (u && u !== '0') ? { uid: u, wealthLevel: 0, medalName: '', medalLevel: 0, medalGuard: 0, guardLevel: 0, guardRoom: '' } : null;
            }
            const uid = String(raw.uid || explicitUid || '').trim();
            const cleanUid = (uid && uid !== '0') ? uid : '';
            const wealthLevel = Math.max(0, Math.round(Number(raw.wealthLevel) || 0));
            const medalName = String(raw.medalName || '').trim().slice(0, 16);
            const medalLevel = Math.max(0, Math.round(Number(raw.medalLevel) || 0));
            const medalGuard = Math.max(0, Math.round(Number(raw.medalGuard) || 0));
            const guardLevel = Math.max(0, Math.min(3, Math.round(Number(raw.guardLevel) || 0)));
            const guardRoom = guardLevel > 0 ? String(raw.guardRoom || '') : '';
            if (!cleanUid && !wealthLevel && !(medalName && medalLevel > 0) && !guardLevel) return null;
            return { uid: cleanUid, wealthLevel, medalName, medalLevel, medalGuard, guardLevel, guardRoom };
        }

        function merge(prev, next, currentRoom = '') {
            if (!prev) return next;
            if (!next) return prev;
            const roomKey = String(currentRoom || next.guardRoom || prev.guardRoom || '');
            let guardLevel = 0;
            let guardRoom = '';
            if (next.guardLevel > 0 && (!roomKey || !next.guardRoom || next.guardRoom === roomKey)) {
                guardLevel = next.guardLevel;
                guardRoom = next.guardRoom || roomKey;
            } else if (prev.guardLevel > 0 && (!roomKey || !prev.guardRoom || prev.guardRoom === roomKey)) {
                guardLevel = prev.guardLevel;
                guardRoom = prev.guardRoom || roomKey;
            }
            return {
                uid: next.uid || prev.uid || '',
                wealthLevel: next.wealthLevel || prev.wealthLevel || 0,
                medalName: (next.medalName && next.medalLevel > 0) ? next.medalName : (prev.medalName || ''),
                medalLevel: (next.medalName && next.medalLevel > 0) ? next.medalLevel : (prev.medalLevel || 0),
                medalGuard: (next.medalName && next.medalLevel > 0) ? (next.medalGuard || 0) : (prev.medalGuard || 0),
                guardLevel,
                guardRoom
            };
        }

        function remember(uid, user, badge, room = '', observeIdentity = true) {
            const observedUid = String(uid || '').trim();
            const name = String(user || '').trim();
            if (observeIdentity && room && room === getLiveRoomId() && /^[1-9]\d*$/.test(observedUid)
                && name && name !== '未知用户') {
                setIdentityRoom(room);
                if (!sessionUids.has(name)) {
                    sessionUids.set(name, observedUid);
                    if (sessionUids.size > 4000) sessionUids.delete(sessionUids.keys().next().value);
                } else if (sessionUids.get(name) !== observedUid) {
                    sessionUids.set(name, null);
                }
            }
            const roomKey = String(room || '');
            const cleaned = cleanBadge(badge && roomKey && badge.guardLevel && !badge.guardRoom
                ? { ...badge, guardRoom: roomKey } : badge, uid);
            if (!cleaned) return null;
            const uidKey = cleaned.uid || (uid ? String(uid).trim() : '');
            const nameKey = user ? String(user).trim().toLowerCase() : '';
            const merged = merge(
                (uidKey && byUid.get(uidKey)) || (nameKey && byName.get(nameKey)) || null,
                cleaned,
                roomKey
            );
            if (uidKey && uidKey !== '0') {
                byUid.set(uidKey, merged);
                if (byUid.size > 4000) byUid.delete(byUid.keys().next().value);
            }
            if (nameKey && nameKey !== '未知用户') {
                byName.set(nameKey, merged);
                if (byName.size > 4000) byName.delete(byName.keys().next().value);
            }
            return merged;
        }

        function resolve(uid, user, ownBadge, room = '', observeIdentity = true) {
            const roomKey = String(room || '');
            const own = cleanBadge(ownBadge && roomKey && ownBadge.guardLevel && !ownBadge.guardRoom
                ? { ...ownBadge, guardRoom: roomKey } : ownBadge, uid);
            const uidKey = own?.uid || (uid ? String(uid).trim() : '');
            const nameKey = user ? String(user).trim().toLowerCase() : '';
            const named = nameKey && byName.get(nameKey);
            const cached = (uidKey && byUid.get(uidKey)) || (named && (!uidKey || !named.uid || named.uid === uidKey) ? named : null);
            const merged = merge(cached, own, roomKey);
            if (own) remember(uidKey, user, merged, roomKey, observeIdentity);
            if (!merged) return { uid: '', wealthLevel: 0, medalName: '', medalLevel: 0, medalGuard: 0, guardLevel: 0 };
            const effectiveGuard = (merged.guardLevel > 0 && (!roomKey || !merged.guardRoom || merged.guardRoom === roomKey))
                ? merged.guardLevel : 0;
            return {
                uid: merged.uid || '',
                wealthLevel: merged.wealthLevel,
                medalName: merged.medalName,
                medalLevel: merged.medalLevel,
                medalGuard: merged.medalGuard,
                guardLevel: effectiveGuard
            };
        }

        return { remember, resolve, recordIdentity, setIdentityRoom };
    })();
}
module.exports = { createEventParser, extractDanmuWsBadges, timestamp };
