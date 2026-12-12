import { DEFAULT_SETTINGS, MAX_DISTANCE_KM, parseScan, polarToCanvas, trailOpacity,
  signalStrength, validateSettings } from "./radar-core.js";

const byId = (id) => document.getElementById(id);
const canvas = byId("radar");
const context = canvas.getContext("2d");
const form = byId("settings-form");
const settingsMessage = byId("settings-message");
const state = {
  settings: { ...DEFAULT_SETTINGS }, points: [], angle: 0, turns: 0,
  previousTime: performance.now(), messages: 0, intervalMessages: 0,
  historyTurns: 3, powerColor: true, connected: false, dirty: false,
  lastReceived: performance.now(),
};
let socket;
let retryTimer;
let retryDelay = 500;
let destroyed = false;
let configurationPending = false;
let displayWidth = 0;
let displayHeight = 0;
let animationId;
let lastTableUpdate = 0;

function advanceTime(now = performance.now()) {
  const current = Math.max(now, state.previousTime);
  state.turns += (current - state.previousTime) * state.settings.rotationSpeed / 60000;
  state.previousTime = current;
}

function setStatus(kind, text) {
  byId("status").dataset.state = kind;
  byId("status").textContent = text;
}

function message(text, kind = "") {
  settingsMessage.textContent = text;
  settingsMessage.dataset.kind = kind;
}

async function requestSettings(method = "GET", changes) {
  const response = await fetch("/radar/config", {
    method,
    headers: changes ? { "Content-Type": "application/json" } : {},
    body: changes ? JSON.stringify(changes) : undefined,
    signal: AbortSignal.timeout(7000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? result.message ?? `Помилка сервісу: ${response.status}`);
  return validateSettings(result.config ?? result);
}

function acceptSettings(settings, replaceInputs = false) {
  advanceTime();
  state.settings = settings;
  byId("rotation-period").replaceChildren(document.createTextNode((60 / settings.rotationSpeed).toFixed(1) + " "));
  const unit = document.createElement("small");
  unit.textContent = "с";
  byId("rotation-period").append(unit);
  if (replaceInputs || !state.dirty) {
    for (const [key, value] of Object.entries(settings)) byId(key).value = value;
  }
}

async function refreshSettings(manual = false) {
  if (configurationPending) return;
  configurationPending = true;
  try {
    const result = await requestSettings();
    acceptSettings(result, manual);
    if (manual) state.dirty = false;
    if (manual || settingsMessage.dataset.kind !== "success") message("Параметри зчитано з емулятора");
  } catch (error) {
    message(error.name === "TimeoutError" ? "Емулятор не відповідає" : error.message, "error");
  } finally {
    configurationPending = false;
  }
}

function renderTable() {
  const recent = state.points.slice(-5).reverse();
  const body = byId("detections");
  if (!recent.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 3;
    cell.className = "muted";
    cell.textContent = "Очікуємо дані";
    row.append(cell);
    body.replaceChildren(row);
    return;
  }
  body.replaceChildren(...recent.map((point) => {
    const row = document.createElement("tr");
    for (const value of [`${point.angle.toFixed(0)}°`, `${point.distance.toFixed(1)} км`, point.power.toPrecision(3)]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    return row;
  }));
}

function clearTrail() {
  state.points = [];
  byId("point-count").textContent = "0";
  byId("last-detection").textContent = "Відбитих сигналів ще немає";
  renderTable();
}

function connect() {
  clearTimeout(retryTimer);
  const previous = socket;
  socket = null;
  if (previous) previous.close();
  state.connected = false;
  setStatus("connecting", "Підключення…");
  const current = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/radar`);
  socket = current;
  current.onopen = () => {
    if (socket !== current) return;
    state.connected = true;
    state.lastReceived = performance.now();
    retryDelay = 500;
    setStatus("connected", "Наживо");
    refreshSettings();
  };
  current.onmessage = (event) => {
    if (socket !== current) return;
    try {
      const scan = parseScan(event.data);
      state.lastReceived = performance.now();
      advanceTime();
      state.angle = scan.angle;
      state.messages += 1;
      state.intervalMessages += 1;
      for (const echo of scan.echoes) {
        if (echo.distance <= MAX_DISTANCE_KM) state.points.push({ ...echo, angle: scan.angle, born: state.turns });
      }
      if (state.points.length > 30000) state.points.splice(0, state.points.length - 30000);
      if (scan.echoes.length) {
        const latest = scan.echoes.at(-1);
        byId("last-detection").textContent = `Остання дальність: ${latest.distance.toFixed(2)} км · азимут ${scan.angle.toFixed(0)}°`;
        renderTable();
      }
      byId("angle").replaceChildren(document.createTextNode(scan.angle.toFixed(0)));
      const unit = document.createElement("small");
      unit.textContent = "°";
      byId("angle").append(unit);
    } catch {
      message("Отримано некоректне вимірювання; пакет пропущено", "error");
    }
  };
  current.onerror = () => {
    if (socket === current) setStatus("disconnected", "Емулятор недоступний");
  };
  current.onclose = () => {
    if (socket !== current || destroyed) return;
    state.connected = false;
    setStatus("disconnected", "Немає зв’язку · повторюємо");
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(8000, retryDelay * 2);
  };
}

function resize() {
  const rectangle = canvas.getBoundingClientRect();
  displayWidth = rectangle.width;
  displayHeight = rectangle.height;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(displayWidth * ratio);
  canvas.height = Math.round(displayHeight * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function draw(now) {
  advanceTime(now);
  const cx = displayWidth / 2;
  const cy = displayHeight / 2;
  const radius = Math.max(1, Math.min(displayWidth, displayHeight) / 2 - 58);
  context.clearRect(0, 0, displayWidth, displayHeight);
  context.fillStyle = "#0b1c22";
  context.beginPath();
  context.arc(cx, cy, radius, 0, 2 * Math.PI);
  context.fill();
  context.strokeStyle = "#23483f";
  context.lineWidth = 1;
  for (let ring = 1; ring <= 5; ring += 1) {
    context.beginPath();
    context.arc(cx, cy, radius * ring / 5, 0, 2 * Math.PI);
    context.stroke();
  }
  for (let angle = 0; angle < 360; angle += 30) {
    const end = polarToCanvas(angle, MAX_DISTANCE_KM, cx, cy, radius);
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(end.x, end.y);
    context.stroke();
  }
  context.font = "14px Segoe UI, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#a4bdba";
  for (const [angle, text] of [[0, "Пн · 0°"], [90, "Сх · 90°"], [180, "Пд · 180°"], [270, "Зх · 270°"]]) {
    const end = polarToCanvas(angle, MAX_DISTANCE_KM, cx, cy, radius + 24);
    context.fillText(text, end.x, end.y);
  }
  context.textAlign = "left";
  context.fillStyle = "#769b8f";
  for (let ring = 1; ring <= 5; ring += 1) context.fillText(`${ring * 30} км`, cx + 7, cy - radius * ring / 5 + 13);
  if (state.connected) {
    const angle = state.angle * Math.PI / 180 - Math.PI / 2;
    context.beginPath();
    context.moveTo(cx, cy);
    context.arc(cx, cy, radius, angle - 0.075, angle);
    context.closePath();
    context.fillStyle = "#69e6b818";
    context.fill();
    const end = polarToCanvas(state.angle, MAX_DISTANCE_KM, cx, cy, radius);
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(end.x, end.y);
    context.strokeStyle = "#69e6b880";
    context.stroke();
  }
  state.points = state.points.filter((point) => state.turns - point.born < state.historyTurns);
  for (const point of state.points) {
    const opacity = trailOpacity(point.born, state.turns, state.historyTurns);
    const position = polarToCanvas(point.angle, point.distance, cx, cy, radius);
    const strength = state.powerColor ? signalStrength(point.power) : 0;
    const hue = 155 - strength * 110;
    context.fillStyle = `hsla(${hue}, 83%, 68%, ${opacity * 0.14})`;
    context.beginPath();
    context.arc(position.x, position.y, 8, 0, 2 * Math.PI);
    context.fill();
    context.fillStyle = `hsla(${hue}, 83%, 68%, ${opacity})`;
    context.beginPath();
    context.arc(position.x, position.y, 3.2, 0, 2 * Math.PI);
    context.fill();
  }
  context.fillStyle = "#88f2c5";
  context.beginPath();
  context.arc(cx, cy, 3, 0, 2 * Math.PI);
  context.fill();
  byId("point-count").textContent = String(state.points.length);
  byId("empty-state").hidden = state.points.length > 0;
  if (now - lastTableUpdate > 1000) {
    renderTable();
    lastTableUpdate = now;
  }
  animationId = requestAnimationFrame(draw);
}

form.addEventListener("input", () => { state.dirty = true; });
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity() || configurationPending) return;
  let next;
  try {
    next = validateSettings(Object.fromEntries(new FormData(form)));
  } catch (error) {
    message(error.message, "error");
    return;
  }
  const changes = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== state.settings[key]));
  if (!Object.keys(changes).length) return message("Ці параметри вже встановлено");
  configurationPending = true;
  byId("apply").disabled = true;
  message("Застосовуємо зміни…");
  try {
    const updated = await requestSettings("PUT", changes);
    if (Object.hasOwn(changes, "numberOfTargets")) clearTrail();
    state.dirty = false;
    acceptSettings(updated, true);
    message("Параметри застосовано", "success");
  } catch (error) {
    message(error.name === "TimeoutError" ? "Емулятор не відповідає" : error.message, "error");
  } finally {
    configurationPending = false;
    byId("apply").disabled = false;
  }
});
byId("refresh").addEventListener("click", () => refreshSettings(true));
byId("reconnect").addEventListener("click", connect);
byId("clear").addEventListener("click", clearTrail);
byId("trail-turns").addEventListener("input", (event) => {
  state.historyTurns = Number(event.target.value);
  byId("trail-value").textContent = `${state.historyTurns} ${state.historyTurns === 1 ? "оберт" : state.historyTurns < 5 ? "оберти" : "обертів"}`;
});
byId("power-toggle").addEventListener("change", (event) => {
  state.powerColor = event.target.checked;
  document.querySelector(".power-legend").hidden = !state.powerColor;
});
canvas.addEventListener("mousemove", (event) => {
  const bounds = canvas.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  const radius = Math.min(displayWidth, displayHeight) / 2 - 58;
  let nearest;
  let minimum = 14;
  for (const point of state.points) {
    const position = polarToCanvas(point.angle, point.distance, displayWidth / 2, displayHeight / 2, radius);
    const distance = Math.hypot(x - position.x, y - position.y);
    if (distance < minimum) { minimum = distance; nearest = point; }
  }
  const tooltip = byId("tooltip");
  tooltip.hidden = !nearest;
  if (nearest) {
    tooltip.textContent = `${nearest.angle.toFixed(0)}° · ${nearest.distance.toFixed(2)} км · P ${nearest.power.toPrecision(3)}`;
    tooltip.style.left = `${Math.max(4, Math.min(x + 14, displayWidth - 250))}px`;
    tooltip.style.top = `${Math.max(4, y - 40)}px`;
  }
});
canvas.addEventListener("mouseleave", () => { byId("tooltip").hidden = true; });
const observer = new ResizeObserver(resize);
observer.observe(canvas);
const rateTimer = setInterval(() => {
  byId("message-rate").textContent = String(state.intervalMessages);
  state.intervalMessages = 0;
}, 1000);
const configurationTimer = setInterval(() => refreshSettings(), 2000);
const healthTimer = setInterval(() => {
  const expectedInterval = 60000 / (state.settings.measurementsPerRotation * state.settings.rotationSpeed);
  if (state.connected && performance.now() - state.lastReceived > Math.max(5000, expectedInterval * 3)) connect();
}, 1000);
window.addEventListener("pagehide", () => {
  destroyed = true;
  clearTimeout(retryTimer);
  clearInterval(rateTimer);
  clearInterval(configurationTimer);
  clearInterval(healthTimer);
  cancelAnimationFrame(animationId);
  observer.disconnect();
  socket?.close();
});
resize();
connect();
refreshSettings();
animationId = requestAnimationFrame(draw);
