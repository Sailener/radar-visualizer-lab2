export const MAX_DISTANCE_KM = 150;
export const LIGHT_SPEED_KM_S = 300000;
export const DEFAULT_SETTINGS = Object.freeze({
  measurementsPerRotation: 180,
  rotationSpeed: 10,
  numberOfTargets: 5,
  targetSpeed: 3000,
});

export function distanceFromTime(time) {
  if (typeof time !== "number" || !Number.isFinite(time) || time < 0) {
    throw new Error("Некоректний час поширення сигналу");
  }
  return LIGHT_SPEED_KM_S * time / 2;
}

export function parseScan(message) {
  const data = typeof message === "string" ? JSON.parse(message) : message;
  if (!data || typeof data !== "object" || Array.isArray(data)
    || !Number.isFinite(data.scanAngle) || data.scanAngle < 0 || data.scanAngle >= 360
    || !Array.isArray(data.echoResponses)) {
    throw new Error("Некоректний формат вимірювання");
  }
  const echoes = data.echoResponses.map((echo) => {
    if (!echo || typeof echo !== "object") throw new Error("Некоректне ехо");
    const distance = distanceFromTime(echo.time);
    const power = Number.isFinite(echo.power) && echo.power >= 0 ? echo.power : 1;
    return { distance, power };
  });
  return { angle: data.scanAngle, echoes };
}

export function polarToCanvas(angle, distance, centerX, centerY, radius, range = MAX_DISTANCE_KM) {
  const radians = angle * Math.PI / 180;
  const scale = distance / range * radius;
  return { x: centerX + Math.sin(radians) * scale, y: centerY - Math.cos(radians) * scale };
}

export function trailOpacity(born, current, turns) {
  if (!Number.isFinite(turns) || turns <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - Math.max(0, current - born) / turns));
}

export function signalStrength(power) {
  const value = Number.isFinite(power) && power > 0 ? power : 0.0001;
  return Math.max(0, Math.min(1, (Math.log10(value) + 0.6) / 4.6));
}

export function validateSettings(input) {
  const rules = {
    measurementsPerRotation: [1, 360, true, "Кількість вимірювань"],
    rotationSpeed: [0.1, 60, false, "Швидкість обертання"],
    numberOfTargets: [1, 50, true, "Кількість цілей"],
    targetSpeed: [0, 20000, false, "Швидкість цілей"],
  };
  const result = {};
  for (const [key, [minimum, maximum, integer, label]] of Object.entries(rules)) {
    const raw = input[key];
    if (!["number", "string"].includes(typeof raw) || String(raw).trim() === "") {
      throw new Error(`${label}: введіть число`);
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < minimum || value > maximum || (integer && !Number.isInteger(value))) {
      throw new Error(`${label}: ${integer ? "ціле число " : ""}від ${minimum} до ${maximum}`);
    }
    result[key] = value;
  }
  return result;
}
