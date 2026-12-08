const STORE_KEY = "bateria-camper-settings-v1";
const REFRESH_MS = 15_000;
const form = document.querySelector("#settings-form");
const settings = document.querySelector("#settings");
const connection = document.querySelector("#connection");
const errorBox = document.querySelector("#error");
const refreshButton = document.querySelector("#refresh");
let activeConfig = null;
let refreshTimer = null;

function readForm() {
  return {
    username: document.querySelector("#username").value.trim(),
    key: document.querySelector("#aio-key").value.trim(),
    feed: document.querySelector("#feed-state").value.trim(),
    remember: document.querySelector("#remember").checked,
  };
}

function setStatus(text, kind) {
  connection.textContent = text;
  connection.className = `status-pill status-${kind}`;
}

function setError(message) {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

function rememberConfig(config) {
  if (config.remember) {
    localStorage.setItem(STORE_KEY, JSON.stringify({ key: config.key, feed: config.feed }));
  } else {
    localStorage.removeItem(STORE_KEY);
  }
}

function showConfig(config) {
  document.querySelector("#username").value = "";
  document.querySelector("#aio-key").value = config.key || "";
  document.querySelector("#feed-state").value = config.feed || "estado-bateria";
  document.querySelector("#remember").checked = Boolean(config.key);
}

async function fetchBattery(config) {
  const username = encodeURIComponent(config.username);
  const feed = encodeURIComponent(config.feed);
  const url = `https://io.adafruit.com/api/v2/${username}/feeds/${feed}/data?limit=1`;
  const response = await fetch(url, {
    headers: { "X-AIO-Key": config.key, Accept: "application/json" },
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error("Adafruit no ha aceptado la clave. Comprueba el usuario y la AIO Key.");
  }
  if (response.status === 404) throw new Error(`No encuentro el feed “${config.feed}” en esa cuenta.`);
  if (!response.ok) throw new Error(`Adafruit respondió con el error ${response.status}. Inténtalo de nuevo más tarde.`);
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("El feed todavía no tiene lecturas.");

  const record = rows[0];
  let data = record.value;
  if (typeof data === "string") {
    try { data = JSON.parse(data); }
    catch { throw new Error("El feed existe, pero su contenido no es un paquete JSON válido."); }
  }
  if (data && typeof data === "object" && data.value && typeof data.value === "object" && !("soc" in data)) {
    data = data.value;
  }
  if (!data || typeof data !== "object" || !("soc" in data) || !("current" in data)) {
    throw new Error("El feed no contiene las lecturas esperadas. Comprueba que sea estado-bateria.");
  }
  return { data, createdAt: record.created_at };
}

function formatTime(value) {
  if (!value) return "Hora no disponible";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Hora no disponible";
  return `Lectura de ${date.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
}

function numberValue(value, decimals = 1) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(decimals) : "—";
}

function setReading(id, value, decimals, time) {
  document.querySelector(`#${id}`).textContent = numberValue(value, decimals);
  const timeNode = document.querySelector(`#${id}-time`);
  if (timeNode) timeNode.textContent = formatTime(time);
}

function asBoolean(value) {
  return value === true || value === 1 || String(value).toLowerCase() === "true";
}

function setState(id, dotId, value) {
  const active = asBoolean(value);
  const label = document.querySelector(`#${id}`);
  const dot = document.querySelector(`#${dotId}`);
  label.textContent = active ? "Sí" : "No";
  label.className = active ? "state-on" : "state-off";
  dot.className = active ? "state-dot on" : "state-dot off";
}

function renderBattery(data, createdAt) {
  const soc = Number(data.soc);
  if (!Number.isFinite(soc)) throw new Error("El porcentaje recibido no es un número.");
  const boundedSoc = Math.max(0, Math.min(100, soc));
  document.querySelector("#soc").textContent = Math.round(soc).toString();
  document.querySelector("#gauge").style.setProperty("--soc", `${boundedSoc}%`);
  setReading("voltage", data.voltage, 2, createdAt);
  setReading("current", data.current, 1, createdAt);
  setReading("capacity-remaining", data.capacity_remaining, 1, createdAt);
  document.querySelector("#capacity-nominal").textContent = numberValue(data.capacity_nominal, 0);
  setReading("power", data.power, 1, createdAt);
  document.querySelector("#cycles").textContent = numberValue(data.cycles, 0);

  setState("online-state", "online-dot", data.online);
  setState("charge-state", "charge-dot", data.charge_enabled);
  setState("discharge-state", "discharge-dot", data.discharge_enabled);
  setState("heating-state", "heating-dot", data.internal_heating);

  [1, 2, 3].forEach((index) => {
    document.querySelector(`#temperature-${index}`).textContent = numberValue(data[`temperature_${index}`], 1);
  });
  [1, 2, 3, 4].forEach((index) => {
    document.querySelector(`#cell-${index}`).textContent = numberValue(data[`cell_${index}`], 3);
  });
  document.querySelector("#cell-average").textContent = numberValue(data.cell_average, 4);
  document.querySelector("#cell-min").textContent = numberValue(data.cell_min, 3);
  document.querySelector("#cell-max").textContent = numberValue(data.cell_max, 3);
  document.querySelector("#cell-delta").textContent = numberValue(data.cell_delta, 4);
  document.querySelector("#soc-time").textContent = formatTime(createdAt);

  const age = Date.now() - new Date(createdAt).getTime();
  const fresh = Number.isFinite(age) && age < 90_000;
  setStatus(fresh ? "Conectada" : "Lectura antigua", fresh ? "good" : "bad");
  document.querySelector("#updated").textContent = `Comprobado a las ${new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
}

async function refreshReadings() {
  if (!activeConfig) return;
  refreshButton.disabled = true;
  setError("");
  try {
    const reading = await fetchBattery(activeConfig);
    renderBattery(reading.data, reading.createdAt);
  } catch (error) {
    setStatus("Sin actualizar", "bad");
    setError(error instanceof TypeError ? "No se pudo llegar a Adafruit. Comprueba la conexión a Internet." : error.message);
  } finally {
    refreshButton.disabled = false;
  }
}

function start(config) {
  activeConfig = config;
  refreshButton.disabled = false;
  clearInterval(refreshTimer);
  refreshReadings();
  refreshTimer = setInterval(refreshReadings, REFRESH_MS);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const config = readForm();
  if (!config.username || !config.key || !config.feed) return;
  rememberConfig(config);
  setStatus("Conectando…", "idle");
  settings.open = false;
  start(config);
});

refreshButton.addEventListener("click", refreshReadings);

document.querySelector("#forget").addEventListener("click", () => {
  localStorage.removeItem(STORE_KEY);
  activeConfig = null;
  clearInterval(refreshTimer);
  form.reset();
  document.querySelector("#feed-state").value = "estado-bateria";
  ["soc", "voltage", "current", "capacity-remaining", "capacity-nominal", "power", "cycles",
    "temperature-1", "temperature-2", "temperature-3", "cell-1", "cell-2", "cell-3", "cell-4",
    "cell-average", "cell-min", "cell-max", "cell-delta"].forEach((id) => {
    const node = document.querySelector(`#${id}`);
    if (node) node.textContent = "—";
  });
  ["online-state", "charge-state", "discharge-state", "heating-state"].forEach((id) => {
    const node = document.querySelector(`#${id}`);
    node.textContent = "—";
    node.className = "state-off";
  });
  ["online-dot", "charge-dot", "discharge-dot", "heating-dot"].forEach((id) => {
    document.querySelector(`#${id}`).className = "state-dot off";
  });
  document.querySelector("#gauge").style.setProperty("--soc", "0%");
  document.querySelector("#soc-time").textContent = "Esperando datos";
  document.querySelector("#updated").textContent = "Los datos se actualizarán al conectar.";
  setStatus("Sin configurar", "idle");
  setError("");
  settings.open = true;
});

try {
  settings.open = true;
  const saved = localStorage.getItem(STORE_KEY);
  if (saved) {
    const config = JSON.parse(saved);
    showConfig(config);
    settings.open = true;
    setStatus("Escribe tu usuario", "idle");
  }
} catch {
  localStorage.removeItem(STORE_KEY);
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("service-worker.js").catch(() => {}));
}
