'use strict';
// Adapted from the supplied v1.5.3 userscript (GPL-3.0).

const CONFIG_SCHEMA = {
    autoLikeEnabled:        { key: '点赞设置.autoLikeEnabled',        type: 'boolean', default: true },
    likeClickDelayMinRange: { key: '点赞设置.likeClickDelayMinRange', type: 'number',  default: 2000, min: 500, max: 600000 },
    likeClickDelayMaxRange: { key: '点赞设置.likeClickDelayMaxRange', type: 'number',  default: 5000, min: 500, max: 600000 },
    onlyLikeFollow:         { key: '点赞设置.onlyLikeFollow',         type: 'boolean', default: true },
    maxLikeNumber:          { key: '点赞设置.maxLikeNumber',          type: 'number',  default: 330,  min: 0,   max: 1000 },
    showLikeAnimation:      { key: '样式设置.showLikeAnimation',      type: 'boolean', default: false },
    showLikeCountText:      { key: '样式设置.showLikeCountText',      type: 'boolean', default: true },
    liveRecordsEnabled:     { key: '记录设置.liveRecordsEnabled',     type: 'boolean', default: true },
    ignoreFreeGifts:        { key: '记录设置.ignoreFreeGifts',        type: 'boolean', default: false },
    emoteEnabled:           { key: '表情增强.emoteEnabled',           type: 'boolean', default: true },
    hideLocked:             { key: '表情增强.hideLocked',             type: 'boolean', default: false },
    emoteDebug:             { key: '表情增强.emoteDebug',             type: 'boolean', default: false },
    eventReminderEnabled:   { key: '活动提醒.eventReminderEnabled',   type: 'boolean', default: true },
    eventFreeOnly:          { key: '活动提醒.eventFreeOnly',          type: 'boolean', default: false },
    eventTitleFlash:        { key: '活动提醒.eventTitleFlash',        type: 'boolean', default: true },
    themeMode:              { key: '面板外观.themeMode',              type: 'select',  default: 'auto', values: ['auto', 'light', 'dark'] }
};
module.exports = { CONFIG_SCHEMA };
