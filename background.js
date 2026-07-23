/* Stepik: свои галочки — фоновый скрипт.
 * Создаёт пункты контекстного меню (ПКМ) на stepik.org
 * и передаёт выбор в content script. */

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    const base = { documentUrlPatterns: ["*://stepik.org/*"], contexts: ["all"] };
    chrome.contextMenus.create({ id: "spx-parent", title: "Свои галочки", ...base });
    chrome.contextMenus.create({
      id: "mark-step", parentId: "spx-parent",
      title: "Пометить шаг непройденным", ...base
    });
    chrome.contextMenus.create({
      id: "mark-lesson", parentId: "spx-parent",
      title: "Пометить урок / раздел непройденным", ...base
    });
    chrome.contextMenus.create({
      id: "unmark", parentId: "spx-parent",
      title: "Снять отметку (как на Stepik)", ...base
    });
  });

  // Миграция с v1.1: глобальное скрытие зелёного больше не включено по умолчанию
  chrome.storage.local.get({ settings: null }, (data) => {
    const s = data.settings || {};
    if (s.v !== 2) {
      s.v = 2;
      s.hideGreen = false;
      if (s.enabled === undefined) s.enabled = true;
      if (s.muteNative === undefined) s.muteNative = true;
      chrome.storage.local.set({ settings: s });
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || tab.id === undefined) return;
  const action = { "mark-step": "mark-step", "mark-lesson": "mark-lesson", "unmark": "unmark" }[info.menuItemId];
  if (!action) return;
  chrome.tabs.sendMessage(tab.id, { type: "spx-menu", action }).catch(() => {});
});
