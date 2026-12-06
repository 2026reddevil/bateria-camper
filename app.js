const STORE_KEY = "bateria-camper-settings-v1";
const REFRESH_MS = 15_000;
const form = document.querySelector("#settings-form");
const connection = document.querySelector("#connection");
const errorBox = document.querySelector("#error");
const refreshButton = document.querySelector("#refresh");
const welcome = document.querySelector("#welcome");
let activeConfig = null;
let refreshTimer = null;

function readForm() {
  return {
    username: document.querySelector("#username").value.trim(),
    key: document.querySelector("#aio-key").value.trim(),
    feeds: {
      current: document.querySelector("#feed-current").value.trim(),
      soc: document.querySelector("#feed-soc").value.trim(),
      voltage: document.querySelector("#feed-voltage").value.trim(),
    },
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
    localStorage.setItem(STORE_KEY, JSON.stringify({ key: config.key, feeds: config.feeds }));
  } else {
    localStorage.removeItem(STORE_KEY);
  }
}

function showConfig(config) {
  document.querySelector("#username").value = config.username || "";
  document.querySelector("#aio-key").value = config.key || "";
  document.querySelector("#feed-current").value = config.feeds?.current || "amperios";
  document.querySelector("#feed-soc").value = config.feeds?.soc || "porcentaje";
  document.querySelector("#feed-voltage").value = config.feeds?.voltage || "voltaje";
  document.querySelector("#remember").checked = Boolean(config.remember);
}

async function fetchFeed(config, feedKey) {
  const username = encodeURIComponent(config.username);
  const feed = encodeURIComponent(feedKey);
  const url = `https://io.adafruit.com/api/v2/${username}/feeds/${feed}/data?limit=1`;
  const response = await fetch(url, {
    headers: { "X-AIO-Key": config.key, Accept: "application/json" },
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error("Adafruit no ha aceptado la clave. Comprueba el usuario y la AIO Key.");
  }
  if (response.status === 404) {
    throw new Error(`No encuentro el feed “${feedKey}” en esa cuenta.`);
  }
  if (!response.ok) {
    throw new Error(`Adafruit respondió con el error ${response.status}. Inténtalo de nuevo más tarde.`);
  }
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`El feed “${feedKey}” todavía no tiene datos.`);
  }
  return rows[0];
}

function formatTime(value) {
  if (!value) return "Hora no disponible";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Hora no disponible";
  return `Lectura de ${date.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
}

function showReading(id, record, decimals, unit) {
  const number = Number(record.value);
  if (!Number.isFinite(number)) throw new Error(`El feed “${record.feed_key || id}” no contiene un número.`);
  document.querySelector(`#${id}`).textContent = number.toFixed(decimals);
  document.querySelector(`#${id}-time`).textContent = formatTime(record.created_at);
  return number;
}

async function refreshReadings() {
  if (!activeConfig) return;
  refreshButton.disabled = true;
  setError("");
  try {
    const [current, soc, voltage] = await Promise.all([
      fetchFeed(activeConfig, activeConfig.feeds.current),
      fetchFeed(activeConfig, activeConfig.feeds.soc),
      fetchFeed(activeConfig, activeConfig.feeds.voltage),
    ]);
    const amps = showReading("current", current, 1, "A");
    const percentage = showReading("soc", soc, 0, "%");
    showReading("voltage", voltage, 2, "V");

    const boundedSoc = Math.max(0, Math.min(100, percentage));
    document.querySelector("#soc-bar").style.width = `${boundedSoc}%`;
    document.querySelector(".progress-track").setAttribute("aria-valuenow", String(boundedSoc));
    document.querySelector("#current").textContent = Math.abs(amps).toFixed(1);
    document.querySelector("#current-mode").textContent = amps < -0.05 ? "Descargando" : amps > 0.05 ? "Cargando" : "En reposo";

    const records = [current, soc, voltage];
    const oldest = Math.min(...records.map((item) => new Date(item.created_at).getTime()).filter(Number.isFinite));
    const isFresh = Number.isFinite(oldest) && Date.now() - oldest < 90_000;
    setStatus(isFresh ? "Conectada" : "Lecturas antiguas", isFresh ? "good" : "bad");
    welcome.hidden = true;
    document.querySelector("#updated").textContent = `Comprobado a las ${new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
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
  if (!config.username || !config.key || Object.values(config.feeds).some((value) => !value)) return;
  rememberConfig(config);
  setStatus("Conectando…", "idle");
  start(config);
});

refreshButton.addEventListener("click", refreshReadings);

document.querySelector("#forget").addEventListener("click", () => {
  localStorage.removeItem(STORE_KEY);
  activeConfig = null;
  clearInterval(refreshTimer);
  form.reset();
  document.querySelector("#feed-current").value = "amperios";
  document.querySelector("#feed-soc").value = "porcentaje";
  document.querySelector("#feed-voltage").value = "voltaje";
  document.querySelectorAll("#current, #soc, #voltage").forEach((node) => (node.textContent = "—"));
  document.querySelectorAll("#current-time, #soc-time, #voltage-time").forEach((node) => (node.textContent = "Esperando datos"));
  document.querySelector("#current-mode").textContent = "Esperando datos";
  document.querySelector("#soc-bar").style.width = "0%";
  document.querySelector(".progress-track").setAttribute("aria-valuenow", "0");
  document.querySelector("#updated").textContent = "Los datos se actualizarán al conectar.";
  setStatus("Sin configurar", "idle");
  setError("");
  welcome.hidden = false;
});

try {
  const saved = localStorage.getItem(STORE_KEY);
  if (saved) {
    const config = JSON.parse(saved);
    // Keep only the AIO key and feed names. Ask for the username on every visit.
    showConfig({ key: config.key, feeds: config.feeds, remember: Boolean(config.key) });
    setStatus("Sin configurar", "idle");
  }
} catch {
  localStorage.removeItem(STORE_KEY);
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("service-worker.js").catch(() => {}));
}
