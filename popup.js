const DEFAULTS = { enabled: true, muteNative: true, hideGreen: false };

const $enabled = document.getElementById("enabled");
const $mute = document.getElementById("muteNative");
const $green = document.getElementById("hideGreen");
const $count = document.getElementById("count");
const $countLabel = document.getElementById("countLabel");
const $reset = document.getElementById("reset");

let settings = { ...DEFAULTS };

function plural(n) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "урок или шаг помечен непройденным";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "урока и шага помечено непройденными";
  return "уроков и шагов помечено непройденными";
}

function refresh() {
  chrome.storage.local.get({ settings: DEFAULTS, marks: {} }, (data) => {
    settings = { ...DEFAULTS, ...(data.settings || {}) };
    $enabled.checked = settings.enabled;
    $mute.checked = settings.muteNative;
    $green.checked = settings.hideGreen;
    const n = Object.keys(data.marks || {}).length;
    $count.textContent = n;
    $countLabel.textContent = plural(n);
  });
}

function saveSettings() {
  chrome.storage.local.set({ settings });
}

$enabled.addEventListener("change", () => {
  settings.enabled = $enabled.checked;
  saveSettings();
});

$mute.addEventListener("change", () => {
  settings.muteNative = $mute.checked;
  saveSettings();
});

$green.addEventListener("change", () => {
  settings.hideGreen = $green.checked;
  saveSettings();
});

/* Сброс в два шага, чтобы не потерять отметки случайным кликом */
let armed = false;
let disarmTimer = null;

$reset.addEventListener("click", () => {
  if (!armed) {
    armed = true;
    $reset.textContent = "Точно сбросить? Нажмите ещё раз";
    $reset.classList.add("confirm");
    disarmTimer = setTimeout(disarm, 4000);
    return;
  }
  clearTimeout(disarmTimer);
  chrome.storage.local.set({ marks: {} }, () => {
    disarm();
    refresh();
  });
});

function disarm() {
  armed = false;
  $reset.textContent = "Сбросить все мои отметки";
  $reset.classList.remove("confirm");
}

chrome.storage.onChanged.addListener(refresh);
refresh();
