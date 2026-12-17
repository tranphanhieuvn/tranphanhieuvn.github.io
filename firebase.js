/*
 * =========================================================================
 * ROBOT PWA-LINK — Logic Web PWA (Firebase RTDB + Điều khiển + AI + CSV)
 * Hướng dẫn: Điền cấu hình Firebase Project của bạn vào firebaseConfig bên dưới.
 * =========================================================================
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase, ref, onValue, set, push, remove } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// ===================== 1. CẤU HÌNH FIREBASE =====================
// Thay đúng thông tin từ Firebase Console -> Project Settings -> Your apps
const firebaseConfig = {
  apiKey: "AIzaSyBjHCnG89ojP3K5qteTq153S8ZkJZk8FX0",
  authDomain: "robot-pwa---link.firebaseapp.com",
  databaseURL: "https://robot-pwa---link-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "robot-pwa---link",
  storageBucket: "robot-pwa---link.firebasestorage.app",
  messagingSenderId: "874214976074",
  appId: "1:874214976074:web:f4220c9c2b8ddf7e7154b3",
  measurementId: "G-0TEY28DHPY"
};

const ADMIN_EMAILS = ["admin@pwalink.com"];
const STATION_COORDS = [22.666, 106.200];
const SAFE_POINT_COORDS = [22.670, 106.210];
const ESP_OFFLINE_TIMEOUT_MS = 15000;

let db = null;
let auth = null;
let currentUser = null;
let isCurrentUserAdmin = false;
let lastAppliedUserEmail = "";

function isAdminEmail(email) {
  return ADMIN_EMAILS.includes(String(email || "").trim().toLowerCase());
}

function requireAdmin(actionName) {
  if (!isCurrentUserAdmin) {
    console.warn(`[RBAC] Chặn thao tác chỉ dành cho Admin: ${actionName}`);
    return false;
  }
  return true;
}
let sosUnsubscribe = null;
let telemetryBound = false;
let renderTimer = null;
let espOnline = false;
let hasFreshTelemetry = false;
let initialTsLoaded = false;
let lastTimestamp = null;
let initialRobotMsLoaded = false;
let lastRobotUpdatedMs = null;
let initialHbLoaded = false;
let lastHeartbeatMs = null;
let lastUartOk = null;
let espWatchdogTimer = null;
let demoMode = false;
let demoTimer = null;
let cmdSeq = Date.now() % 100000;
const experimentLogs = []; // Lưu dữ liệu để xuất CSV báo cáo KHKT

// Trạng thái tổng hợp từ các node thực tế của ESP32 trên Firebase
const liveState = {
  soil: 0,
  soilRaw: 0,
  soilStatus: "NORMAL",
  hasSoilStatus: false,
  water: 0,
  waterRaw: 0,
  waterStatus: "SAFE",
  hasWaterStatus: false,
  aiAlert: "NO DANGER",
  aiNote: "",
  hasAlertAi: false,
  hasRobotAccel: false,
  robotStatus: "",
  vibrationStatus: "",
  soundStatus: "",
  accel: 0,
  vib_ok: true,
  dist: 999,
  mode: "MANUAL",
  moving: false
};

// ===================== 2. THAM CHIẾU DOM =====================
const els = {
  clock: document.getElementById("live-clock"),
  connBadge: document.getElementById("conn-badge"),
  espStatusBadge: document.getElementById("esp-status-badge"),
  userEmailBadge: document.getElementById("user-email-badge"),
  roleBanner: document.getElementById("role-banner"),
  btnViewSos: document.getElementById("btn-view-sos"),
  btnTriggerLandslide: document.getElementById("btn-trigger-landslide"),
  btnToggleVoice: document.getElementById("btn-toggle-voice"),
  btnTestVoice: document.getElementById("btn-test-voice"),
  voiceWarningNotice: document.getElementById("voice-warning-notice"),
  btnLogout: document.getElementById("btn-logout"),
  popup: document.getElementById("popup-alert"),
  cardWater: document.getElementById("card-water"),
  valWater: document.getElementById("val-water"),
  subWater: document.getElementById("sub-water"),
  cardSoil: document.getElementById("card-soil"),
  valSoil: document.getElementById("val-soil"),
  barSoil: document.getElementById("bar-soil"),
  subSoil: document.getElementById("sub-soil"),
  cardAccel: document.getElementById("card-accel"),
  valAccel: document.getElementById("val-accel"),
  subAccel: document.getElementById("sub-accel"),
  cardDist: document.getElementById("card-dist"),
  valDist: document.getElementById("val-dist"),
  valMode: document.getElementById("val-mode"),
  valMoving: document.getElementById("val-moving"),
  btnModeManual: document.getElementById("btn-mode-manual"),
  btnModeAuto: document.getElementById("btn-mode-auto"),
  btnAutoPatrol: document.getElementById("btn-auto-patrol"),
  btnEmergencyStop: document.getElementById("btn-emergency-stop"),
  autoPatrolStatus: document.getElementById("auto-patrol-status"),
  inputAutoScript: document.getElementById("input-auto-script"),
  btnScriptStart: document.getElementById("btn-script-start"),
  btnScriptStop: document.getElementById("btn-script-stop"),
  autoScriptStatus: document.getElementById("auto-script-status"),
  lastCmd: document.getElementById("last-cmd-label"),
  logTbody: document.getElementById("log-tbody"),
  btnToggleDemo: document.getElementById("btn-toggle-demo"),
  btnExportCsv: document.getElementById("btn-export-csv"),
  btnClearLog: document.getElementById("btn-clear-log"),
  camUrl: document.getElementById("input-cam-url"),
  camMixedNote: document.getElementById("cam-mixed-content-note"),
  camImg: document.getElementById("esp32-stream-img"),
  webcamVideo: document.getElementById("local-webcam"),
  camPlaceholder: document.getElementById("cam-placeholder"),
  btnLoadAi: document.getElementById("btn-load-ai"),
  chkAiParallel: document.getElementById("chk-ai-parallel"),
  tmUrl: document.getElementById("input-tm-url"),
  btnLoadTmAi: document.getElementById("btn-load-tm-ai"),
  aiModelStatus: document.getElementById("ai-model-status"),
  aiBboxCanvas: document.getElementById("ai-bbox-canvas"),
  aiOverlay: document.getElementById("ai-overlay"),
  personAlertBadge: document.getElementById("person-alert-badge"),
  mapRouteInfo: document.getElementById("map-route-info"),
  btnSos: document.getElementById("btn-sos"),
  sosModal: document.getElementById("sos-modal"),
  btnCloseSos: document.getElementById("btn-close-sos"),
  sosCoords: document.getElementById("sos-coords"),
  sosRouteSummary: document.getElementById("sos-route-summary"),
  btnFocusRoute: document.getElementById("btn-focus-route"),
  sosListModal: document.getElementById("sos-list-modal"),
  btnCloseSosList: document.getElementById("btn-close-sos-list"),
  sosListTbody: document.getElementById("sos-list-tbody"),
  authOverlay: document.getElementById("auth-overlay"),
  authForm: document.getElementById("auth-form"),
  authEmail: document.getElementById("auth-email"),
  authPassword: document.getElementById("auth-password"),
  btnLogin: document.getElementById("btn-login"),
  btnRegister: document.getElementById("btn-register"),
  authError: document.getElementById("auth-error")
};

// Đồng hồ thời gian thực
setInterval(() => {
  els.clock.textContent = new Date().toLocaleTimeString("vi-VN");
}, 1000);

// ===================== 3. BIỂU ĐỒ CHART.JS =====================
// Nếu CDN Chart.js không tải được (mất mạng) thì bỏ qua biểu đồ, các thông số vẫn hiển thị bình thường
const ctx = document.getElementById("sensorChart").getContext("2d");
const sensorChart = typeof Chart === "undefined" ? null : new Chart(ctx, {
  type: "line",
  data: {
    labels: [],
    datasets: [
      {
        label: "Độ ẩm đất (%)",
        data: [],
        borderColor: "#38bdf8",
        backgroundColor: "rgba(56,189,248,0.12)",
        tension: 0.3,
        yAxisID: "y"
      },
      {
        label: "Rung chấn (m/s²)",
        data: [],
        borderColor: "#f59e0b",
        backgroundColor: "rgba(245,158,11,0.12)",
        tension: 0.3,
        yAxisID: "y1"
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    scales: {
      x: { ticks: { color: "#94a3b8" }, grid: { color: "#1e293b" } },
      y: {
        type: "linear", position: "left", min: 0, max: 100,
        ticks: { color: "#38bdf8" }, grid: { color: "#1e293b" }
      },
      y1: {
        type: "linear", position: "right", min: 0, max: 8,
        ticks: { color: "#f59e0b" }, grid: { drawOnChartArea: false }
      }
    },
    plugins: { legend: { labels: { color: "#f8fafc" } } }
  }
});

function pushChartPoint(timeStr, soil, accel) {
  if (!sensorChart) return; // Không có Chart.js thì bỏ qua
  const MAX_POINTS = 20;
  sensorChart.data.labels.push(timeStr);
  sensorChart.data.datasets[0].data.push(soil);
  sensorChart.data.datasets[1].data.push(accel);
  if (sensorChart.data.labels.length > MAX_POINTS) {
    sensorChart.data.labels.shift();
    sensorChart.data.datasets[0].data.shift();
    sensorChart.data.datasets[1].data.shift();
  }
  sensorChart.update();
}

// ===================== 4. CẬP NHẬT GIAO DIỆN TỪ DỮ LIỆU =====================
let popupTimeout = null;
function showPopup(msg) {
  els.popup.textContent = msg;
  els.popup.classList.add("show");
  clearTimeout(popupTimeout);
  popupTimeout = setTimeout(() => els.popup.classList.remove("show"), 4000);
}

// ===================== 4b. VIỆT HÓA TRẠNG THÁI & GIỌNG NÓI (WEB SPEECH API) =====================
const VOICE_COOLDOWN_MS = 10000;
const MSG_DANGER_VOICE = "Cảnh báo khẩn cấp! Phát hiện nguy hiểm. Đề nghị mọi người nhanh chóng sơ tán đến nơi an toàn!";
const MSG_WATER_VOICE = "Cảnh báo khẩn cấp! Mực nước đang dâng cao, phát hiện ngập nước. Đề nghị mọi người nhanh chóng sơ tán đến nơi an toàn!";
const MSG_FLOOD_VOICE = "Cảnh báo ngập nước! Khu vực đang bị ngập úng nguy hiểm. Đề nghị mọi người di chuyển đến nơi an toàn!";
const MSG_PERSON_VOICE = "Chào bạn, khu vực này đang có nguy cơ sạt lở, vui lòng sơ tán nhanh";
const MSG_LANDSLIDE_VOICE = "Cảnh báo sạt lở! Phát hiện nguy cơ sạt lở đất khẩn cấp. Đề nghị mọi người nhanh chóng sơ tán đến nơi an toàn!";
const MSG_COLLAPSE_VOICE = "Cảnh báo sập gầm! Phát hiện rung chấn mạnh bất thường. Đề nghị mọi người lập tức rời khỏi khu vực nguy hiểm!";

let voiceEnabled = true;
let tmPersonDetected = false;
let tmHazardDetected = false;
let manualLandslideAlert = false;
const voiceLastSpoken = { danger: 0, water: 0, landslide: 0, person: 0, test: 0 };

function sanitizeViText(text) {
  return String(text || "")
    .replace(/\bNO\s+DANGER\b/gi, "BÌNH THƯỜNG")
    .replace(/\bDANGER\b/gi, "NGUY HIỂM")
    .replace(/\bWARNING\b/gi, "CHÚ Ý")
    .replace(/\bSAFE\b/gi, "AN TOÀN")
    .replace(/\bNORMAL\b/gi, "BÌNH THƯỜNG");
}

function toViStatus(raw) {
  const key = String(raw || "").trim().toUpperCase();
  if (key === "DANGER") return "NGUY HIỂM";
  if (key === "WARNING" || key === "HIGH") return "CHÚ Ý";
  if (key === "SAFE") return "AN TOÀN";
  if (key === "NO DANGER" || key === "NORMAL") return "BÌNH THƯỜNG";
  return sanitizeViText(raw) || "BÌNH THƯỜNG";
}

function toViWaterStatus(isDanger) {
  return isDanger ? "NGẬP NƯỚC" : "AN TOÀN";
}

function toViSoilStatus(isDanger, isWarn) {
  if (isDanger) return "BÃO HÒA";
  if (isWarn) return "ẨM CAO";
  return "ỔN ĐỊNH";
}

function toViVibStatus(isDanger) {
  return isDanger ? "CẢNH BÁO SẬP GẦM" : "ỔN ĐỊNH";
}

function findVietnameseVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const exactViVn = voices.find((v) => v.lang && v.lang.toLowerCase().replace("_", "-") === "vi-vn");
  if (exactViVn) return exactViVn;
  return voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("vi")) || null;
}

function showVoiceWarning(show) {
  if (!els.voiceWarningNotice) return;
  els.voiceWarningNotice.style.display = show ? "block" : "none";
}

function speakVietnamese(text, key = "danger", force = false) {
  if (!voiceEnabled && !force) return;
  if (!("speechSynthesis" in window)) {
    showVoiceWarning(true);
    return;
  }

  const viVoice = findVietnameseVoice();
  if (!viVoice) {
    // Tuyệt đối không đọc bằng giọng tiếng Anh nếu trình duyệt thiếu giọng vi-VN
    showVoiceWarning(true);
    if (force) {
      showPopup("⚠️ Trình duyệt chưa có giọng tiếng Việt (vi-VN). Vui lòng cài gói giọng Tiếng Việt!");
    }
    return;
  }
  showVoiceWarning(false);

  const now = Date.now();
  if (!force && now - (voiceLastSpoken[key] || 0) < VOICE_COOLDOWN_MS) return;
  voiceLastSpoken[key] = now;

  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.voice = viVoice;
    utter.lang = viVoice.lang || "vi-VN";
    utter.rate = 0.98;
    utter.pitch = 1.0;
    window.speechSynthesis.speak(utter);
  } catch (err) {
    console.warn("Web Speech API warning:", err);
  }
}

if ("speechSynthesis" in window) {
  const refreshVoices = () => {
    const voices = window.speechSynthesis.getVoices() || [];
    if (voices.length > 0) {
      showVoiceWarning(!findVietnameseVoice());
    }
  };
  if (typeof window.speechSynthesis.onvoiceschanged !== "undefined") {
    window.speechSynthesis.onvoiceschanged = refreshVoices;
  }
  setTimeout(refreshVoices, 1200);
}

if (els.btnToggleVoice) {
  els.btnToggleVoice.addEventListener("click", () => {
    voiceEnabled = !voiceEnabled;
    els.btnToggleVoice.textContent = voiceEnabled ? "🔊 Giọng nói: BẬT" : "🔇 Giọng nói: TẮT";
    els.btnToggleVoice.className = voiceEnabled ? "btn-success" : "";
    if (!voiceEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  });
}

if (els.btnTestVoice) {
  els.btnTestVoice.addEventListener("click", () => {
    if (!requireAdmin("testVoice")) return;
    speakVietnamese("Hệ thống cảnh báo giọng nói tiếng Việt đã sẵn sàng.", "test", true);
  });
}

function setCardTone(cardEl, tone) {
  if (!cardEl) return;
  cardEl.classList.remove("card-safe", "card-warn", "card-danger");
  if (tone) cardEl.classList.add(tone);
}

function renderTelemetry(data) {
  const nowStr = new Date().toLocaleTimeString("vi-VN");
  const rawWater = Number(data.water ?? 0);
  const hasWaterStatus = Boolean(data.hasWaterStatus || data.waterStatus);
  const waterStatus = String(data.waterStatus || (rawWater === 1 ? "DANGER" : "SAFE")).toUpperCase();

  const rawSoil = Number(data.soil ?? 0);
  const soil = rawSoil > 100
    ? Math.round(Math.min(100, Math.max(0, (rawSoil / 4095) * 100)))
    : Math.round(Math.max(0, rawSoil));
  const hasSoilStatus = Boolean(data.hasSoilStatus || data.soilStatus);
  const soilStatus = String(data.soilStatus || (soil >= 80 ? "DANGER" : (soil >= 60 ? "WARNING" : "SAFE"))).toUpperCase();

  const aiAlert = String(data.aiAlert || "NO DANGER").toUpperCase();
  const accel = Number(data.accel || 0);
  const vibOk = data.vib_ok !== false;
  const dist = Number(data.dist ?? 999);
  const mode = data.mode || "MANUAL";
  const moving = data.moving !== undefined ? Boolean(data.moving) : (mode === "AUTO");
  const vibrationStatus = String(data.vibrationStatus || "").toUpperCase();

  const isWaterDanger = hasWaterStatus ? (waterStatus === "DANGER") : (rawWater === 1);
  const isSoilDanger = hasSoilStatus ? (soilStatus === "DANGER") : (soil >= 80);
  const isSoilWarn = hasSoilStatus ? (soilStatus === "WARNING" || soilStatus === "HIGH") : (soil >= 60);
  const isAiDanger = aiAlert === "DANGER";
  const isVibDanger = data.hasRobotAccel ? (vibOk && accel >= 2.5) : (vibrationStatus === "DANGER");
  const isDanger = isWaterDanger || isSoilDanger || isAiDanger || isVibDanger;
  const status = data.status || (isDanger ? "DANGER" : (isSoilWarn ? "WARNING" : "SAFE"));

  const viWater = toViWaterStatus(isWaterDanger);
  const viSoil = toViSoilStatus(isSoilDanger, isSoilWarn);
  const viVib = toViVibStatus(isVibDanger);

  // 1. Mực nước (NGẬP NƯỚC / AN TOÀN)
  const waterAdcMeta = rawWater > 1 ? ` (ADC: ${rawWater})` : "";
  if (isWaterDanger) {
    els.valWater.textContent = "NGẬP NƯỚC";
    els.valWater.style.color = "var(--danger)";
    els.subWater.textContent = `NGUY HIỂM — Phát hiện mực nước dâng${waterAdcMeta} • ${nowStr}`;
    setCardTone(els.cardWater, "card-danger");
  } else {
    els.valWater.textContent = "AN TOÀN";
    els.valWater.style.color = "var(--safe)";
    els.subWater.textContent = `Chưa chạm mốc ngập${waterAdcMeta} • ${nowStr}`;
    setCardTone(els.cardWater, "card-safe");
  }

  // 2. Độ ẩm đất (BÃO HÒA / ẨM CAO / ỔN ĐỊNH)
  const soilAdcMeta = rawSoil > 100 ? ` (ADC: ${rawSoil})` : "";
  els.valSoil.textContent = `${soil}%`;
  els.barSoil.style.width = `${Math.min(100, Math.max(0, soil))}%`;
  if (isSoilDanger) {
    els.barSoil.style.background = "var(--danger)";
    els.subSoil.textContent = `BÃO HÒA${soilAdcMeta} — Nguy cơ sạt lở cao!`;
    setCardTone(els.cardSoil, "card-danger");
  } else if (isSoilWarn) {
    els.barSoil.style.background = "var(--warn)";
    els.subSoil.textContent = `ẨM CAO${soilAdcMeta} — Theo dõi sát`;
    setCardTone(els.cardSoil, "card-warn");
  } else {
    els.barSoil.style.background = "var(--safe)";
    els.subSoil.textContent = `ỔN ĐỊNH${soilAdcMeta} • ${nowStr}`;
    setCardTone(els.cardSoil, "card-safe");
  }

  // 3. Rung chấn LSM6DS3 / Sập gầm (CẢNH BÁO SẬP GẦM / ỔN ĐỊNH)
  if (!data.hasRobotAccel && vibrationStatus) {
    if (isVibDanger) {
      els.valAccel.textContent = "CẢNH BÁO SẬP GẦM";
      els.valAccel.style.color = "var(--danger)";
      els.subAccel.textContent = `NGUY HIỂM — Rung chấn mạnh bất thường • ${nowStr}`;
      setCardTone(els.cardAccel, "card-danger");
    } else {
      els.valAccel.textContent = "ỔN ĐỊNH";
      els.valAccel.style.color = "var(--safe)";
      els.subAccel.textContent = `Cảm biến rung bình thường • ${nowStr}`;
      setCardTone(els.cardAccel, "card-safe");
    }
  } else {
    els.valAccel.style.color = "";
    els.valAccel.textContent = `${accel.toFixed(2)} m/s²`;
    if (!vibOk) {
      els.subAccel.textContent = "Đang di chuyển — Tạm khóa lọc nhiễu động cơ";
      setCardTone(els.cardAccel, "card-warn");
    } else if (accel >= 2.5) {
      els.subAccel.textContent = "CẢNH BÁO SẬP GẦM — Phát hiện rung chấn mạnh!";
      setCardTone(els.cardAccel, "card-danger");
    } else if (accel >= 1.2) {
      els.subAccel.textContent = "CHÚ Ý — Rung chấn nhẹ, theo dõi thêm • " + nowStr;
      setCardTone(els.cardAccel, "card-warn");
    } else {
      els.subAccel.textContent = "ỔN ĐỊNH — Đo tĩnh bình thường • " + nowStr;
      setCardTone(els.cardAccel, "card-safe");
    }
  }

  // 4. Siêu âm & chế độ
  els.valDist.textContent = dist >= 400 ? "> 400 cm" : `${dist} cm`;
  els.valMode.textContent = mode;
  els.valMoving.textContent = moving ? "Đang chạy" : "Đang dừng";
  setCardTone(els.cardDist, dist < 25 ? "card-warn" : "card-safe");

  const aiNoteRaw = String(data.aiNote || "").trim();
  const aiNote = sanitizeViText(aiNoteRaw);
  const isPersonNote = isAiDanger && /người|nguoi|person|xâm nhập|xam nhap/i.test(aiNoteRaw);
  const isLandslideNote = isAiDanger && /sạt lở|sat lo|ngập|ngap|sập gầm|sap gam/i.test(aiNoteRaw);

  // Cập nhật trạng thái AI trên overlay hoàn toàn bằng tiếng Việt nếu chưa bật AI Camera
  if (!isAnyAiRunning() && els.aiOverlay) {
    els.aiOverlay.textContent = isAiDanger
      ? (aiNote ? `AI: ⚠️ ${aiNote}` : "AI: ⚠️ NGUY HIỂM!")
      : "AI: Không có người (Bình thường)";
    els.aiOverlay.style.borderColor = isAiDanger ? "#ef4444" : "#22c55e";
  }

  // Hiện huy hiệu xâm nhập / sạt lở bằng tiếng Việt
  if (els.personAlertBadge && !tmPersonDetected && !tmHazardDetected) {
    if (isPersonNote || isLandslideNote) {
      els.personAlertBadge.textContent = `🚨 ${aiNote || "Cảnh báo nguy hiểm!"}`;
      els.personAlertBadge.style.display = "inline-block";
    } else {
      els.personAlertBadge.style.display = "none";
    }
  }

  // Cập nhật vùng cảnh báo sạt lở 500m trên bản đồ Leaflet
  updateDangerCircle(isSoilDanger || isAiDanger);

  // Đọc cảnh báo tiếng Việt rõ ràng (giữ cơ chế cooldown chống lặp tiếng)
  if (isAiDanger || isWaterDanger || isSoilDanger || isVibDanger) {
    if (isPersonNote) {
      speakVietnamese(MSG_PERSON_VOICE, "person");
    } else if (isWaterDanger) {
      speakVietnamese(MSG_WATER_VOICE, "water");
    } else if (isVibDanger) {
      speakVietnamese(MSG_COLLAPSE_VOICE, "landslide");
    } else if (isLandslideNote || isSoilDanger) {
      speakVietnamese(MSG_LANDSLIDE_VOICE, "landslide");
    } else {
      speakVietnamese(MSG_DANGER_VOICE, "danger");
    }
  }

  if (status === "DANGER") {
    const aiTextVi = isAiDanger
      ? (aiNote ? `NGUY HIỂM (${aiNote})` : "NGUY HIỂM")
      : "BÌNH THƯỜNG";
    showPopup(`🚨 NGUY HIỂM: Nước: ${viWater} | Đất: ${soil}% (${viSoil}) | Rung: ${viVib} | AI: ${aiTextVi}`);
  }

  // Cập nhật biểu đồ & bảng lịch sử (Việt hóa hoàn toàn)
  const statusVi = toViStatus(status);
  pushChartPoint(nowStr, soil, vibOk ? accel : 0);
  appendLogRow({ time: nowStr, soil, accel: accel.toFixed(2), water: viWater, dist, status, statusVi });
}

function appendLogRow(entry) {
  experimentLogs.unshift(entry);
  if (experimentLogs.length > 100) experimentLogs.pop();

  const statusVi = entry.statusVi || toViStatus(entry.status);
  const tagClass = entry.status === "DANGER" ? "tag-danger" : (entry.status === "WARNING" ? "tag-warn" : "tag-safe");
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td>${entry.time}</td>
    <td>${entry.soil}%</td>
    <td>${entry.accel}</td>
    <td>${entry.water}</td>
    <td><span class="tag ${tagClass}">${statusVi}</span></td>
  `;
  els.logTbody.prepend(tr);
  if (els.logTbody.children.length > 100) {
    els.logTbody.removeChild(els.logTbody.lastChild);
  }
}

// ===================== 5. BẢN ĐỒ LEAFLET & SƠ TÁN OSRM =====================
let map = null;
let dangerCircle = null;
let userMarker = null;
let routePolyline = null;

function initMap() {
  if (typeof L === "undefined" || map) return;
  map = L.map("map").setView(STATION_COORDS, 15);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  L.marker(STATION_COORDS)
    .addTo(map)
    .bindPopup("<b>📍 Trạm quan trắc PWA-LINK</b><br>Tọa độ: 22.666, 106.200")
    .openPopup();

  L.marker(SAFE_POINT_COORDS)
    .addTo(map)
    .bindPopup("<b>🏫 Điểm an toàn (Trường học)</b><br>Tọa độ: 22.670, 106.210");
}

function updateDangerCircle(isDanger) {
  if (!map || typeof L === "undefined") return;
  if (isDanger) {
    if (!dangerCircle) {
      dangerCircle = L.circle(STATION_COORDS, {
        radius: 500,
        color: "#ef4444",
        fillColor: "#ef4444",
        fillOpacity: 0.25,
        weight: 2
      })
        .addTo(map)
        .bindPopup("⚠️ <b>VÙNG CẢNH BÁO SẠT LỞ (500m)</b><br>Sơ tán ngay tới Trường học!");
    }
  } else if (dangerCircle) {
    map.removeLayer(dangerCircle);
    dangerCircle = null;
  }
}

async function drawEvacuationRoute(userLat, userLng) {
  if (!map || typeof L === "undefined") return;

  if (userMarker) map.removeLayer(userMarker);
  userMarker = L.marker([userLat, userLng])
    .addTo(map)
    .bindPopup(`<b>🆘 Vị trí của bạn</b><br>${userLat.toFixed(5)}, ${userLng.toFixed(5)}`)
    .openPopup();

  if (routePolyline) {
    map.removeLayer(routePolyline);
    routePolyline = null;
  }

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${userLng},${userLat};${SAFE_POINT_COORDS[1]},${SAFE_POINT_COORDS[0]}?overview=full&geometries=geojson`;
  try {
    const res = await fetch(osrmUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const route = json.routes && json.routes[0];
    if (!route || !route.geometry || !route.geometry.coordinates) {
      throw new Error("Không tìm thấy tuyến đường OSRM");
    }
    const latLngs = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    routePolyline = L.polyline(latLngs, {
      color: "#22c55e",
      weight: 5,
      opacity: 0.9
    }).addTo(map);
    map.fitBounds(routePolyline.getBounds(), { padding: [32, 32] });

    const km = (route.distance / 1000).toFixed(2);
    const mins = Math.max(1, Math.round(route.duration / 60));
    const msg = `🛣️ Tuyến sơ tán tới Trường học: ~${km} km (~${mins} phút)`;
    els.sosRouteSummary.textContent = msg;
    els.mapRouteInfo.textContent = msg;
  } catch (err) {
    console.warn("OSRM fallback:", err);
    routePolyline = L.polyline([[userLat, userLng], SAFE_POINT_COORDS], {
      color: "#f59e0b",
      weight: 4,
      dashArray: "8, 8"
    }).addTo(map);
    map.fitBounds(routePolyline.getBounds(), { padding: [32, 32] });
    const msg = "⚠️ OSRM tạm gián đoạn — Đang hiển thị hướng thẳng tới Trường học (22.670, 106.210).";
    els.sosRouteSummary.textContent = msg;
    els.mapRouteInfo.textContent = msg;
  }
}

// ===================== 6. KẾT NỐI FIREBASE, AUTH & SOS =====================
function resetCardsToStandby(msg) {
  setCardTone(els.cardWater, "");
  els.valWater.textContent = "CHỜ ESP32";
  els.valWater.style.color = "var(--muted)";
  els.subWater.textContent = msg;

  setCardTone(els.cardSoil, "");
  els.valSoil.textContent = "-- %";
  els.barSoil.style.width = "0%";
  els.barSoil.style.background = "var(--safe)";
  els.subSoil.textContent = msg;

  setCardTone(els.cardAccel, "");
  els.valAccel.textContent = "--";
  els.valAccel.style.color = "var(--muted)";
  els.subAccel.textContent = msg;

  setCardTone(els.cardDist, "");
  els.valDist.textContent = "-- cm";
  els.valMode.textContent = "CHỜ KẾT NỐI";
  els.valMoving.textContent = "Chờ kết nối";

  if (!isAnyAiRunning() && els.aiOverlay) {
    els.aiOverlay.textContent = "AI: Chờ ESP32 bật nguồn";
    els.aiOverlay.style.borderColor = "#38bdf8";
  }
  updateDangerCircle(false);
}

function setEspStatus(online, customText) {
  if (online) {
    els.espStatusBadge.className = "pill pill-online";
    els.espStatusBadge.textContent = customText || "🟢 Robot/ESP32: ĐANG BẬT";
    return;
  }
  els.espStatusBadge.className = "pill pill-offline";
  els.espStatusBadge.textContent = customText || "🔴 Robot/ESP32: ĐANG TẮT";
  if (!demoMode) {
    resetCardsToStandby("ESP32 đang tắt — Chờ bật nguồn...");
  }
}

function scheduleTelemetryRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (!demoMode && espOnline && hasFreshTelemetry) renderTelemetry({ ...liveState });
  }, 50);
}

function markEspAlive(customText, freshTelemetry = false) {
  espOnline = true;
  if (freshTelemetry) hasFreshTelemetry = true;
  if (!demoMode) {
    setEspStatus(true, customText);
    if (!hasFreshTelemetry) {
      resetCardsToStandby("ESP32 đã online — Đang chờ dữ liệu UART từ Arduino UNO...");
    }
  }
  clearTimeout(espWatchdogTimer);
  espWatchdogTimer = setTimeout(() => {
    espOnline = false;
    hasFreshTelemetry = false;
    if (!demoMode) setEspStatus(false);
  }, ESP_OFFLINE_TIMEOUT_MS);
  scheduleTelemetryRender();
}

function attachTelemetryListeners() {
  if (telemetryBound || !db) return;
  telemetryBound = true;

  const markOnline = () => {
    if (!demoMode) setConnectionBadge("online", "Trực tuyến: Firebase RTDB");
  };
  const onDbError = (err) => {
    console.error("Firebase listener error:", err);
    setConnectionBadge("offline", "Lỗi Firebase — Kiểm tra Rules/Auth");
  };

  onValue(ref(db, "esp_status"), (snap) => {
    markOnline();
    const val = snap.val();
    const hb = val && typeof val === "object" ? (val.heartbeat_ms ?? null) : null;
    if (!initialHbLoaded) {
      initialHbLoaded = true;
      lastHeartbeatMs = hb;
      lastUartOk = val && typeof val === "object" ? val.uart_ok : null;
      return;
    }
    if (hb !== null && hb !== lastHeartbeatMs) {
      lastHeartbeatMs = hb;
      lastUartOk = val.uart_ok;
      if (val.uart_ok === false) hasFreshTelemetry = false;
      const label = val.uart_ok === false
        ? "🟢 ESP32: ĐANG BẬT (Chờ UNO UART)"
        : "🟢 Robot/ESP32: ĐANG BẬT";
      markEspAlive(label, val.uart_ok === true);
    }
  }, onDbError);

  onValue(ref(db, "sensors/timestamp"), (snap) => {
    markOnline();
    const ts = snap.val();
    if (!initialTsLoaded) {
      initialTsLoaded = true;
      lastTimestamp = ts;
      if (!espOnline) setEspStatus(false, "🔴 Robot/ESP32: ĐANG TẮT");
      return;
    }
    if (ts !== null && ts !== lastTimestamp) {
      lastTimestamp = ts;
      markEspAlive("🟢 Robot/ESP32: ĐANG BẬT", true);
    }
  }, onDbError);

  onValue(ref(db, "sensors/soil"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.soilRaw = Number(snap.val());
      liveState.soil = liveState.soilRaw;
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "sensors/soilStatus"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.soilStatus = String(snap.val()).toUpperCase();
      liveState.hasSoilStatus = true;
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "sensors/water"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.waterRaw = Number(snap.val());
      liveState.water = liveState.waterRaw;
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "sensors/waterStatus"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.waterStatus = String(snap.val()).toUpperCase();
      liveState.hasWaterStatus = true;
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "sensors/accel"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.accel = Number(snap.val());
      liveState.hasRobotAccel = true;
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "alert/ai"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.aiAlert = String(snap.val()).toUpperCase();
      liveState.hasAlertAi = true;
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "alert/note"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.aiNote = String(snap.val());
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "esp_cam/stream_url"), (snap) => {
    const url = snap.val();
    if (url && els.camUrl && !els.camUrl.value.trim()) {
      els.camUrl.value = String(url);
    }
  }, onDbError);

  // Node dự phòng ở nhánh /sensor (số ít) từ ESP32 hiện tại
  onValue(ref(db, "sensor/AI"), (snap) => {
    markOnline();
    if (snap.val() !== null && !liveState.hasAlertAi) {
      liveState.aiAlert = String(snap.val()).toUpperCase();
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "sensor/vibration"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.vibrationStatus = String(snap.val()).toUpperCase();
      scheduleTelemetryRender();
    }
  }, onDbError);

  onValue(ref(db, "sensor/sound"), (snap) => {
    markOnline();
    if (snap.val() !== null) {
      liveState.soundStatus = String(snap.val()).toUpperCase();
      scheduleTelemetryRender();
    }
  }, onDbError);

  // Giữ tương thích & đọc trực tiếp dữ liệu từ node /robot_data (esp32_s3_gateway.ino)
  onValue(ref(db, "robot_data"), (snap) => {
    markOnline();
    const val = snap.val();
    if (val && typeof val === "object") {
      if (val.water !== undefined) {
        liveState.waterRaw = Number(val.water);
        liveState.water = liveState.waterRaw;
        liveState.hasWaterStatus = false;
        liveState.waterStatus = liveState.water === 1 ? "DANGER" : "SAFE";
      }
      if (val.soil !== undefined) {
        liveState.soilRaw = Number(val.soil);
        liveState.soil = liveState.soilRaw;
        liveState.hasSoilStatus = false;
        liveState.soilStatus = liveState.soil >= 80 ? "DANGER" : (liveState.soil >= 60 ? "WARNING" : "SAFE");
      }
      if (val.accel !== undefined) {
        liveState.accel = Number(val.accel);
        liveState.hasRobotAccel = true;
      }
      if (val.vib_ok !== undefined) liveState.vib_ok = val.vib_ok !== false;
      if (val.dist !== undefined) liveState.dist = Number(val.dist);
      if (val.mode !== undefined) liveState.mode = String(val.mode);
      if (val.moving !== undefined) liveState.moving = Boolean(val.moving);
      if (val.status !== undefined) liveState.robotStatus = String(val.status).toUpperCase();

      if (!initialRobotMsLoaded) {
        initialRobotMsLoaded = true;
        lastRobotUpdatedMs = val.updated_ms ?? null;
      } else if (val.updated_ms !== undefined && val.updated_ms !== lastRobotUpdatedMs) {
        lastRobotUpdatedMs = val.updated_ms;
        markEspAlive("🟢 Robot/ESP32: ĐANG BẬT", true);
        return;
      }
      scheduleTelemetryRender();
    } else if (!initialRobotMsLoaded) {
      initialRobotMsLoaded = true;
      lastRobotUpdatedMs = null;
    }
  }, onDbError);
}

function attachSosListListener() {
  if (!db || !requireAdmin("attachSosListListener")) return;
  if (sosUnsubscribe) {
    sosUnsubscribe();
    sosUnsubscribe = null;
  }
  sosUnsubscribe = onValue(ref(db, "sos_alerts"), (snap) => {
    const data = snap.val() || {};
    const rows = Object.entries(data).reverse();
    els.sosListTbody.innerHTML = "";
    if (rows.length === 0) {
      els.sosListTbody.innerHTML = '<tr><td colspan="4" style="color:var(--muted); text-align:center;">Chưa có tín hiệu SOS nào.</td></tr>';
      return;
    }
    rows.forEach(([id, item]) => {
      const lat = Number(item.lat || 0);
      const lng = Number(item.lng || 0);
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${item.timeLocal || item.time || "--"}</td>
        <td>${item.email || "Ẩn danh"}</td>
        <td>${lat.toFixed(5)}, ${lng.toFixed(5)}</td>
        <td style="display:flex; gap:6px;">
          <button data-locate="${lat},${lng}" class="btn-primary" style="padding:4px 8px; font-size:11.5px;">🗺️ Định vị</button>
          <button data-del-sos="${id}" class="btn-danger" style="padding:4px 8px; font-size:11.5px;">🗑️</button>
        </td>
      `;
      els.sosListTbody.appendChild(tr);
    });
  });
}

els.sosListTbody.addEventListener("click", async (e) => {
  if (!requireAdmin("sosListAction")) return;
  const locateVal = e.target.getAttribute("data-locate");
  if (locateVal) {
    const [lat, lng] = locateVal.split(",").map(Number);
    els.sosListModal.classList.remove("open");
    await drawEvacuationRoute(lat, lng);
    document.getElementById("map").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const delId = e.target.getAttribute("data-del-sos");
  if (delId && db) {
    remove(ref(db, `sos_alerts/${delId}`)).catch((err) => console.error("Xóa SOS lỗi:", err));
  }
});

function getCurrentPositionSafe() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ lat: 22.664, lng: 106.198, fallback: true });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, fallback: false }),
      () => resolve({ lat: 22.664, lng: 106.198, fallback: true }),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  });
}

async function triggerSOS() {
  els.sosModal.classList.add("open");
  els.sosCoords.textContent = "Đang định vị GPS của bạn...";
  els.sosRouteSummary.textContent = "Đang tìm đường sơ tán qua OSRM...";

  const { lat, lng, fallback } = await getCurrentPositionSafe();
  els.sosCoords.textContent = fallback
    ? `⚠️ Không lấy được GPS trình duyệt — Dùng tọa độ mặc định gần trạm: ${lat.toFixed(5)}, ${lng.toFixed(5)}`
    : `📍 Tọa độ GPS của bạn: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  if (db) {
    push(ref(db, "sos_alerts"), {
      lat,
      lng,
      time: new Date().toISOString(),
      timeLocal: new Date().toLocaleString("vi-VN"),
      email: currentUser ? currentUser.email : "anonymous"
    }).catch((err) => console.error("Push /sos_alerts lỗi:", err));
  }

  await drawEvacuationRoute(lat, lng);
}

els.btnSos.addEventListener("click", triggerSOS);
els.btnCloseSos.addEventListener("click", () => els.sosModal.classList.remove("open"));
els.btnFocusRoute.addEventListener("click", () => {
  els.sosModal.classList.remove("open");
  document.getElementById("map").scrollIntoView({ behavior: "smooth", block: "center" });
});
els.btnViewSos.addEventListener("click", () => {
  if (!requireAdmin("viewSosList")) return;
  els.sosListModal.classList.add("open");
});
els.btnCloseSosList.addEventListener("click", () => els.sosListModal.classList.remove("open"));

function formatAuthError(err) {
  const code = err?.code || "";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return "Sai email hoặc mật khẩu!";
  }
  if (code === "auth/email-already-in-use") return "Email này đã được đăng ký.";
  if (code === "auth/weak-password") return "Mật khẩu phải có ít nhất 6 ký tự.";
  if (code === "auth/operation-not-allowed") {
    return "Chưa bật Email/Password trong Firebase Console -> Authentication!";
  }
  return err?.message || "Đăng nhập thất bại.";
}

function stopAdminMediaAndAi() {
  cocoRunning = false;
  tmRunning = false;
  aiLoopActive = false;
  tmPersonDetected = false;
  tmHazardDetected = false;
  manualLandslideAlert = false;
  stopWebcam();
  clearAiOverlayCanvas();
  if (els.camImg) {
    els.camImg.removeAttribute("src");
    els.camImg.style.display = "none";
  }
  if (els.camPlaceholder) els.camPlaceholder.style.display = "block";
  activeMediaSource = null;
  if (els.personAlertBadge) els.personAlertBadge.style.display = "none";
  if (els.btnLoadAi) {
    els.btnLoadAi.textContent = "🧠 Bật AI Người (COCO-SSD)";
    els.btnLoadAi.className = "btn-success";
  }
  if (els.btnLoadTmAi) {
    els.btnLoadTmAi.textContent = "🧠 Bật AI Sạt lở";
    els.btnLoadTmAi.className = "btn-primary";
  }
  updateAiModeStatusLabel();
  if (els.btnTriggerLandslide) {
    els.btnTriggerLandslide.textContent = "⚠️ KÍCH HOẠT CẢNH BÁO SẠT LỞ";
    els.btnTriggerLandslide.className = "btn-danger admin-only";
  }
}

function applyRoleUI(user) {
  const prevWasAdmin = isCurrentUserAdmin;
  const prevEmail = lastAppliedUserEmail;
  const nextEmail = user && user.email ? String(user.email) : "";

  const adminControls = [
    els.btnViewSos,
    els.btnTriggerLandslide,
    els.btnTestVoice,
    els.btnToggleDemo,
    els.btnExportCsv,
    els.btnClearLog
  ];

  if (!user) {
    haltAutoControlsOnExit(prevWasAdmin);
    lastAppliedUserEmail = "";
    isCurrentUserAdmin = false;
    document.body.classList.remove("role-admin", "role-user");
    els.authOverlay.classList.remove("hidden");
    els.btnLogout.style.display = "none";
    els.userEmailBadge.style.display = "none";
    if (els.roleBanner) els.roleBanner.style.display = "none";
    if (els.sosListModal) els.sosListModal.classList.remove("open");
    adminControls.forEach((el) => { if (el) el.style.display = "none"; });
    if (demoMode) stopDemoMode();
    stopAdminMediaAndAi();
    if (sosUnsubscribe) {
      sosUnsubscribe();
      sosUnsubscribe = null;
    }
    return;
  }

  const email = nextEmail;
  const isAdmin = isAdminEmail(email);
  if (!isAdmin || (prevEmail && prevEmail !== email)) {
    haltAutoControlsOnExit(prevWasAdmin);
  }
  lastAppliedUserEmail = email;
  isCurrentUserAdmin = isAdmin;

  els.authOverlay.classList.add("hidden");
  document.body.classList.toggle("role-admin", isAdmin);
  document.body.classList.toggle("role-user", !isAdmin);

  els.userEmailBadge.textContent = isAdmin ? `👑 Admin: ${email}` : `👤 ${email}`;
  els.userEmailBadge.style.display = "inline-block";
  els.btnLogout.style.display = "";

  adminControls.forEach((el) => {
    if (el) el.style.display = isAdmin ? "" : "none";
  });

  if (els.roleBanner) {
    els.roleBanner.className = isAdmin
      ? "role-banner role-banner-admin"
      : "role-banner role-banner-user";
    els.roleBanner.textContent = isAdmin
      ? "👑 Chế độ Quản trị viên — Toàn quyền điều khiển hệ thống"
      : "👤 Chế độ Người dân — Chỉ xem cảnh báo & gửi SOS khẩn cấp";
    els.roleBanner.style.display = "flex";
  }

  if (!isAdmin) {
    if (demoMode) stopDemoMode();
    stopAdminMediaAndAi();
    if (els.sosListModal) els.sosListModal.classList.remove("open");
    if (sosUnsubscribe) {
      sosUnsubscribe();
      sosUnsubscribe = null;
    }
  } else {
    attachSosListListener();
  }

  setTimeout(() => {
    if (map) map.invalidateSize();
    if (sensorChart) sensorChart.resize();
  }, 220);
}

function initFirebase() {
  initMap();

  if (firebaseConfig.apiKey.includes("DAN_WEB_API_KEY")) {
    setConnectionBadge("demo", "Chưa điền Firebase Key — Tự bật Mô phỏng");
    isCurrentUserAdmin = true;
    document.body.classList.add("role-admin");
    els.authOverlay.classList.add("hidden");
    startDemoMode();
    return;
  }

  try {
    const app = initializeApp(firebaseConfig);
    db = getDatabase(app);
    auth = getAuth(app);

    els.authForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      els.authError.textContent = "";
      try {
        await signInWithEmailAndPassword(auth, els.authEmail.value.trim(), els.authPassword.value);
      } catch (err) {
        els.authError.textContent = formatAuthError(err);
      }
    });

    els.btnRegister.addEventListener("click", async () => {
      els.authError.textContent = "";
      try {
        await createUserWithEmailAndPassword(auth, els.authEmail.value.trim(), els.authPassword.value);
      } catch (err) {
        els.authError.textContent = formatAuthError(err);
      }
    });

    els.btnLogout.addEventListener("click", async () => {
      await haltAutoControlsOnExit(isCurrentUserAdmin);
      await signOut(auth);
    });

    onAuthStateChanged(auth, (user) => {
      currentUser = user;
      applyRoleUI(user);
      if (user) {
        attachTelemetryListeners();
      }
    });
  } catch (err) {
    console.error("Init Firebase failed:", err);
    setConnectionBadge("demo", "Lỗi cấu hình — Dùng chế độ Mô phỏng");
    els.authOverlay.classList.add("hidden");
  }
}

function setConnectionBadge(type, text) {
  els.connBadge.className = `pill pill-${type}`;
  els.connBadge.textContent = text;
}

// ===================== 6. GỬI LỆNH ĐIỀU KHIỂN 2 CHIỀU + TỰ ĐỘNG (CHỈ ADMIN) =====================
const ALLOWED_SCRIPT_CMDS = new Set(["F", "B", "L", "R", "S", "A", "M", "Z", "X", "T"]);
let autoPatrolActive = false;
let scriptRunning = false;
let scriptRunToken = 0;
let scriptStepTimer = null;

function updateAutoPatrolUI() {
  if (els.btnAutoPatrol) {
    els.btnAutoPatrol.textContent = autoPatrolActive ? "🛑 Tắt Tự động tuần tra" : "🚁 Tự động tuần tra";
    els.btnAutoPatrol.className = autoPatrolActive ? "btn-danger admin-only" : "btn-primary admin-only";
  }
  if (els.autoPatrolStatus) {
    els.autoPatrolStatus.textContent = autoPatrolActive
      ? "🚁 Đang ở chế độ AUTO — Tự động tuần tra né vật cản"
      : "Chế độ điều khiển: MANUAL / DỪNG";
    els.autoPatrolStatus.classList.toggle("is-auto", autoPatrolActive);
  }
  if (els.btnModeAuto && els.btnModeManual) {
    els.btnModeAuto.classList.toggle("btn-primary", autoPatrolActive);
    els.btnModeManual.classList.toggle("btn-primary", !autoPatrolActive);
  }
}

function stopAutoScript(statusMsg) {
  scriptRunToken++;
  if (scriptStepTimer) {
    clearTimeout(scriptStepTimer);
    scriptStepTimer = null;
  }
  scriptRunning = false;
  if (els.btnScriptStart) els.btnScriptStart.disabled = false;
  if (els.btnScriptStop) els.btnScriptStop.disabled = true;
  if (statusMsg && els.autoScriptStatus) {
    els.autoScriptStatus.textContent = statusMsg;
  }
}

async function haltAutoControlsOnExit(wasAdmin) {
  const hadAuto = scriptRunning || autoPatrolActive;
  stopAutoScript("Sẵn sàng — nhập chuỗi lệnh rồi bấm ▶ Bắt đầu");
  autoPatrolActive = false;
  updateAutoPatrolUI();
  if (els.lastCmd) els.lastCmd.textContent = "S";
  if (els.valMode) els.valMode.textContent = "MANUAL";
  if (els.valMoving) els.valMoving.textContent = "Đang dừng";

  if (hadAuto && wasAdmin && db && !demoMode) {
    cmdSeq++;
    try {
      await set(ref(db, "robot_control"), { cmd: "S", seq: cmdSeq, ts: Date.now() });
    } catch (e) {
      console.error("Gửi lệnh S khi thoát lỗi:", e);
    }
  }
}

function parseAutoScript(rawText) {
  const raw = String(rawText || "").trim();
  if (!raw) {
    return { error: "Vui lòng nhập chuỗi kịch bản (VD: F:2,L:1,F:3,S:1)." };
  }
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) {
    return { error: "Chuỗi kịch bản trống." };
  }
  const steps = [];
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    const colonIdx = seg.indexOf(":");
    if (colonIdx <= 0) {
      return { error: `Sai cú pháp ở bước ${i + 1} ("${seg}"). Đúng dạng: LỆNH:GIÂY (VD: F:2).` };
    }
    const cmd = seg.slice(0, colonIdx).trim().toUpperCase();
    const secStr = seg.slice(colonIdx + 1).trim();
    const sec = Number(secStr);
    if (!ALLOWED_SCRIPT_CMDS.has(cmd)) {
      return { error: `Lệnh "${cmd}" ở bước ${i + 1} không hợp lệ. Chỉ hỗ trợ: F, B, L, R, S, A, M, Z, X, T.` };
    }
    if (!Number.isFinite(sec) || sec <= 0 || sec > 300) {
      return { error: `Thời gian "${secStr}" ở bước ${i + 1} phải là số > 0 và <= 300 giây.` };
    }
    steps.push({ cmd, sec });
  }
  return { steps };
}

function waitScriptDelay(ms, token) {
  return new Promise((resolve) => {
    scriptStepTimer = setTimeout(() => {
      scriptStepTimer = null;
      resolve(token === scriptRunToken && isCurrentUserAdmin);
    }, ms);
  });
}

async function runAutoScript() {
  if (!requireAdmin("startAutoScript")) return;
  const parsed = parseAutoScript(els.inputAutoScript ? els.inputAutoScript.value : "");
  if (parsed.error) {
    if (els.autoScriptStatus) els.autoScriptStatus.textContent = `⚠️ ${parsed.error}`;
    showPopup(`⚠️ ${parsed.error}`);
    return;
  }

  stopAutoScript();
  if (autoPatrolActive) {
    autoPatrolActive = false;
    updateAutoPatrolUI();
  }

  const steps = parsed.steps;
  const total = steps.length;
  const myToken = ++scriptRunToken;
  scriptRunning = true;
  if (els.btnScriptStart) els.btnScriptStart.disabled = true;
  if (els.btnScriptStop) els.btnScriptStop.disabled = false;

  for (let idx = 0; idx < total; idx++) {
    if (myToken !== scriptRunToken || !isCurrentUserAdmin) return;
    const step = steps[idx];
    if (els.autoScriptStatus) {
      els.autoScriptStatus.textContent = `▶️ Đang chạy bước ${idx + 1}/${total} (${step.cmd} — ${step.sec} giây)...`;
    }
    await sendCommand(step.cmd);
    if (step.cmd === "A") {
      autoPatrolActive = true;
      updateAutoPatrolUI();
    } else if (step.cmd === "M" || step.cmd === "S") {
      autoPatrolActive = false;
      updateAutoPatrolUI();
    }
    const ok = await waitScriptDelay(Math.round(step.sec * 1000), myToken);
    if (!ok) return;
  }

  if (myToken !== scriptRunToken || !isCurrentUserAdmin) return;
  scriptRunning = false;
  autoPatrolActive = false;
  updateAutoPatrolUI();
  if (els.btnScriptStart) els.btnScriptStart.disabled = false;
  if (els.btnScriptStop) els.btnScriptStop.disabled = true;
  await sendCommand("S");
  if (els.valMode) els.valMode.textContent = "MANUAL";
  if (els.valMoving) els.valMoving.textContent = "Đang dừng";
  if (els.autoScriptStatus) {
    els.autoScriptStatus.textContent = `✅ Hoàn tất kịch bản (${total}/${total} bước) — đã tự gửi lệnh S (Dừng).`;
  }
}

async function sendCommand(cmd) {
  if (!requireAdmin("sendCommand")) return;
  els.lastCmd.textContent = cmd;
  cmdSeq++;

  document.querySelectorAll(".dpad button").forEach((b) => {
    b.classList.toggle("active-cmd", b.dataset.cmd === cmd);
  });

  if (cmd === "A") {
    if (els.valMode) els.valMode.textContent = "AUTO";
    if (els.valMoving) els.valMoving.textContent = "Đang tuần tra";
  } else if (cmd === "M" || cmd === "S") {
    if (els.valMode) els.valMode.textContent = "MANUAL";
    if (els.valMoving) els.valMoving.textContent = "Đang dừng";
  } else if (cmd === "F" || cmd === "B" || cmd === "L" || cmd === "R") {
    if (els.valMoving) els.valMoving.textContent = "Đang chạy";
  }

  if (db && !demoMode) {
    try {
      await set(ref(db, "robot_control"), { cmd, seq: cmdSeq, ts: Date.now() });
    } catch (e) {
      console.error("Gửi lệnh thất bại:", e);
    }
  }
}

// Gắn sự kiện nút D-Pad (nhấn giữ để chạy, thả ra tự STOP cho an toàn)
document.querySelectorAll(".dpad button[data-cmd]").forEach((btn) => {
  const cmd = btn.dataset.cmd;
  if (cmd === "S") {
    btn.addEventListener("click", () => {
      if (!requireAdmin("stopButton")) return;
      stopAutoScript("🛑 Đã dừng khẩn cấp — đã gửi lệnh S.");
      autoPatrolActive = false;
      updateAutoPatrolUI();
      sendCommand("S");
    });
  } else {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (!requireAdmin("dpadMove")) return;
      if (scriptRunning) stopAutoScript("⏹ Đã ngắt kịch bản để lái thủ công.");
      if (autoPatrolActive) {
        autoPatrolActive = false;
        updateAutoPatrolUI();
      }
      sendCommand(cmd);
    });
    btn.addEventListener("pointerup", () => sendCommand("S"));
    btn.addEventListener("pointerleave", () => { if (els.lastCmd.textContent === cmd) sendCommand("S"); });
  }
});

if (els.btnModeManual) {
  els.btnModeManual.addEventListener("click", () => {
    if (!requireAdmin("modeManual")) return;
    if (scriptRunning) stopAutoScript("⏹ Đã dừng kịch bản — chuyển sang MANUAL.");
    autoPatrolActive = false;
    updateAutoPatrolUI();
    sendCommand("M");
  });
}
if (els.btnModeAuto) {
  els.btnModeAuto.addEventListener("click", () => {
    if (!requireAdmin("modeAuto")) return;
    if (scriptRunning) stopAutoScript("⏹ Đã dừng kịch bản — bật chế độ AUTO.");
    autoPatrolActive = true;
    updateAutoPatrolUI();
    sendCommand("A");
  });
}
if (els.btnAutoPatrol) {
  els.btnAutoPatrol.addEventListener("click", () => {
    if (!requireAdmin("autoPatrol")) return;
    if (scriptRunning) stopAutoScript("⏹ Đã dừng kịch bản để chuyển trạng thái tuần tra.");
    autoPatrolActive = !autoPatrolActive;
    updateAutoPatrolUI();
    sendCommand(autoPatrolActive ? "A" : "S");
  });
}
if (els.btnEmergencyStop) {
  els.btnEmergencyStop.addEventListener("click", () => {
    if (!requireAdmin("emergencyStop")) return;
    stopAutoScript("🛑 Dừng khẩn cấp — đã gửi ngay lệnh S.");
    autoPatrolActive = false;
    updateAutoPatrolUI();
    sendCommand("S");
  });
}
if (els.btnScriptStart) {
  els.btnScriptStart.addEventListener("click", runAutoScript);
}
if (els.btnScriptStop) {
  els.btnScriptStop.addEventListener("click", () => {
    if (!requireAdmin("stopAutoScript")) return;
    stopAutoScript("⏹ Đã dừng kịch bản — đã gửi lệnh S.");
    autoPatrolActive = false;
    updateAutoPatrolUI();
    sendCommand("S");
  });
}
document.getElementById("btn-mute-buzzer").addEventListener("click", () => sendCommand("T"));

// Điều khiển bằng bàn phím W/A/S/D hoặc mũi tên (chặn khi User thường)
const keyMap = { w: "F", ArrowUp: "F", s: "B", ArrowDown: "B", a: "L", ArrowLeft: "L", d: "R", ArrowRight: "R", " ": "S" };
window.addEventListener("keydown", (e) => {
  if (!isCurrentUserAdmin) return;
  if (document.activeElement.tagName === "INPUT") return;
  const cmd = keyMap[e.key] || keyMap[e.key.toLowerCase()];
  if (cmd && !e.repeat) {
    e.preventDefault();
    sendCommand(cmd);
  }
});
window.addEventListener("keyup", (e) => {
  if (!isCurrentUserAdmin) return;
  if (document.activeElement.tagName === "INPUT") return;
  const cmd = keyMap[e.key] || keyMap[e.key.toLowerCase()];
  if (cmd && cmd !== "S") sendCommand("S");
});

// ===================== 7. CHẾ ĐỘ MÔ PHỎNG DEMO & XUẤT CSV (CHỈ ADMIN) =====================
function startDemoMode() {
  if (!requireAdmin("startDemoMode")) return;
  demoMode = true;
  els.btnToggleDemo.textContent = "⏹️ Tắt Mô phỏng";
  setConnectionBadge("demo", "Chế độ: Mô phỏng Demo");
  els.espStatusBadge.className = "pill pill-demo";
  els.espStatusBadge.textContent = "⚡ Robot/ESP32: MÔ PHỎNG";
  clearInterval(demoTimer);
  demoTimer = setInterval(() => {
    const spike = Math.random() < 0.2;
    const isWaterDanger = spike && Math.random() < 0.5;
    const soilVal = spike ? Math.floor(80 + Math.random() * 18) : Math.floor(38 + Math.random() * 20);
    renderTelemetry({
      water: isWaterDanger ? 1 : 0,
      waterStatus: isWaterDanger ? "DANGER" : "SAFE",
      hasWaterStatus: true,
      soil: soilVal,
      soilStatus: soilVal >= 80 ? "DANGER" : (soilVal >= 60 ? "WARNING" : "SAFE"),
      hasSoilStatus: true,
      aiAlert: spike ? "DANGER" : "NO DANGER",
      hasRobotAccel: true,
      accel: spike ? Number((2.6 + Math.random() * 1.8).toFixed(2)) : Number((0.08 + Math.random() * 0.25).toFixed(2)),
      vib_ok: true,
      dist: Math.floor(25 + Math.random() * 110),
      mode: els.lastCmd.textContent === "A" ? "AUTO" : "MANUAL",
      moving: els.lastCmd.textContent !== "S"
    });
  }, 1500);
}

function stopDemoMode() {
  demoMode = false;
  clearInterval(demoTimer);
  els.btnToggleDemo.textContent = "⚡ Bật Mô phỏng";
  setConnectionBadge(db ? "online" : "offline", db ? "Trực tuyến: Firebase RTDB" : "Chưa kết nối Firebase");
  setEspStatus(espOnline);
  if (espOnline && !hasFreshTelemetry) {
    resetCardsToStandby("ESP32 đã online — Đang chờ dữ liệu UART từ Arduino UNO...");
  } else if (espOnline && hasFreshTelemetry) {
    scheduleTelemetryRender();
  }
}

els.btnToggleDemo.addEventListener("click", () => {
  if (!requireAdmin("toggleDemo")) return;
  if (demoMode) stopDemoMode();
  else startDemoMode();
});
els.btnClearLog.addEventListener("click", () => {
  if (!requireAdmin("clearLog")) return;
  experimentLogs.length = 0;
  els.logTbody.innerHTML = "";
});

// Xuất CSV số liệu thực nghiệm (rất hữu ích khi viết báo cáo KHKT!)
els.btnExportCsv.addEventListener("click", () => {
  if (!requireAdmin("exportCsv")) return;
  if (experimentLogs.length === 0) return alert("Chưa có dữ liệu đo để xuất!");
  const header = "Thoi_gian,Do_am_dat_pct,Rung_chan_ms2,Muc_nuoc,Khoang_cach_cm,Trang_thai\n";
  const rows = experimentLogs.map((r) => `${r.time},${r.soil},${r.accel},${r.water},${r.dist},${r.statusVi || toViStatus(r.status)}`).join("\n");
  const blob = new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `so_lieu_thuc_nghiem_PWA_LINK_${Date.now()}.csv`;
  link.click();
});

// ===================== 8. ESP32-CAM & AI KÉP (COCO-SSD NGƯỜI + TEACHABLE MACHINE SẠT LỞ) =====================
let cocoModel = null;
let tmModel = null;
let cocoRunning = false;
let tmRunning = false;
let cocoLoading = false;
let tmLoading = false;
let aiLoopActive = false;
let activeMediaSource = null; // img (ESP32-CAM) hoặc video (Webcam)

let lastCocoPushMs = 0;
let lastTmPushMs = 0;
let lastPersonSeenMs = 0;
let lastHazardSeenMs = 0;
let cocoAlertWasPushed = false;
let tmHazardAlertPushed = false;

const PERSON_SCORE_THRESHOLD = 0.55;
const TM_HAZARD_THRESHOLD = 0.70;
const aiFrameCanvas = document.createElement("canvas");
const aiFrameCtx = aiFrameCanvas.getContext("2d", { willReadFrequently: true });

function isAnyAiRunning() {
  return cocoRunning || tmRunning;
}

function updateAiModeStatusLabel() {
  if (!els.aiModelStatus) return;
  if (cocoRunning && tmRunning) {
    els.aiModelStatus.textContent = "Đang chạy SONG SONG: COCO-SSD (Người) + Teachable Machine (Sạt lở/Ngập)";
  } else if (cocoRunning) {
    els.aiModelStatus.textContent = "Chế độ 1: COCO-SSD nhận diện người (Tiếng Việt)";
  } else if (tmRunning) {
    els.aiModelStatus.textContent = "Chế độ 2: Teachable Machine (an_toan / sat_lo / ngap_nuoc)";
  } else {
    els.aiModelStatus.textContent = "Chế độ kép: COCO-SSD (Người) & Teachable Machine (an_toan / sat_lo / ngap_nuoc)";
  }
}

function clearAiOverlayCanvas() {
  if (!els.aiBboxCanvas) return;
  const ctx2d = els.aiBboxCanvas.getContext("2d");
  if (ctx2d) ctx2d.clearRect(0, 0, els.aiBboxCanvas.width, els.aiBboxCanvas.height);
}

function prepareAiOverlayCanvas(srcW, srcH) {
  if (!els.aiBboxCanvas || !srcW || !srcH) return null;
  const cw = els.aiBboxCanvas.clientWidth || 640;
  const ch = els.aiBboxCanvas.clientHeight || 360;
  if (els.aiBboxCanvas.width !== cw) els.aiBboxCanvas.width = cw;
  if (els.aiBboxCanvas.height !== ch) els.aiBboxCanvas.height = ch;

  const ctx2d = els.aiBboxCanvas.getContext("2d");
  if (!ctx2d) return null;
  ctx2d.clearRect(0, 0, cw, ch);

  // Tính vùng hiển thị khớp chính xác với object-fit: contain
  const scale = Math.min(cw / srcW, ch / srcH);
  return {
    ctx2d,
    cw,
    ch,
    scale,
    offsetX: (cw - srcW * scale) / 2,
    offsetY: (ch - srcH * scale) / 2
  };
}

function drawAiDetections(persons, hazardBox, srcW, srcH) {
  const layout = prepareAiOverlayCanvas(srcW, srcH);
  if (!layout) return;
  const { ctx2d, scale, offsetX, offsetY } = layout;

  if (hazardBox) {
    const fw = srcW * scale;
    const fh = srcH * scale;
    ctx2d.lineWidth = 4;
    ctx2d.strokeStyle = "#ef4444";
    ctx2d.shadowColor = "rgba(239, 68, 68, 0.9)";
    ctx2d.shadowBlur = 14;
    ctx2d.strokeRect(offsetX + 4, offsetY + 4, Math.max(20, fw - 8), Math.max(20, fh - 8));
    ctx2d.shadowBlur = 0;

    ctx2d.font = "bold 14px 'Segoe UI', sans-serif";
    const hW = ctx2d.measureText(hazardBox.label).width + 18;
    const hX = offsetX + 10;
    const hY = offsetY + 10;
    ctx2d.fillStyle = "#b91c1c";
    ctx2d.fillRect(hX, hY, hW, 26);
    ctx2d.fillStyle = "#ffffff";
    ctx2d.fillText(hazardBox.label, hX + 9, hY + 18);
  }

  if (persons && persons.length > 0) {
    ctx2d.lineWidth = 3;
    ctx2d.font = "bold 13px 'Segoe UI', sans-serif";
    persons.forEach((p) => {
      const [bx, by, bw, bh] = p.bbox;
      const x = offsetX + bx * scale;
      const y = offsetY + by * scale;
      const w = bw * scale;
      const h = bh * scale;

      ctx2d.strokeStyle = "#ef4444";
      ctx2d.shadowColor = "rgba(239, 68, 68, 0.85)";
      ctx2d.shadowBlur = 10;
      ctx2d.strokeRect(x, y, w, h);
      ctx2d.shadowBlur = 0;

      const label = `Phát hiện người (${Math.round(p.score * 100)}%)`;
      const textW = ctx2d.measureText(label).width + 12;
      const labelY = Math.max(0, y - 22);
      ctx2d.fillStyle = "#dc2626";
      ctx2d.fillRect(x, labelY, textW, 22);
      ctx2d.fillStyle = "#ffffff";
      ctx2d.fillText(label, x + 6, labelY + 15);
    });
  }
}

function classifyTmLabel(className) {
  const norm = String(className || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (/sat_?lo|landslide|sut_?dat/.test(norm)) return "sat_lo";
  if (/ngap_?nuoc|ngap|lu_?lut|flood/.test(norm)) return "ngap_nuoc";
  return "an_toan";
}

function pushFirebaseAiAlert(aiState, note, source) {
  if (!db || demoMode || manualLandslideAlert) return;
  set(ref(db, "alert"), {
    ai: aiState,
    note,
    source,
    ts: Date.now()
  }).catch((err) => console.warn(`Push /alert (${source}) lỗi:`, err));
}

function stopCocoAi(updateStatus = true) {
  cocoRunning = false;
  tmPersonDetected = false;
  if (els.btnLoadAi) {
    els.btnLoadAi.textContent = "🧠 Bật AI Người (COCO-SSD)";
    els.btnLoadAi.className = "btn-success";
  }
  if (cocoAlertWasPushed) {
    cocoAlertWasPushed = false;
    if (!tmHazardAlertPushed && !manualLandslideAlert) {
      pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_COCO_SSD");
    }
  }
  if (updateStatus) {
    clearAiOverlayCanvas();
    if (!tmHazardDetected && els.personAlertBadge) els.personAlertBadge.style.display = "none";
    updateAiModeStatusLabel();
    if (!isAnyAiRunning() && els.aiOverlay) {
      els.aiOverlay.textContent = "AI: Đã tắt (Không có người)";
      els.aiOverlay.style.borderColor = "#38bdf8";
    }
  }
}

function stopTmAi(updateStatus = true) {
  tmRunning = false;
  tmHazardDetected = false;
  if (els.btnLoadTmAi) {
    els.btnLoadTmAi.textContent = "🧠 Bật AI Sạt lở";
    els.btnLoadTmAi.className = "btn-primary";
  }
  if (tmHazardAlertPushed) {
    tmHazardAlertPushed = false;
    if (!tmPersonDetected && !manualLandslideAlert) {
      pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_TM_AI");
      sendCommand("X");
    }
  }
  if (updateStatus) {
    clearAiOverlayCanvas();
    if (!tmPersonDetected && els.personAlertBadge) els.personAlertBadge.style.display = "none";
    updateAiModeStatusLabel();
    if (!isAnyAiRunning() && els.aiOverlay) {
      els.aiOverlay.textContent = "AI Sạt lở: Đã tắt";
      els.aiOverlay.style.borderColor = "#38bdf8";
    }
  }
}

// Khởi tạo nhắc nhở Mixed Content khi chạy HTTPS/APK và khôi phục link Teachable Machine đã lưu
if (els.camMixedNote && window.location.protocol === "https:") {
  els.camMixedNote.classList.add("https-warn");
}
try {
  const savedTmUrl = localStorage.getItem("pwa_link_tm_url");
  if (savedTmUrl && els.tmUrl && !els.tmUrl.value) {
    els.tmUrl.value = savedTmUrl;
  }
} catch (_) {}

document.getElementById("btn-connect-cam").addEventListener("click", () => {
  if (!requireAdmin("connectCam")) return;
  const url = els.camUrl.value.trim();
  if (!url) return alert("Vui lòng nhập URL stream của ESP32-CAM!");
  if (window.location.protocol === "https:" && url.toLowerCase().startsWith("http://")) {
    showPopup("⚠️ Trình duyệt HTTPS chặn luồng camera HTTP LAN — hãy dùng Webcam hoặc mở bản http://127.0.0.1:5500!");
  }
  stopWebcam();
  clearAiOverlayCanvas();
  els.camImg.crossOrigin = "anonymous";
  els.camImg.src = url;
  els.camImg.style.display = "block";
  els.camPlaceholder.style.display = "none";
  activeMediaSource = els.camImg;
});

function stopWebcam() {
  if (els.webcamVideo.srcObject) {
    els.webcamVideo.srcObject.getTracks().forEach((t) => t.stop());
    els.webcamVideo.srcObject = null;
  }
  els.webcamVideo.style.display = "none";
}

document.getElementById("btn-use-webcam").addEventListener("click", async () => {
  if (!requireAdmin("useWebcam")) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    clearAiOverlayCanvas();
    els.camImg.style.display = "none";
    els.webcamVideo.srcObject = stream;
    els.webcamVideo.style.display = "block";
    els.camPlaceholder.style.display = "none";
    activeMediaSource = els.webcamVideo;
  } catch (err) {
    alert("Không mở được Webcam: " + err.message);
  }
});

if (els.btnTriggerLandslide) {
  els.btnTriggerLandslide.addEventListener("click", async () => {
    if (!requireAdmin("triggerLandslide")) return;
    manualLandslideAlert = !manualLandslideAlert;

    if (manualLandslideAlert) {
      els.btnTriggerLandslide.textContent = "✅ TẮT CẢNH BÁO SẠT LỞ";
      els.btnTriggerLandslide.className = "btn-success admin-only";
      showPopup("🚨 CẢNH BÁO SẠT LỞ! Đã kích hoạt trạng thái NGUY HIỂM toàn hệ thống!");
      speakVietnamese(MSG_LANDSLIDE_VOICE, "landslide", true);

      liveState.aiAlert = "DANGER";
      liveState.aiNote = "Cảnh báo sạt lở!";
      liveState.hasAlertAi = true;
      updateDangerCircle(true);
      scheduleTelemetryRender();

      if (db && !demoMode) {
        set(ref(db, "alert"), {
          ai: "DANGER",
          note: "Cảnh báo sạt lở!",
          source: "WEB_LANDSLIDE_SIM",
          ts: Date.now()
        }).catch((err) => console.warn("Push /alert sạt lở lỗi:", err));
        await sendCommand("Z"); // Gửi lệnh 'Z' qua Firebase -> ESP32 -> UART xuống UNO bật còi D4 ngay lập tức
      }
    } else {
      els.btnTriggerLandslide.textContent = "⚠️ KÍCH HOẠT CẢNH BÁO SẠT LỞ";
      els.btnTriggerLandslide.className = "btn-danger admin-only";
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();

      liveState.aiAlert = "NO DANGER";
      liveState.aiNote = "Bình thường";
      scheduleTelemetryRender();

      if (db && !demoMode) {
        set(ref(db, "alert"), {
          ai: "NO DANGER",
          note: "Bình thường",
          source: "WEB_LANDSLIDE_SIM",
          ts: Date.now()
        }).catch((err) => console.warn("Reset /alert sạt lở lỗi:", err));
        await sendCommand("X"); // Gửi lệnh 'X' qua ESP32 -> UART xuống UNO để tắt còi nếu cảm biến tại chỗ an toàn
      }
    }
  });
}

if (els.btnLoadAi) {
  els.btnLoadAi.addEventListener("click", async () => {
    if (!requireAdmin("loadAi") || cocoLoading) return;

    if (cocoRunning) {
      stopCocoAi(true);
      return;
    }

    if (!window.cocoSsd) {
      els.aiOverlay.textContent = "AI: Lỗi chưa tải được thư viện COCO-SSD (kiểm tra mạng)";
      return;
    }

    if (!cocoModel) {
      cocoLoading = true;
      els.btnLoadAi.disabled = true;
      els.btnLoadAi.textContent = "⏳ Đang tải AI Người...";
      if (els.aiModelStatus) els.aiModelStatus.textContent = "Đang tải mô hình COCO-SSD lần đầu...";
      els.aiOverlay.textContent = "AI: Đang tải mô hình nhận diện người...";
      try {
        cocoModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
      } catch (err) {
        console.error("Lỗi tải COCO-SSD:", err);
        els.aiOverlay.textContent = "AI: Lỗi tải mô hình COCO-SSD (kiểm tra Internet)";
        els.btnLoadAi.disabled = false;
        els.btnLoadAi.textContent = "🧠 Bật AI Người (COCO-SSD)";
        cocoLoading = false;
        return;
      }
      cocoLoading = false;
      els.btnLoadAi.disabled = false;
    }

    // Nếu không bật chạy song song thì tự tắt AI Sạt lở để máy mượt hơn
    if (tmRunning && !(els.chkAiParallel && els.chkAiParallel.checked)) {
      stopTmAi(false);
    }

    cocoRunning = true;
    els.btnLoadAi.textContent = "⏹️ Tắt AI Người";
    els.btnLoadAi.className = "btn-danger";
    updateAiModeStatusLabel();
    els.aiOverlay.textContent = activeMediaSource
      ? "AI Người: Đang quét khung hình..."
      : 'AI Người: Đã bật — Hãy bấm "Kết nối CAM" hoặc "Webcam"';

    if (!aiLoopActive) {
      aiLoopActive = true;
      runAiLoop();
    }
  });
}

if (els.btnLoadTmAi) {
  els.btnLoadTmAi.addEventListener("click", async () => {
    if (!requireAdmin("loadTmAi") || tmLoading) return;

    if (tmRunning) {
      stopTmAi(true);
      return;
    }

    let baseUrl = els.tmUrl ? els.tmUrl.value.trim() : "";
    if (!baseUrl) {
      return alert("Vui lòng dán link mô hình từ Google Teachable Machine (https://teachablemachine.withgoogle.com/models/.../)!");
    }
    if (!baseUrl.endsWith("/")) baseUrl += "/";
    if (!window.tmImage) {
      els.aiOverlay.textContent = "AI Sạt lở: Chưa tải được thư viện Teachable Machine";
      return;
    }

    tmLoading = true;
    els.btnLoadTmAi.disabled = true;
    els.btnLoadTmAi.textContent = "⏳ Đang tải AI Sạt lở...";
    if (els.aiModelStatus) els.aiModelStatus.textContent = "Đang tải mô hình Teachable Machine...";
    els.aiOverlay.textContent = "AI Sạt lở: Đang tải mô hình từ Teachable Machine...";

    try {
      tmModel = await window.tmImage.load(baseUrl + "model.json", baseUrl + "metadata.json");
      try { localStorage.setItem("pwa_link_tm_url", baseUrl); } catch (_) {}
    } catch (err) {
      console.error("Lỗi tải Teachable Machine:", err);
      els.aiOverlay.textContent = "AI Sạt lở: Lỗi tải mô hình (kiểm tra link Teachable Machine)";
      if (els.aiModelStatus) els.aiModelStatus.textContent = "Lỗi tải link Teachable Machine — kiểm tra lại URL";
      els.btnLoadTmAi.disabled = false;
      els.btnLoadTmAi.textContent = "🧠 Bật AI Sạt lở";
      tmLoading = false;
      return;
    }

    tmLoading = false;
    els.btnLoadTmAi.disabled = false;

    // Nếu không bật chạy song song thì tự tắt COCO-SSD để nhẹ máy
    if (cocoRunning && !(els.chkAiParallel && els.chkAiParallel.checked)) {
      stopCocoAi(false);
    }

    tmRunning = true;
    els.btnLoadTmAi.textContent = "⏹️ Tắt AI Sạt lở";
    els.btnLoadTmAi.className = "btn-danger";
    updateAiModeStatusLabel();
    els.aiOverlay.textContent = activeMediaSource
      ? "AI Sạt lở: Đang quét khung hình..."
      : 'AI Sạt lở: Đã bật — Hãy bấm "Kết nối CAM" hoặc "Webcam"';

    if (!aiLoopActive) {
      aiLoopActive = true;
      runAiLoop();
    }
  });
}

async function runAiLoop() {
  if (!isAnyAiRunning() || !isCurrentUserAdmin) {
    aiLoopActive = false;
    return;
  }

  if (!activeMediaSource) {
    els.aiOverlay.textContent = 'AI: Đã bật — Hãy bấm "Kết nối CAM" hoặc "Webcam"';
    clearAiOverlayCanvas();
    setTimeout(runAiLoop, 450);
    return;
  }

  let srcW = 0;
  let srcH = 0;
  let ready = false;
  if (activeMediaSource === els.webcamVideo) {
    ready = activeMediaSource.readyState >= 2 && activeMediaSource.videoWidth > 0;
    srcW = activeMediaSource.videoWidth;
    srcH = activeMediaSource.videoHeight;
  } else {
    ready = activeMediaSource.complete && activeMediaSource.naturalWidth > 0;
    srcW = activeMediaSource.naturalWidth;
    srcH = activeMediaSource.naturalHeight;
  }

  if (ready && srcW > 0 && srcH > 0) {
    try {
      if (aiFrameCanvas.width !== srcW) aiFrameCanvas.width = srcW;
      if (aiFrameCanvas.height !== srcH) aiFrameCanvas.height = srcH;
      aiFrameCtx.drawImage(activeMediaSource, 0, 0, srcW, srcH);

      let detectedPersons = [];
      let hazardBox = null;
      const statusParts = [];
      let anyDanger = false;

      // 1. Chế độ 1: COCO-SSD Nhận diện người
      if (cocoRunning && cocoModel) {
        const predictions = await cocoModel.detect(aiFrameCanvas);
        detectedPersons = predictions
          .filter((p) => p.class === "person" && p.score >= PERSON_SCORE_THRESHOLD)
          .sort((a, b) => b.score - a.score);

        if (detectedPersons.length > 0) {
          lastPersonSeenMs = Date.now();
          tmPersonDetected = true;
          anyDanger = true;
          const topPct = Math.round(detectedPersons[0].score * 100);
          statusParts.push(
            detectedPersons.length === 1
              ? `Phát hiện người (${topPct}%)`
              : `Phát hiện ${detectedPersons.length} người (${topPct}%)`
          );
          speakVietnamese(MSG_PERSON_VOICE, "person");

          if (Date.now() - lastCocoPushMs >= 6000) {
            lastCocoPushMs = Date.now();
            cocoAlertWasPushed = true;
            pushFirebaseAiAlert("DANGER", `Phát hiện ${detectedPersons.length} người (${topPct}%)!`, "WEB_COCO_SSD");
          }
        } else {
          if (Date.now() - lastPersonSeenMs > 3000) {
            tmPersonDetected = false;
            if (cocoAlertWasPushed) {
              cocoAlertWasPushed = false;
              if (!tmHazardDetected) pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_COCO_SSD");
            }
          }
          statusParts.push("Không có người");
        }
      }

      // 2. Chế độ 2: Teachable Machine Nhận diện sạt lở / ngập nước (an_toan, sat_lo, ngap_nuoc)
      if (tmRunning && tmModel) {
        const tmPreds = await tmModel.predict(aiFrameCanvas);
        tmPreds.sort((a, b) => b.probability - a.probability);
        const top = tmPreds[0];
        const topPct = Math.round((top?.probability || 0) * 100);
        const topType = classifyTmLabel(top?.className);

        if ((topType === "sat_lo" || topType === "ngap_nuoc") && top.probability > TM_HAZARD_THRESHOLD) {
          lastHazardSeenMs = Date.now();
          tmHazardDetected = true;
          anyDanger = true;
          const viTag = topType === "sat_lo" ? `⚠️ SẠT LỞ ${topPct}%` : `⚠️ NGẬP NƯỚC ${topPct}%`;
          const viTypeText = topType === "sat_lo" ? "sạt lở" : "ngập nước";

          hazardBox = { label: viTag };
          statusParts.push(viTag);
          updateDangerCircle(true);
          speakVietnamese(topType === "sat_lo" ? MSG_LANDSLIDE_VOICE : MSG_FLOOD_VOICE, "landslide");

          if (Date.now() - lastTmPushMs >= 6000) {
            lastTmPushMs = Date.now();
            tmHazardAlertPushed = true;
            pushFirebaseAiAlert("DANGER", `AI Camera phát hiện sạt lở/ngập (${viTypeText} ${topPct}%)`, "WEB_TM_AI");
            sendCommand("Z"); // Bật còi Buzzer D4 trên UNO qua ESP32-S3
          }
        } else {
          if (Date.now() - lastHazardSeenMs > 3000) {
            tmHazardDetected = false;
            if (tmHazardAlertPushed) {
              tmHazardAlertPushed = false;
              if (!tmPersonDetected && !manualLandslideAlert) {
                pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_TM_AI");
                sendCommand("X"); // Tắt còi từ xa khi đã an toàn trở lại
              }
            }
          }
          statusParts.push(`Môi trường: An toàn (${topPct}%)`);
        }
      }

      // Vẽ khung hình & nhãn tổng hợp lên Canvas + Badge
      drawAiDetections(detectedPersons, hazardBox, srcW, srcH);
      els.aiOverlay.textContent = statusParts.join(" | ");
      els.aiOverlay.style.borderColor = anyDanger ? "#ef4444" : "#22c55e";

      if (els.personAlertBadge) {
        if (hazardBox) {
          els.personAlertBadge.textContent = `🚨 ${hazardBox.label}`;
          els.personAlertBadge.style.display = "inline-block";
        } else if (detectedPersons.length > 0) {
          const pPct = Math.round(detectedPersons[0].score * 100);
          els.personAlertBadge.textContent = detectedPersons.length === 1
            ? `🚨 Phát hiện người (${pPct}%)!`
            : `🚨 Phát hiện ${detectedPersons.length} người (${pPct}%)!`;
          els.personAlertBadge.style.display = "inline-block";
        } else if (!tmPersonDetected && !tmHazardDetected) {
          els.personAlertBadge.style.display = "none";
        }
      }
    } catch (e) {
      clearAiOverlayCanvas();
      if (/tainted|cross-origin|CORS/i.test(e.message || "")) {
        els.aiOverlay.textContent = "AI: Lỗi CORS luồng CAM — hãy nạp lại ESP32-CAM bản mới";
      }
      console.warn("AI predict skip:", e.message);
    }
  }

  setTimeout(runAiLoop, 380);
}

// Khởi chạy ứng dụng
initFirebase();