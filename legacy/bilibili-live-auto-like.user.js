// ==UserScript==
// @name           Bilibili直播自动点赞
// @description    Bilibili进入直播间后自动点赞.
// @version        1.3.3
// @author         Yiero
// @run-at         document-end
// @noframes
// @match          https://live.bilibili.com/*
// @icon           https://www.bilibili.com/favicon.ico
// @tag            bilibili
// @tag            live
// @license        GPL-3
// @namespace      https://github.com/AliubYiero/Yiero_WebScripts
// @grant          GM_getValue
// @grant          GM_setValue
// @grant          GM_deleteValue
// @grant          GM_addValueChangeListener
// @grant          GM_removeValueChangeListener
// @grant          GM_registerMenuCommand
// @grant          GM_unregisterMenuCommand
// @grant          GM_addStyle
// ==/UserScript==
/* ==UserConfig==
点赞设置:
    likeClickDelayMinRange:
        title: '点赞随机时间延迟 (ms) , 最小随机时间 (无法少于500ms)'
        description: '点赞延迟 (ms)'
        type: number
        default: 2000
        min: 500
    likeClickDelayMaxRange:
        title: '点赞随机时间延迟 (ms) , 最大随机时间'
        description: '点赞延迟 (ms)'
        type: number
        default: 5000
        min: 500
    onlyLikeFollow:
        title: 仅点赞关注用户
        description: 仅点赞关注用户
        type: checkbox
        default: true
    maxLikeNumber:
        title: 每个主播每天点赞的最大数量
        description: 点赞数量
        type: number
        min: 0
        max: 1000
        default: 330
样式设置:
    showLikeAnimation:
        title: 是否显示点赞动画
        description: 显示点赞后的动画效果
        type: checkbox
        default: false
    showLikeCountText:
        title: 是否显示点赞数量
        description: 显示点赞数量
        type: checkbox
        default: true
==/UserConfig== */
(function() {
  "use strict";
  const logTag = "[B站直播诊断 · 点赞 1.3.3]";
  let likeStatus = "正在读取设置";
  console.info(logTag, likeStatus);
  try {
    GM_registerMenuCommand("查看直播脚本状态", () => {
      const panelStatus = (id) => document.getElementById(id) ? "已挂载" : "未发现入口";
      window.alert([
        "点赞脚本 v1.3.3 · " + location.pathname,
        "点赞：" + likeStatus,
        "弹幕统计：" + panelStatus("emote-lab-chat-stats"),
        "活动提醒：" + panelStatus("emote-lab-events")
      ].join("\n"));
    });
  } catch (error) {
    console.warn(logTag, "诊断菜单注册失败", error);
  }
  const getButtonNumber = (button) => {
    switch (button) {
      case "left":
        return 0;
      case "middle":
        return 1;
      case "right":
        return 2;
      default:
        return 0;
    }
  };
  function simulateClick(target, options) {
    const { button = "left", bubbles = true, cancelable = true, clientX = 0, clientY = 0, shiftKey = false, ctrlKey = false, altKey = false, metaKey = false, detail = 1 } = {};
    const buttonNumber = getButtonNumber(button);
    const eventInit = {
      bubbles,
      cancelable,
      clientX,
      clientY,
      button: buttonNumber,
      shiftKey,
      ctrlKey,
      altKey,
      metaKey,
      detail
    };
    const focusableElements = [
      "INPUT",
      "TEXTAREA",
      "SELECT",
      "BUTTON",
      "A"
    ];
    if (focusableElements.includes(target.tagName) || null !== target.getAttribute("tabindex")) target.focus();
    const mousedownEvent = new MouseEvent("mousedown", eventInit);
    target.dispatchEvent(mousedownEvent);
    const clickEvent = new MouseEvent("click", eventInit);
    target.dispatchEvent(clickEvent);
    const mouseupEvent = new MouseEvent("mouseup", eventInit);
    target.dispatchEvent(mouseupEvent);
  }
  class GmStorage {
    key;
    defaultValue;
    listenerId = null;
    constructor(key, defaultValue) {
      this.key = key;
      this.defaultValue = defaultValue;
    }
    get value() {
      return this.get();
    }
    get() {
      return GM_getValue(this.key, this.defaultValue);
    }
    set(value) {
      GM_setValue(this.key, value);
    }
    remove() {
      GM_deleteValue(this.key);
    }
    updateListener(callback) {
      this.removeListener();
      this.listenerId = GM_addValueChangeListener(this.key, (key, oldValue, newValue, remote) => {
        callback({
          key,
          oldValue,
          newValue,
          remote
        });
      });
    }
    removeListener() {
      if (null !== this.listenerId) {
        GM_removeValueChangeListener(this.listenerId);
        this.listenerId = null;
      }
    }
  }
  function inferDefaultValue(item) {
    if (void 0 !== item.default) return item.default;
    switch (item.type) {
      case "number":
        return 0;
      case "checkbox":
        return false;
      case "text":
      case "textarea":
        return "";
      case "mult-select":
        return [];
      case "select":
        throw new Error(`\u914D\u7F6E\u9879 "${item.title}" \u7C7B\u578B\u4E3A select\uFF0C\u5FC5\u987B\u63D0\u4F9B\u9ED8\u8BA4\u503C`);
      default:
        throw new Error(`\u914D\u7F6E\u9879 "${item.title}" \u7C7B\u578B\u672A\u77E5: ${item.type}`);
    }
  }
  function createUserConfigStorage(userConfig) {
    const result = {};
    for (const [groupName, group] of Object.entries(userConfig)) for (const [configKey, item] of Object.entries(group)) {
      const storageKey = `${groupName}.${configKey}`;
      const storageName = `${configKey}Store`;
      const defaultValue = inferDefaultValue(item);
      result[storageName] = new GmStorage(storageKey, defaultValue);
    }
    return result;
  }
  class gmMenuCommand {
    static list = [];
    static _renderSuspended = false;
    constructor() {
    }
    static get(title) {
      const commandButton = gmMenuCommand.list.find((commandButton2) => commandButton2.title === title);
      if (!commandButton) throw new Error("\u83DC\u5355\u6309\u94AE\u4E0D\u5B58\u5728");
      return commandButton;
    }
    static createToggle(details, defaultState = "active") {
      const isActiveInitially = "active" === defaultState;
      gmMenuCommand.list.push({
        title: details.active.title,
        onClick: () => {
          gmMenuCommand.toggleActive(details.active.title);
          gmMenuCommand.toggleActive(details.inactive.title);
          details.active.onClick();
        },
        isActive: isActiveInitially,
        id: 0
      });
      gmMenuCommand.list.push({
        title: details.inactive.title,
        onClick: () => {
          gmMenuCommand.toggleActive(details.active.title);
          gmMenuCommand.toggleActive(details.inactive.title);
          details.inactive.onClick();
        },
        isActive: !isActiveInitially,
        id: 0
      });
      return gmMenuCommand.render();
    }
    static click(title) {
      const commandButton = gmMenuCommand.get(title);
      commandButton.onClick();
      return gmMenuCommand;
    }
    static create(title, onClick, isActive = true) {
      if (gmMenuCommand.list.some((commandButton) => commandButton.title === title)) throw new Error("\u83DC\u5355\u6309\u94AE\u5DF2\u5B58\u5728");
      gmMenuCommand.list.push({
        title,
        onClick,
        isActive,
        id: 0
      });
      return gmMenuCommand.render();
    }
    static remove(title) {
      gmMenuCommand.list = gmMenuCommand.list.filter((commandButton) => {
        const isRemove = commandButton.title !== title;
        if (isRemove) gmMenuCommand.unregisterMenuCommand(commandButton.id);
        return isRemove;
      });
      return gmMenuCommand.render();
    }
    static reset() {
      gmMenuCommand.list.forEach(({ id }) => {
        gmMenuCommand.unregisterMenuCommand(id);
      });
      gmMenuCommand.list = [];
      return gmMenuCommand.render();
    }
    static batch(callback) {
      gmMenuCommand._renderSuspended = true;
      callback();
      gmMenuCommand._renderSuspended = false;
      return gmMenuCommand.render();
    }
    static swap(title1, title2) {
      const index1 = gmMenuCommand.list.findIndex((commandButton) => commandButton.title === title1);
      const index2 = gmMenuCommand.list.findIndex((commandButton) => commandButton.title === title2);
      if (-1 === index1 || -1 === index2) throw new Error("\u83DC\u5355\u6309\u94AE\u4E0D\u5B58\u5728");
      [gmMenuCommand.list[index1], gmMenuCommand.list[index2]] = [
        gmMenuCommand.list[index2],
        gmMenuCommand.list[index1]
      ];
      return gmMenuCommand.render();
    }
    static modify(title, details) {
      const commandButton = gmMenuCommand.get(title);
      if (details.onClick) commandButton.onClick = details.onClick;
      if (details.isActive) commandButton.isActive = details.isActive;
      return gmMenuCommand.render();
    }
    static toggleActive(title) {
      const commandButton = gmMenuCommand.get(title);
      commandButton.isActive = !commandButton.isActive;
      return gmMenuCommand.render();
    }
    static render() {
      if (gmMenuCommand._renderSuspended) return gmMenuCommand;
      gmMenuCommand.list.forEach((commandButton) => {
        gmMenuCommand.unregisterMenuCommand(commandButton.id);
        if (commandButton.isActive) commandButton.id = GM_registerMenuCommand(commandButton.title, commandButton.onClick);
      });
      return gmMenuCommand;
    }
    static unregisterMenuCommand(id) {
      if (id) GM_unregisterMenuCommand(id);
    }
  }
  const random = (min, max) => {
    return Math.floor(Math.random() * (max - min + 1) + min);
  };
  const UserConfig = {
    \u70B9\u8D5E\u8BBE\u7F6E: {
      likeClickDelayMinRange: {
        title: "\u70B9\u8D5E\u968F\u673A\u65F6\u95F4\u5EF6\u8FDF (ms) , \u6700\u5C0F\u968F\u673A\u65F6\u95F4 (\u65E0\u6CD5\u5C11\u4E8E500ms)",
        description: "\u70B9\u8D5E\u5EF6\u8FDF (ms)",
        type: "number",
        default: 2e3,
        min: 500
      },
      likeClickDelayMaxRange: {
        title: "\u70B9\u8D5E\u968F\u673A\u65F6\u95F4\u5EF6\u8FDF (ms) , \u6700\u5927\u968F\u673A\u65F6\u95F4",
        description: "\u70B9\u8D5E\u5EF6\u8FDF (ms)",
        type: "number",
        default: 5e3,
        min: 500
      },
      onlyLikeFollow: {
        title: "\u4EC5\u70B9\u8D5E\u5173\u6CE8\u7528\u6237",
        description: "\u4EC5\u70B9\u8D5E\u5173\u6CE8\u7528\u6237",
        type: "checkbox",
        default: true
      },
      maxLikeNumber: {
        title: "\u6BCF\u4E2A\u4E3B\u64AD\u6BCF\u5929\u70B9\u8D5E\u7684\u6700\u5927\u6570\u91CF",
        description: "\u70B9\u8D5E\u6570\u91CF",
        type: "number",
        min: 0,
        max: 1e3,
        default: 330
      }
    },
    \u6837\u5F0F\u8BBE\u7F6E: {
      showLikeAnimation: {
        title: "\u662F\u5426\u663E\u793A\u70B9\u8D5E\u52A8\u753B",
        description: "\u663E\u793A\u70B9\u8D5E\u540E\u7684\u52A8\u753B\u6548\u679C",
        type: "checkbox",
        default: false
      },
      showLikeCountText: {
        title: "\u662F\u5426\u663E\u793A\u70B9\u8D5E\u6570\u91CF",
        description: "\u663E\u793A\u70B9\u8D5E\u6570\u91CF",
        type: "checkbox",
        default: true
      }
    }
  };
  const {
    showLikeAnimationStore,
    showLikeCountTextStore,
    likeClickDelayMinRangeStore,
    likeClickDelayMaxRangeStore,
    onlyLikeFollowStore,
    maxLikeNumberStore
  } = createUserConfigStorage(UserConfig);
  const maxLikeCounterStore = new GmStorage("maxLikeCounter", {
    date: "",
    total: 0,
    room: {}
  });
  const getToday = (date) => {
    const padStart = (s) => String(s).padStart(2, "0");
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return `${year}-${padStart(month)}-${padStart(day)}`;
  };
  const propSelectorList = [
    ".danmakuPreference",
    ".effectBlock",
    ".blockSetting",
    ".emoticons",
    ".superChat.common-popup-wrap",
    ".chat-input-focus",
    ".medal",
    ".medalAb",
    '.gift-panel-box[style=""]'
  ];
  const LIKE_MIN_DELAY = likeClickDelayMinRangeStore.value;
  const LIKE_MAX_DELAY = likeClickDelayMaxRangeStore.value;
  const MAX_LIKE_NUMBER = maxLikeNumberStore.value;
  const handleLike = (likeButton, roomId, container) => {
    const roomKey = String(roomId);
    let timer;
    let feedbackTimer;
    let generation = 0;
    let stopped = false;
    const withCounter = (action) => typeof navigator.locks?.request === "function"
      ? navigator.locks.request("bilibili-live-auto-like:daily-counter", action)
      : Promise.resolve().then(action);
    const todayCounter = (now) => {
      const date = getToday(now);
      const stored = maxLikeCounterStore.get();
      return stored.date === date ? stored : { date, total: 0, room: {} };
    };
    const resetButton = document.createElement("button");
    resetButton.type = "button";
    resetButton.textContent = "重置今日点赞";
    resetButton.title = "清零本房间今日脚本计数，重新开始自动点赞";
    resetButton.style.cssText = "margin-inline:6px;padding:3px 8px;border:1px solid #ccd7de;border-radius:12px;background:#fff;color:#425965;font:12px/1.5 sans-serif;cursor:pointer";
    likeButton.after(resetButton);
    let menuDate;
    const updateLikeMenu = (counter) => {
      gmMenuCommand.batch(() => {
        gmMenuCommand.reset().create(
          `房间 ${roomId} 点赞数: ${counter.room[roomKey] || 0}`, () => {}
        ).create(
          `${counter.date} 点赞总数: ${counter.total}`, () => {}
        ).create("重置本房间今日点赞", resetToday);
      });
      menuDate = counter.date;
    };
    const schedule = (delay) => {
      clearTimeout(timer);
      const active = generation;
      timer = setTimeout(() => runTick(active), delay);
    };
    const likeNext = (active) => {
      if (stopped || active !== generation || getRoomId() !== roomId || likeButton.isConnected === false) return;
      const now = new Date();
      const counter = todayCounter(now);
      if (menuDate !== counter.date) {
        maxLikeCounterStore.set(counter);
        updateLikeMenu(counter);
      }

      const roomCount = counter.room[roomKey] || 0;
      if (roomCount >= MAX_LIKE_NUMBER) {
        likeStatus = "本房间已达到今日上限（" + roomCount + " 次）";
        // 达到上限后，等到本地时间的下一个午夜再检查。
        const nextMidnight = new Date(now);
        nextMidnight.setHours(24, 0, 0, 0);
        schedule(Math.max(0, nextMidnight.getTime() - Date.now()));
        return;
      }
      const visiblePanel = propSelectorList.some((selector) => {
        const panel = container.querySelector(selector);
        return panel && panel.getClientRects().length > 0 && getComputedStyle(panel).visibility === "visible";
      });
      if (!visiblePanel) {
        simulateClick(likeButton);
        counter.room[roomKey] = roomCount + 1;
        counter.total += 1;
        maxLikeCounterStore.set(counter);
        likeStatus = "运行中，本房间今日已触发 " + counter.room[roomKey] + " 次点击";
        updateLikeMenu(counter);
      } else {
        likeStatus = "聊天区有交互面板，暂缓点赞";
      }
      schedule(random(LIKE_MIN_DELAY, LIKE_MAX_DELAY));
    };
    const runTick = (active) => withCounter(() => likeNext(active)).catch(error => {
      if (stopped || active !== generation) return;
      likeStatus = "执行失败：" + String(error?.message || error);
      console.error(logTag, likeStatus);
      schedule(Math.max(LIKE_MAX_DELAY, 5000));
    });
    async function resetToday() {
      if (stopped || resetButton.disabled || getRoomId() !== roomId) return;
      resetButton.disabled = true;
      try {
        await withCounter(() => {
          if (stopped || getRoomId() !== roomId) return;
          const counter = todayCounter(new Date());
          const oldCount = counter.room[roomKey] || 0;
          counter.total = Math.max(0, counter.total - oldCount);
          counter.room[roomKey] = 0;
          maxLikeCounterStore.set(counter);
          generation++;
          updateLikeMenu(counter);
          schedule(random(LIKE_MIN_DELAY, LIKE_MAX_DELAY));
          resetButton.textContent = "本房间已重置";
        });
      } catch (error) {
        console.error(error);
        resetButton.textContent = "重置失败，可重试";
      } finally {
        resetButton.disabled = false;
        clearTimeout(feedbackTimer);
        feedbackTimer = setTimeout(() => { resetButton.textContent = "重置今日点赞"; }, 1800);
      }
    }
    resetButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void resetToday();
    });
    void runTick(generation);
    return () => {
      stopped = true;
      generation++;
      clearTimeout(timer);
      clearTimeout(feedbackTimer);
      resetButton.remove();
      gmMenuCommand.reset();
    };
  };
  const showLikeAnimation = showLikeAnimationStore.value;
  const showLikeCountText = showLikeCountTextStore.value;
  const addBlockStyle = () => {
    let css = "";
    !showLikeAnimation && (css += `[id^="like-animation"] {display: none !important;}`);
    !showLikeCountText && (css += `.heat-index-scroll-wrapper {display: none !important;}`);
    GM_addStyle(css);
  };
  const getRoomId = () => {
    const roomId = new URL(document.URL).pathname.split("/").find((item) => /^\d+$/.test(item));
    if (!roomId) return;
    return Number(roomId);
  };
  const isOnlyLikeFollow = onlyLikeFollowStore.value;
  let session;
  let styled = false;
  function syncRoom() {
    const roomId = getRoomId();
    const likeBtn = document.querySelector(".like-btn");
    const container = document.querySelector("#chat-control-panel-vm");
    const waiting = !roomId ? "等待进入数字房间" :
      !likeBtn ? "等待网页点赞按钮（.like-btn）" :
      !container ? "等待聊天控制栏（#chat-control-panel-vm）" :
      isOnlyLikeFollow && document.querySelector(".not-yet-follow") ? "仅点赞已关注主播，当前房间已暂停" : "";
    if (session && !waiting && session.roomId === roomId &&
        session.likeBtn === likeBtn && session.container === container) return;
    if (session) {
      session.stop();
      session = null;
    }
    if (waiting) {
      likeStatus = waiting;
      return;
    }
    likeStatus = "已找到点赞按钮和聊天控制栏";
    if (!styled) { addBlockStyle(); styled = true; }
    session = {roomId, likeBtn, container, stop: handleLike(likeBtn, roomId, container)};
  }
  function checkRoom() {
    try { syncRoom(); }
    catch (error) {
      likeStatus = "初始化失败：" + String(error?.message || error);
      console.error(logTag, likeStatus);
    }
  }
  checkRoom();
  setInterval(checkRoom, 1500);
})();
