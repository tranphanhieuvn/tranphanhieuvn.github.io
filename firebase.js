/*
 * =========================================================================
 * ROBOT PWA-LINK — Logic Web PWA (Firebase RTDB + Điều khiển + AI + CSV)
 * Hướng dẫn: Điền cấu hình Firebase Project của bạn vào firebaseConfig bên dưới.
 * =========================================================================
 */

let ref, onValue, set, push, remove, get, update, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut;
let firebaseOnline = false;
let readDenied = false;
const telemetryStops = [];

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

/*
 * GỢI Ý FIREBASE REALTIME DATABASE RULES CHUẨN PHÂN QUYỀN (Khách / Cư dân / Admin):
 * - Khách (chưa đăng nhập) đọc được: /sensors, /alert, /robot_data, /esp_status, /esp_cam
 *   và gửi được vào: /sos_alerts
 * - Cư dân đã đăng nhập (auth != null) đọc/ghi hồ sơ của chính mình tại /users/$uid
 *   và ghi lịch sử đăng ký/đăng nhập vào /auth_logs
 * - Admin (auth.token.email == 'admin@pwalink.com') toàn quyền /robot_control, /alert, /esp_cam,
 *   đọc/xóa /sos_alerts, /users và /auth_logs.
 *
 * Mẫu Rules (Firebase Console -> Realtime Database -> Rules):
 * {
 *   "rules": {
 *     "sensors":       { ".read": true,  ".write": false },
 *     "robot_data":    { ".read": true,  ".write": false },
 *     "esp_status":    { ".read": true,  ".write": false },
 *     "esp_cam":       { ".read": true,  ".write": true }, // ESP32-CAM đẩy frame Cloud HTTPS & URL trạm lên /esp_cam
 *     "alert":         { ".read": true,  ".write": "auth != null && auth.token.email == 'admin@pwalink.com'" },
 *     "robot_control": { ".read": true,  ".write": "auth != null && auth.token.email == 'admin@pwalink.com'" },
 *     "sos_alerts":    { ".read": "auth != null && auth.token.email == 'admin@pwalink.com'", ".write": true },
 *     "users": {
 *       ".read": "auth != null && auth.token.email == 'admin@pwalink.com'",
 *       "$uid": {
 *         ".read": "auth != null && (auth.uid == $uid || auth.token.email == 'admin@pwalink.com')",
 *         ".write": "auth != null && (auth.uid == $uid || auth.token.email == 'admin@pwalink.com')"
 *       }
 *     },
 *     "auth_logs": {
 *       ".read": "auth != null && auth.token.email == 'admin@pwalink.com'",
 *       ".write": "auth != null"
 *     },
 *     "app_config": {
 *       ".read": true,
 *       ".write": "auth != null && auth.token.email == 'admin@pwalink.com'"
 *     }
 *   }
 * }
 */

const ADMIN_EMAILS = ["admin@pwalink.com"];
// Tọa độ thực tế khu vực Trường THPT Quảng Uyên & Thị trấn Quảng Uyên, huyện Quảng Hòa, Cao Bằng
const STATION_COORDS = [22.6896, 106.4444];
const FALLBACK_USER_COORDS = [22.6915, 106.4442];
const MAX_SAFE_EVAC_KM = 5;
const SAFE_POINTS = [
  {
    id: "thpt_quang_uyen",
    name: "Trường THPT Quảng Uyên",
    icon: "🏫",
    coords: [22.6904, 106.4454],
    note: "Khu vực Trường THPT Quảng Uyên, Quảng Hòa, Cao Bằng"
  },
  {
    id: "trung_tam_quang_uyen",
    name: "Trung tâm Thị trấn Quảng Uyên (UBND)",
    icon: "🏛️",
    coords: [22.6948, 106.4431],
    note: "Khu vực hành chính cao ráo trung tâm Quảng Uyên"
  },
  {
    id: "bv_quang_hoa",
    name: "Bệnh viện Đa khoa huyện Quảng Hòa",
    icon: "🏥",
    coords: [22.6869, 106.4455],
    note: "Phố Hòa Nam, Quảng Uyên — Hỗ trợ y tế khẩn cấp"
  }
];
const ESP_OFFLINE_TIMEOUT_MS = 15000;
const ALERT_TTL_MS = 90000;
const GUEST_NO_CAM_MSG = "Chưa có luồng camera HTTPS từ trạm. Vui lòng xem khi mở bản nội bộ hoặc chờ quản trị viên cấu hình.";

const soilSampleBuf = [];
const accelSampleBuf = [];
function pushMedian3(buf, val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  buf.push(n);
  if (buf.length > 3) buf.shift();
  if (buf.length < 3) return n;
  const sorted = [...buf].sort((a, b) => a - b);
  return sorted[1];
}

function normalizeSoilPercent(rawVal) {
  const n = Number(rawVal);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n <= 100) return Math.round(n);
  if (n <= 1023) return Math.round(Math.min(100, (n / 1023) * 100));
  return Math.round(Math.min(100, (n / 4095) * 100));
}

let db = null;
let auth = null;
let currentUser = null;
let currentUserProfile = null;
let isCurrentUserAdmin = false;
let authModalMode = "login";
let skipNextLoginLog = false;
let usersUnsubscribe = null;
let authLogsUnsubscribe = null;
let userProfileUnsubscribe = null;
let adminUsersCache = [];
let adminAuthLogsCache = [];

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
const emptyState = { ...liveState };
const readings = new Set();
const els = {
  overview: document.getElementById("overview"),
  overviewTitle: document.getElementById("overview-title"),
  overviewDetail: document.getElementById("overview-detail"),
  netOfflineBanner: document.getElementById("net-offline-banner"),
  fusionScoreBadge: document.getElementById("fusion-score-badge"),
  fusionBarFill: document.getElementById("fusion-bar-fill"),
  fusionFormulaNote: document.getElementById("fusion-formula-note"),
  fchipWater: document.getElementById("fchip-water"),
  fchipSoil: document.getElementById("fchip-soil"),
  fchipVib: document.getElementById("fchip-vib"),
  fchipCam: document.getElementById("fchip-cam"),
  fchipRain: document.getElementById("fchip-rain"),
  chartWait: document.getElementById("chart-wait"),
  sosState: document.getElementById("sos-state"),
  btnAdminLogin: document.getElementById("btn-admin-login"),
  userProfilePill: document.getElementById("user-profile-pill"),
  btnEditProfile: document.getElementById("btn-edit-profile"),
  btnViewUsers: document.getElementById("btn-view-users"),
  usersCountBadge: document.getElementById("users-count-badge"),
  stationUserLabel: document.getElementById("station-user-label"),
  btnCloseAuth: document.getElementById("btn-close-auth"),
  usersModal: document.getElementById("users-modal"),
  btnCloseUsers: document.getElementById("btn-close-users"),
  usersAdminNotice: document.getElementById("users-admin-notice"),
  statTotalUsers: document.getElementById("stat-total-users"),
  statCitizenUsers: document.getElementById("stat-citizen-users"),
  statTotalAuthLogs: document.getElementById("stat-total-auth-logs"),
  tabAdminUsers: document.getElementById("tab-admin-users"),
  tabAdminAuthlogs: document.getElementById("tab-admin-authlogs"),
  inputSearchUsers: document.getElementById("input-search-users"),
  btnExportUsersCsv: document.getElementById("btn-export-users-csv"),
  panelAdminUsers: document.getElementById("panel-admin-users"),
  usersListTbody: document.getElementById("users-list-tbody"),
  panelAdminAuthlogs: document.getElementById("panel-admin-authlogs"),
  authLogsTbody: document.getElementById("auth-logs-tbody"),
  profileModal: document.getElementById("profile-modal"),
  btnCloseProfile: document.getElementById("btn-close-profile"),
  profileEmailDisplay: document.getElementById("profile-email-display"),
  profileForm: document.getElementById("profile-form"),
  profileFullname: document.getElementById("profile-fullname"),
  profilePhone: document.getElementById("profile-phone"),
  profileHousehold: document.getElementById("profile-household"),
  profileAddress: document.getElementById("profile-address"),
  btnSaveProfile: document.getElementById("btn-save-profile"),
  profileStatus: document.getElementById("profile-status"),
  apkHeaderWrap: document.getElementById("apk-header-wrap"),
  btnDownloadApk: document.getElementById("btn-download-apk"),
  btnDownloadApkCard: document.getElementById("btn-download-apk-card"),
  installAppSection: document.getElementById("install-app-section"),
  apkPlatformHint: document.getElementById("apk-platform-hint"),
  camOn: document.getElementById("btn-camera-on"),
  camOff: document.getElementById("btn-camera-off"),
  btnCamFullscreen: document.getElementById("btn-cam-fullscreen"),
  camStageWrap: document.getElementById("cam-stage-wrap"),
  camFsOverviewPill: document.getElementById("cam-fs-overview-pill"),
  btnCamFsClose: document.getElementById("btn-cam-fs-close"),
  btnFsToggleCoco: document.getElementById("btn-fs-toggle-coco"),
  btnFsToggleTm: document.getElementById("btn-fs-toggle-tm"),
  btnFsCamOff: document.getElementById("btn-fs-cam-off"),
  cameraStatus: document.getElementById("camera-status"),
  clock: document.getElementById("live-clock"),
  connBadge: document.getElementById("conn-badge"),
  espStatusBadge: document.getElementById("esp-status-badge"),
  userEmailBadge: document.getElementById("user-email-badge"),
  roleBanner: document.getElementById("role-banner"),
  btnViewSos: document.getElementById("btn-view-sos"),
  btnTriggerLandslide: document.getElementById("btn-trigger-landslide"),
  btnToggleVoice: document.getElementById("btn-toggle-voice"),
  btnToggleNotify: document.getElementById("btn-toggle-notify"),
  btnTestVoice: document.getElementById("btn-test-voice"),
  voiceWarningNotice: document.getElementById("voice-warning-notice"),
  notifyStatusNotice: document.getElementById("notify-status-notice"),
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
  lastCmdSeq: document.getElementById("last-cmd-seq"),
  lastCmdTime: document.getElementById("last-cmd-time"),
  ctrlUartStatus: document.getElementById("ctrl-uart-status"),
  ctrlModeBadge: document.getElementById("ctrl-mode-badge"),
  cmdFeedbackStatus: document.getElementById("cmd-feedback-status"),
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
  chkAiPersonBuzzer: document.getElementById("chk-ai-person-buzzer"),
  tmUrl: document.getElementById("input-tm-url"),
  btnLoadTmAi: document.getElementById("btn-load-tm-ai"),
  tmModelStateBadge: document.getElementById("tm-model-state-badge"),
  tmClassProbs: document.getElementById("tm-class-probs"),
  inputTmThreshold: document.getElementById("input-tm-threshold"),
  tmThresholdValue: document.getElementById("tm-threshold-value"),
  chkAiSensorFusion: document.getElementById("chk-ai-sensor-fusion"),
  aiModelStatus: document.getElementById("ai-model-status"),
  aiBboxCanvas: document.getElementById("ai-bbox-canvas"),
  aiOverlay: document.getElementById("ai-overlay"),
  personAlertBadge: document.getElementById("person-alert-badge"),
  selectSafePoint: document.getElementById("select-safe-point"),
  btnLocateMe: document.getElementById("btn-locate-me"),
  mapGpsStatus: document.getElementById("map-gps-status"),
  mapRouteInfo: document.getElementById("map-route-info"),
  btnSos: document.getElementById("btn-sos"),
  sosModal: document.getElementById("sos-modal"),
  btnCloseSos: document.getElementById("btn-close-sos"),
  sosCoords: document.getElementById("sos-coords"),
  sosRouteSummary: document.getElementById("sos-route-summary"),
  sosNearbyList: document.getElementById("sos-nearby-list"),
  btnGmapsNearby: document.getElementById("btn-gmaps-nearby"),
  btnFocusRoute: document.getElementById("btn-focus-route"),
  sosListModal: document.getElementById("sos-list-modal"),
  btnCloseSosList: document.getElementById("btn-close-sos-list"),
  sosListTbody: document.getElementById("sos-list-tbody"),
  authOverlay: document.getElementById("auth-overlay"),
  authModalTitle: document.getElementById("auth-modal-title"),
  authModalSubtitle: document.getElementById("auth-modal-subtitle"),
  tabAuthLogin: document.getElementById("tab-auth-login"),
  tabAuthRegister: document.getElementById("tab-auth-register"),
  authRegisterFields: document.getElementById("auth-register-fields"),
  authFullname: document.getElementById("auth-fullname"),
  authPhone: document.getElementById("auth-phone"),
  authHousehold: document.getElementById("auth-household"),
  authAddress: document.getElementById("auth-address"),
  authForm: document.getElementById("auth-form"),
  authEmail: document.getElementById("auth-email"),
  authPassword: document.getElementById("auth-password"),
  authConfirmWrap: document.getElementById("auth-confirm-wrap"),
  authPasswordConfirm: document.getElementById("auth-password-confirm"),
  authModeHint: document.getElementById("auth-mode-hint"),
  btnLogin: document.getElementById("btn-login"),
  authError: document.getElementById("auth-error"),
  selectWeatherLoc: document.getElementById("select-weather-loc"),
  btnRefreshWeather: document.getElementById("btn-refresh-weather"),
  weatherAlertBanner: document.getElementById("weather-alert-banner"),
  weatherAlertTitle: document.getElementById("weather-alert-title"),
  weatherAlertDesc: document.getElementById("weather-alert-desc"),
  weatherUpdated: document.getElementById("weather-updated"),
  weatherIcon: document.getElementById("weather-icon"),
  weatherTemp: document.getElementById("weather-temp"),
  weatherDesc: document.getElementById("weather-desc"),
  weatherFeels: document.getElementById("weather-feels"),
  weatherHumidity: document.getElementById("weather-humidity"),
  weatherWind: document.getElementById("weather-wind"),
  weatherRainNow: document.getElementById("weather-rain-now"),
  weatherRain24h: document.getElementById("weather-rain-24h"),
  weatherHourly: document.getElementById("weather-hourly"),
  weatherDaily: document.getElementById("weather-daily"),
  btnOpenChat: document.getElementById("btn-open-chat"),
  aiChatPanel: document.getElementById("ai-chat-panel"),
  geminiStatusBadge: document.getElementById("gemini-status-badge"),
  btnGeminiSettings: document.getElementById("btn-gemini-settings"),
  btnCloseChat: document.getElementById("btn-close-chat"),
  geminiKeyPanel: document.getElementById("gemini-key-panel"),
  inputGeminiKey: document.getElementById("input-gemini-key"),
  chkSyncGeminiFb: document.getElementById("chk-sync-gemini-fb"),
  btnSaveGeminiKey: document.getElementById("btn-save-gemini-key"),
  btnClearGeminiKey: document.getElementById("btn-clear-gemini-key"),
  geminiKeyStatus: document.getElementById("gemini-key-status"),
  aiChatChips: document.getElementById("ai-chat-chips"),
  aiChatMessages: document.getElementById("ai-chat-messages"),
  aiChatForm: document.getElementById("ai-chat-form"),
  inputAiChat: document.getElementById("input-ai-chat"),
  btnSendAiChat: document.getElementById("btn-send-ai-chat")
};

// Đồng hồ thời gian thực
function tickClock() {
  els.clock.textContent = new Date().toLocaleTimeString("vi-VN");
}
tickClock();
setInterval(tickClock, 1000);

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
        tension: 0.3, pointRadius: 2, borderWidth: 2.5,
        yAxisID: "y"
      },
      {
        label: "Rung chấn (m/s²)",
        data: [],
        borderColor: "#f59e0b",
        backgroundColor: "rgba(245,158,11,0.12)",
        tension: 0.3, pointRadius: 2, borderWidth: 2.5,
        yAxisID: "y1"
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    scales: {
      x: { ticks: { color: "#a5bbcc", maxTicksLimit: 5, maxRotation: 0 }, grid: { color: "#1e293b" } },
      y: {
        type: "linear", position: "left", min: 0, max: 100,
        ticks: { color: "#38bdf8" }, grid: { color: "#1e293b" }
      },
      y1: {
        type: "linear", position: "right", min: 0, max: 8,
        ticks: { color: "#f59e0b" }, grid: { drawOnChartArea: false }
      }
    },
    plugins: { legend: { labels: { color: "#d2dfed", usePointStyle: true, boxWidth: 7, boxHeight: 7, padding: 16 } } }
  }
});

function pushChartPoint(timeStr, soil, accel) {
  if (!sensorChart) return; // Không có Chart.js thì bỏ qua
  els.chartWait.hidden = true;
  const MAX_POINTS = 20;
  sensorChart.data.labels.push(timeStr);
  sensorChart.data.datasets[0].data.push(soil);
  sensorChart.data.datasets[1].data.push(accel);
  if (sensorChart.data.labels.length > MAX_POINTS) {
    sensorChart.data.labels.shift();
    sensorChart.data.datasets[0].data.shift();
    sensorChart.data.datasets[1].data.shift();
  }
  sensorChart.update("none");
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
const PERSON_VOICE_REMIND_MS = 30000;
const SENSOR_VOICE_REMIND_MS = 45000;
const POPUP_DANGER_REMIND_MS = 30000;
const LOG_SAME_STATE_INTERVAL_MS = 12000;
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
let lastFusionResult = null;
const voiceLastSpoken = { danger: 0, water: 0, landslide: 0, person: 0, test: 0 };
const alertSpamState = {
  prevWaterDanger: false,
  prevSoilDanger: false,
  prevVibDanger: false,
  prevAiDanger: false,
  prevStatus: "",
  vibHighStreak: 0,
  lastDangerKey: "",
  lastDangerPopupMs: 0,
  lastLogMs: 0,
  lastLogSignature: ""
};

function resetAlertSpamState() {
  alertSpamState.prevWaterDanger = false;
  alertSpamState.prevSoilDanger = false;
  alertSpamState.prevVibDanger = false;
  alertSpamState.prevAiDanger = false;
  alertSpamState.prevStatus = "";
  alertSpamState.vibHighStreak = 0;
  alertSpamState.lastDangerKey = "";
  alertSpamState.lastDangerPopupMs = 0;
  alertSpamState.lastLogMs = 0;
  alertSpamState.lastLogSignature = "";
}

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

function speakVietnamese(text, key = "danger", force = false, cooldownMs = VOICE_COOLDOWN_MS) {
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
  if (!force && cooldownMs > 0 && now - (voiceLastSpoken[key] || 0) < cooldownMs) return;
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
    els.btnToggleVoice.textContent = voiceEnabled ? "🔊 Giọng nói bật" : "🔇 Giọng nói tắt";
    els.btnToggleVoice.setAttribute("aria-pressed", String(voiceEnabled));
    els.btnToggleVoice.className = voiceEnabled ? "btn-success" : "";
    if (!voiceEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  });
}

// ===================== 4c. THÔNG BÁO ĐẨY CỤC BỘ (WEB NOTIFICATION API + SERVICE WORKER) =====================
const NOTIFY_STORAGE_KEY = "pwa_link_notify_enabled";
const NOTIFY_COOLDOWN_MS = 25000; // Chống spam 25 giây cho cùng loại cảnh báo
const notifyState = {
  enabled: false,
  lastLevel: "",
  lastReasonKey: "",
  lastSentByTag: {}
};

function isLocalNotifySupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

function readNotifyPref() {
  try {
    return localStorage.getItem(NOTIFY_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function saveNotifyPref(on) {
  try {
    localStorage.setItem(NOTIFY_STORAGE_KEY, on ? "1" : "0");
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}

function showNotifyNotice(msg, show = true) {
  if (!els.notifyStatusNotice) return;
  els.notifyStatusNotice.textContent = msg || "";
  els.notifyStatusNotice.style.display = (show && msg) ? "block" : "none";
}

function updateNotifyButtonUI() {
  if (!els.btnToggleNotify) return;
  const supported = isLocalNotifySupported();
  const granted = supported && Notification.permission === "granted";
  const active = Boolean(notifyState.enabled && granted);
  els.btnToggleNotify.textContent = active ? "🔔 Thông báo: BẬT" : "🔔 Thông báo: TẮT";
  els.btnToggleNotify.setAttribute("aria-pressed", String(active));
  els.btnToggleNotify.classList.toggle("is-on", active);
}

async function ensureSwRegistrationForNotify() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      reg = await navigator.serviceWorker.register("sw.js?v=32");
    }
    return reg || (await navigator.serviceWorker.ready.catch(() => null));
  } catch {
    return null;
  }
}

async function dispatchLocalNotification(title, body, opts = {}) {
  if (!isLocalNotifySupported() || Notification.permission !== "granted") return false;
  const payload = {
    body: String(body || ""),
    icon: "./icon-192.png",
    badge: "./icon-192.png",
    tag: String(opts.tag || "pwa-link-alert"),
    renotify: Boolean(opts.renotify),
    requireInteraction: Boolean(opts.requireInteraction),
    data: { url: "./index.html" }
  };

  const tabHiddenOrUnfocused = (typeof document !== "undefined")
    && (Boolean(document.hidden) || (typeof document.hasFocus === "function" && !document.hasFocus()));

  try {
    const reg = await ensureSwRegistrationForNotify();
    if (reg && typeof reg.showNotification === "function" && (tabHiddenOrUnfocused || opts.preferSw !== false)) {
      await reg.showNotification(title, payload);
      return true;
    }
  } catch {
    // Rơi về new Notification nếu SW chưa sẵn sàng
  }

  try {
    const n = new Notification(title, payload);
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // Bỏ qua nếu trình duyệt chặn focus
      }
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

function buildNotifySummary(fusion, params) {
  const parts = [];
  if (params && params.isWaterDanger) parts.push("Ngập nước");
  if (params && params.isSoilDanger) parts.push(`Đất bão hòa (${params.soil}%)`);
  else if (params && params.isSoilWarn) parts.push(`Đất ẩm cao (${params.soil}%)`);
  if (params && params.isCollapseConfirmed) parts.push("Xác nhận sập gầm");
  else if (params && params.isVibDanger) parts.push(`Rung mạnh (${Number(params.accel || 0).toFixed(2)} m/s²)`);
  if (params && params.isAiDanger) parts.push(params.aiNote ? `AI: ${params.aiNote}` : "AI xác nhận nguy hiểm");
  if (fusion && fusion.pendingCam && !parts.length) parts.push("Camera AI nghi ngờ (chờ cảm biến)");
  if (!parts.length && fusion && fusion.detail) return fusion.detail;
  const scoreTxt = fusion && Number.isFinite(fusion.score) ? ` (${fusion.score}/100)` : "";
  return `${parts.join(" + ")}${scoreTxt}`;
}

function evaluateLocalPushNotification(level, reasonKey, summaryText, nowMs = Date.now(), isRecoveryAllowed = true) {
  const normLevel = level === "danger" ? "danger" : (level === "warn" ? "warn" : "safe");
  const prevLevel = notifyState.lastLevel;
  const prevReason = notifyState.lastReasonKey;

  if (!notifyState.enabled || !isLocalNotifySupported() || Notification.permission !== "granted") {
    notifyState.lastLevel = normLevel;
    notifyState.lastReasonKey = reasonKey;
    return false;
  }

  if (normLevel === "danger" || normLevel === "warn") {
    const tag = `pwa-link-${normLevel}-${reasonKey || "general"}`;
    const stateChanged = normLevel !== prevLevel;
    const reasonChanged = reasonKey !== prevReason;
    const lastSent = notifyState.lastSentByTag[tag] || 0;
    const cooldownPassed = (nowMs - lastSent) >= NOTIFY_COOLDOWN_MS;

    if (stateChanged || reasonChanged || cooldownPassed) {
      const title = normLevel === "danger"
        ? "CẢNH BÁO PWA-LINK: NGUY HIỂM"
        : "CẢNH BÁO PWA-LINK: CHÚ Ý";
      dispatchLocalNotification(title, summaryText, {
        tag,
        renotify: stateChanged || reasonChanged,
        requireInteraction: normLevel === "danger",
        preferSw: true
      });
      notifyState.lastSentByTag[tag] = nowMs;
      notifyState.lastLevel = normLevel;
      notifyState.lastReasonKey = reasonKey;
      return true;
    }
    notifyState.lastLevel = normLevel;
    notifyState.lastReasonKey = reasonKey;
    return false;
  }

  // Khi quay về AN TOÀN từ NGUY HIỂM: gửi tối đa 1 thông báo hồi phục (chống spam 25s)
  if (isRecoveryAllowed && normLevel === "safe" && prevLevel === "danger") {
    const tag = "pwa-link-safe-recovery";
    const lastSent = notifyState.lastSentByTag[tag] || 0;
    if ((nowMs - lastSent) >= NOTIFY_COOLDOWN_MS) {
      dispatchLocalNotification("PWA-LINK: Đã trở lại AN TOÀN", "Các thông số cảm biến đã về ngưỡng bình thường.", {
        tag,
        requireInteraction: false,
        preferSw: true
      });
      notifyState.lastSentByTag[tag] = nowMs;
    }
  }
  notifyState.lastLevel = normLevel;
  notifyState.lastReasonKey = "";
  return false;
}

// Khởi tạo trạng thái ban đầu từ localStorage + quyền Notification hiện tại
if (isLocalNotifySupported()) {
  if (Notification.permission === "granted" && readNotifyPref()) {
    notifyState.enabled = true;
  } else if (Notification.permission === "denied") {
    notifyState.enabled = false;
    saveNotifyPref(false);
    showNotifyNotice("Quyền thông báo đang bị chặn. Vào Cài đặt trình duyệt/ứng dụng → Quyền thông báo → Cho phép để nhận cảnh báo.");
  }
}
updateNotifyButtonUI();

if (els.btnToggleNotify) {
  els.btnToggleNotify.addEventListener("click", async () => {
    if (!isLocalNotifySupported()) {
      showNotifyNotice("Trình duyệt không hỗ trợ thông báo cục bộ.");
      showPopup("Trình duyệt không hỗ trợ thông báo cục bộ.");
      updateNotifyButtonUI();
      return;
    }

    if (notifyState.enabled && Notification.permission === "granted") {
      notifyState.enabled = false;
      saveNotifyPref(false);
      updateNotifyButtonUI();
      showNotifyNotice("Đã tắt thông báo cảnh báo cục bộ.");
      showPopup("🔕 Đã tắt thông báo cảnh báo.");
      return;
    }

    if (Notification.permission === "denied") {
      notifyState.enabled = false;
      saveNotifyPref(false);
      updateNotifyButtonUI();
      const helpMsg = "Thông báo đang bị từ chối. Hãy mở Cài đặt trình duyệt/Android → Thông báo → Cho phép cho robotpwalink.online.";
      showNotifyNotice(helpMsg);
      showPopup(helpMsg);
      return;
    }

    let permission = Notification.permission;
    if (permission === "default") {
      try {
        permission = await Notification.requestPermission();
      } catch {
        permission = "denied";
      }
    }

    if (permission === "granted") {
      notifyState.enabled = true;
      saveNotifyPref(true);
      await ensureSwRegistrationForNotify();
      updateNotifyButtonUI();
      showNotifyNotice("Đã bật thông báo cảnh báo cục bộ trên thiết bị này.", true);
      showPopup("🔔 Đã bật thông báo cảnh báo");
      dispatchLocalNotification("PWA-LINK: Thông báo đã sẵn sàng", "Đã bật thông báo cảnh báo cục bộ trên thiết bị.", {
        tag: "pwa-link-enabled",
        requireInteraction: false
      });
    } else if (permission === "denied") {
      notifyState.enabled = false;
      saveNotifyPref(false);
      updateNotifyButtonUI();
      showNotifyNotice("Bạn đã chặn thông báo. Vào Cài đặt trình duyệt/ứng dụng → Quyền thông báo để bật lại.");
    } else {
      notifyState.enabled = false;
      saveNotifyPref(false);
      updateNotifyButtonUI();
      showNotifyNotice("Chưa cấp quyền thông báo. Bấm lại nút 'Bật thông báo' khi sẵn sàng.");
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

function setOverview(level, detail) {
  const uartMissing = typeof lastUartOk !== "undefined" && lastUartOk === false;
  if (!demoMode && level === "safe" && (uartMissing || !["water", "soil", "accel"].every((key) => readings.has(key)))) {
    level = "wait";
    detail = uartMissing
      ? "ESP32 chưa nhận dữ liệu từ Arduino UNO (uart_ok=false)."
      : "Chưa đủ số đo nước, độ ẩm đất và rung chấn.";
  }
  const titles = { safe: "AN TOÀN", warn: "CHÚ Ý", danger: "NGUY HIỂM", wait: "CHỜ DỮ LIỆU" };
  els.overview.dataset.level = level;
  if (els.overviewTitle.textContent !== titles[level]) els.overviewTitle.textContent = titles[level];
  els.overviewDetail.textContent = (demoMode ? "Mô phỏng · " : "") + detail;
  if (els.camFsOverviewPill) {
    const toneClass = level === "danger" ? "pill-offline" : (level === "warn" ? "pill-demo" : (level === "safe" ? "pill-online" : ""));
    els.camFsOverviewPill.className = toneClass ? `pill ${toneClass}` : "pill";
    els.camFsOverviewPill.textContent = titles[level];
  }
}

function setFusionChip(chipEl, state, label) {
  if (!chipEl) return;
  chipEl.dataset.state = state;
  chipEl.textContent = label;
}

function evaluateMultiSensorFusion(params) {
  const {
    isWaterDanger,
    soil,
    isSoilDanger,
    isSoilWarn,
    accel,
    vibOk,
    hasRobotAccel,
    isVibDanger,
    vibHighStreak = 0,
    isCollapseConfirmed = false,
    isAiDanger,
    aiNote,
    dist,
    measuredWater,
    measuredSoil,
    measuredAccel
  } = params;

  const pendingCam = typeof tmFusionPending !== "undefined" && Boolean(tmFusionPending);
  const pendingNote = typeof tmFusionSuspectNote !== "undefined" ? String(tmFusionSuspectNote || "") : "";
  const wState = typeof latestWeatherState !== "undefined" ? latestWeatherState : null;
  const rain24h = wState ? Number(wState.rain24h || 0) : 0;
  const rainNow = wState ? Number(wState.rainNow || 0) : 0;
  const hasWeather = Boolean(wState);

  // 1. Trọng số chuẩn hóa từng kênh (0 - 100) — khớp chặt quy tắc kết luận KHKT
  const wPts = isWaterDanger ? 75 : 0;
  let sPts = 0;
  if (soil >= 80 || isSoilDanger) sPts = 72;
  else if (soil >= 60 || isSoilWarn) sPts = 36;
  else if (soil >= 45) sPts = 12;

  let vPts = 0;
  if (vibOk) {
    if (isCollapseConfirmed || (!hasRobotAccel && isVibDanger)) vPts = 75;
    else if (accel > 2.5) vPts = 48; // Đợi đủ 3 mẫu liên tiếp mới xác nhận sập gầm
    else if (accel >= 1.2 || isVibDanger) vPts = 32;
    else if (accel >= 0.7) vPts = 10;
  }

  let rPts = 0;
  if (rain24h >= 100 || rainNow >= 25) rPts = 24;
  else if (rain24h >= 50 || rainNow >= 10) rPts = 18;
  else if (rain24h >= 25 || rainNow >= 3) rPts = 10;

  const aPts = isAiDanger ? 75 : (pendingCam ? 38 : 0);

  // 2. Cộng hưởng đa kênh (Multi-Sensor Synergy): >= 2 kênh bất thường cùng lúc tăng độ tin cậy cảnh báo sớm
  const activeSignals = [
    isWaterDanger,
    soil >= 55 || isSoilWarn || isSoilDanger,
    (vibOk && accel >= 1.0) || isVibDanger || isCollapseConfirmed,
    isAiDanger || pendingCam,
    rain24h >= 40 || rainNow >= 5
  ].filter(Boolean).length;
  const synergyPts = activeSignals >= 3 ? 20 : (activeSignals === 2 ? 12 : 0);

  const score = Math.min(100, wPts + sPts + vPts + rPts + aPts + synergyPts);

  const dangerReasons = [];
  if (isWaterDanger) dangerReasons.push("Ngập nước");
  if (soil >= 80 || isSoilDanger) dangerReasons.push(`Đất bão hòa (${soil}%)`);
  else if (soil >= 60 && score >= 70) dangerReasons.push(`Đất ẩm cao (${soil}%)`);
  if (isCollapseConfirmed || (!hasRobotAccel && isVibDanger)) {
    dangerReasons.push(hasRobotAccel ? `Sập gầm xác nhận (${accel.toFixed(2)} m/s²)` : "Rung chấn/Sập gầm mạnh");
  } else if (vibOk && accel >= 1.2 && score >= 70) {
    dangerReasons.push(`Rung chấn (${accel.toFixed(2)} m/s²)`);
  }
  if (isAiDanger) dangerReasons.push(aiNote || "AI xác nhận nguy hiểm");
  if ((rain24h >= 50 || rainNow >= 10) && score >= 70) dangerReasons.push(`Mưa lớn (${rain24h.toFixed(0)} mm/24h)`);

  const warnReasons = [];
  if (pendingCam && !isAiDanger) warnReasons.push(`${pendingNote || "Camera AI nghi ngờ"} (chờ cảm biến xác nhận)`);
  if (soil >= 60 && soil < 80) warnReasons.push(`Độ ẩm đất cao (${soil}%)`);
  if (!vibOk) warnReasons.push("Tạm khóa đo rung khi xe chạy");
  else if (accel > 2.5 && !isCollapseConfirmed) warnReasons.push(`Rung mạnh ${accel.toFixed(2)} m/s² (chờ xác nhận ${vibHighStreak}/3)`);
  else if (accel >= 1.2 && score < 70) warnReasons.push(`Rung chấn nhẹ (${accel.toFixed(2)} m/s²)`);
  if (rain24h >= 30 && score < 70) warnReasons.push(`Dự báo mưa ${rain24h.toFixed(0)} mm/24h`);
  if (dist < 25) warnReasons.push(`Vật cản gần (${dist} cm)`);

  let level = "safe";
  let status = "SAFE";
  let detail = `Hợp nhất đa kênh ổn định (Chỉ số rủi ro ${score}/100). Chưa phát hiện dấu hiệu sạt lở hay ngập lụt.`;
  let formulaNote = `Lý do kết luận / Tổ hợp cảnh báo: Đồng thuận An toàn (${score}/100) — Nước, Đất, Rung chấn và Camera AI đều bình thường.`;

  if (score >= 70) {
    level = "danger";
    status = "DANGER";
    const comboText = dangerReasons.join(" + ") || "Xác nhận nguy cơ thiên tai cao.";
    detail = activeSignals >= 2
      ? `Tổ hợp ${activeSignals} kênh (${score}/100): ${comboText}`
      : `Mức khẩn cấp (${score}/100): ${comboText}`;
    formulaNote = `Lý do kết luận / Tổ hợp cảnh báo (${score}/100 ≥ 70): ${comboText}`;
  } else if (score >= 30 || warnReasons.length > 0) {
    level = "warn";
    status = "WARNING";
    detail = `Chỉ số rủi ro ${score}/100 · ` + (warnReasons.join(" · ") || "Cần theo dõi thêm các kênh cảm biến.");
    formulaNote = pendingCam && !isAiDanger
      ? `Lý do kết luận / Tổ hợp cảnh báo (${score}/100 < 70): Đã lọc báo động giả — ${pendingNote || "Camera AI nghi ngờ"} nhưng cảm biến vật lý ổn định → CHÚ Ý.`
      : `Lý do kết luận / Tổ hợp cảnh báo (${score}/100): ${warnReasons.join(" + ")} → CHÚ Ý theo dõi.`;
  }

  return {
    score,
    level,
    status,
    detail,
    formulaNote,
    activeSignals,
    pendingCam,
    hasWeather,
    rain24h,
    rainNow,
    measuredWater,
    measuredSoil,
    measuredAccel
  };
}

function renderFusionMatrixUI(fusion, params) {
  if (!els.fusionScoreBadge) return;
  const tierLabel = fusion.level === "danger" ? "Khẩn cấp" : (fusion.level === "warn" ? "Theo dõi" : "An toàn");
  els.fusionScoreBadge.textContent = `${fusion.score}/100 · ${tierLabel}`;
  if (els.fusionBarFill) {
    els.fusionBarFill.style.width = `${fusion.score}%`;
  }
  if (els.fusionFormulaNote) {
    els.fusionFormulaNote.textContent = fusion.formulaNote;
  }

  if (fusion.measuredWater) {
    setFusionChip(els.fchipWater, params.isWaterDanger ? "danger" : "safe", params.isWaterDanger ? "💧 Nước: NGẬP" : "💧 Nước: An toàn");
  } else {
    setFusionChip(els.fchipWater, "wait", "💧 Nước: Chờ đo");
  }

  if (fusion.measuredSoil) {
    const sState = params.soil >= 85 || (params.isSoilDanger && fusion.score >= 70)
      ? "danger"
      : ((params.soil >= 60 || params.isSoilWarn || params.isSoilDanger) ? "warn" : "safe");
    const sText = params.soil >= 80 ? `🌱 Đất: ${params.soil}% (Bão hòa)` : (params.soil >= 60 ? `🌱 Đất: ${params.soil}% (Ẩm cao)` : `🌱 Đất: ${params.soil}% (Ổn định)`);
    setFusionChip(els.fchipSoil, sState, sText);
  } else {
    setFusionChip(els.fchipSoil, "wait", "🌱 Đất: Chờ đo");
  }

  if (fusion.measuredAccel) {
    if (!params.vibOk) {
      setFusionChip(els.fchipVib, "warn", "📳 Rung: Khóa lọc xe chạy");
    } else {
      const vState = (params.accel >= 3.0 || (params.isVibDanger && fusion.score >= 70))
        ? "danger"
        : ((params.accel >= 1.2 || params.isVibDanger) ? "warn" : "safe");
      const vLabel = params.hasRobotAccel ? `${params.accel.toFixed(2)} m/s²` : (params.isVibDanger ? "Mạnh" : "Ổn định");
      setFusionChip(els.fchipVib, vState, `📳 Rung: ${vLabel}`);
    }
  } else {
    setFusionChip(els.fchipVib, "wait", "📳 Rung: Chờ đo");
  }

  const aiRunningNow = isAnyAiRunning();
  if (params.isAiDanger) {
    setFusionChip(els.fchipCam, "danger", "📷 Camera AI: Xác nhận nguy hiểm");
  } else if (fusion.pendingCam) {
    setFusionChip(els.fchipCam, "warn", "📷 Camera AI: Nghi ngờ (Chờ cảm biến)");
  } else if (aiRunningNow) {
    setFusionChip(els.fchipCam, "safe", "📷 Camera AI: An toàn");
  } else {
    setFusionChip(els.fchipCam, "wait", "📷 Camera AI: Đang tắt");
  }

  if (fusion.hasWeather) {
    const rState = (fusion.rain24h >= 50 || fusion.rainNow >= 10)
      ? "danger"
      : ((fusion.rain24h >= 16 || fusion.rainNow >= 2) ? "warn" : "safe");
    setFusionChip(els.fchipRain, rState, `🌧️ Mưa 24h: ${fusion.rain24h.toFixed(0)} mm`);
  } else {
    setFusionChip(els.fchipRain, "wait", "🌧️ Mưa KTTV: Đang tải");
  }
}

function renderTelemetry(data) {
  const nowStr = new Date().toLocaleTimeString("vi-VN");
  const rawWater = Number(data.water ?? 0);
  const hasWaterStatus = Boolean(data.hasWaterStatus || data.waterStatus);
  const waterStatus = String(data.waterStatus || (rawWater === 1 ? "DANGER" : "SAFE")).toUpperCase();

  const rawSoil = Number(data.soil ?? 0);
  const soil = typeof normalizeSoilPercent === "function"
    ? normalizeSoilPercent(rawSoil)
    : (rawSoil > 100 ? Math.round(Math.min(100, Math.max(0, (rawSoil / 4095) * 100))) : Math.round(Math.max(0, rawSoil)));
  const hasSoilStatus = Boolean(data.hasSoilStatus || data.soilStatus);
  const soilStatus = String(data.soilStatus || (soil >= 80 ? "DANGER" : (soil >= 60 ? "WARNING" : "SAFE"))).toUpperCase();

  const aiAlert = String(data.aiAlert || "NO DANGER").toUpperCase();
  const aiNoteRawSafe = String(data.aiNote || "").trim();
  const accel = Number(data.accel || 0);
  const vibOk = data.vib_ok !== false;
  const dist = Number(data.dist ?? 999);
  const mode = data.mode || "MANUAL";
  const moving = data.moving !== undefined ? Boolean(data.moving) : (mode === "AUTO");
  const vibrationStatus = String(data.vibrationStatus || "").toUpperCase();

  if (vibOk && accel > 2.5) alertSpamState.vibHighStreak = (alertSpamState.vibHighStreak || 0) + 1;
  else alertSpamState.vibHighStreak = 0;

  const isWaterDanger = hasWaterStatus ? (waterStatus === "DANGER") : (rawWater === 1);
  const isSoilDanger = hasSoilStatus ? (soilStatus === "DANGER") : (soil >= 80);
  const isSoilWarn = hasSoilStatus ? (soilStatus === "WARNING" || soilStatus === "HIGH") : (soil >= 60);
  const isAiDanger = aiAlert === "DANGER";
  const isVibDanger = data.hasRobotAccel ? (vibOk && accel > 2.5) : (vibrationStatus === "DANGER");
  const isCollapseConfirmed = (alertSpamState.vibHighStreak >= 3)
    || (!data.hasRobotAccel && vibrationStatus === "DANGER")
    || (isAiDanger && /sập gầm|sap gam/i.test(aiNoteRawSafe));

  const measuredWater = Boolean(demoMode || readings.has("water") || data.hasWaterStatus);
  const measuredSoil = Boolean(demoMode || readings.has("soil") || data.hasSoilStatus);
  const measuredAccel = Boolean(demoMode || readings.has("accel") || vibrationStatus || data.hasRobotAccel);

  const fusionParams = {
    isWaterDanger,
    soil,
    isSoilDanger,
    isSoilWarn,
    accel,
    vibOk,
    hasRobotAccel: Boolean(data.hasRobotAccel),
    isVibDanger,
    vibHighStreak: alertSpamState.vibHighStreak,
    isCollapseConfirmed,
    isAiDanger,
    aiNote: sanitizeViText(aiNoteRawSafe),
    dist,
    measuredWater,
    measuredSoil,
    measuredAccel
  };
  const fusion = evaluateMultiSensorFusion(fusionParams);
  lastFusionResult = fusion;
  renderFusionMatrixUI(fusion, fusionParams);

  const isDanger = fusion.level === "danger" || data.status === "DANGER";
  const status = data.status || fusion.status;

  if (isDanger || status === "DANGER") {
    setOverview("danger", fusion.detail);
  } else if (fusion.level === "warn" || status === "WARNING") {
    setOverview("warn", fusion.detail);
  } else {
    setOverview("safe", fusion.detail);
  }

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
  els.valMode.textContent = mode === "AUTO" ? "Tự hành" : "Thủ công";
  els.valMoving.textContent = moving ? "Đang chạy" : "Đang dừng";
  setCardTone(els.cardDist, dist < 25 ? "card-warn" : "card-safe");

  // Không biến giá trị khởi tạo thành số đo thật khi một nhánh chưa trả dữ liệu
  if (!demoMode) {
    if (!readings.has("water") && !data.hasWaterStatus) {
      els.valWater.textContent = "--";
      els.valWater.style.color = "var(--muted)";
      els.subWater.textContent = "Chờ cảm biến nước";
      setCardTone(els.cardWater, "");
    }
    if (!readings.has("soil")) {
      els.valSoil.textContent = "-- %";
      if (!data.hasSoilStatus) els.subSoil.textContent = "Chờ độ ẩm đất";
    }
    if (!readings.has("accel") && !vibrationStatus) {
      els.valAccel.textContent = "-- m/s²";
      els.valAccel.style.color = "var(--muted)";
      els.subAccel.textContent = "Chờ cảm biến rung";
      setCardTone(els.cardAccel, "");
    }
    if (!readings.has("dist")) {
      els.valDist.textContent = "-- cm";
    }
  }

  const aiNoteRaw = String(data.aiNote || "").trim();
  const aiNote = sanitizeViText(aiNoteRaw);
  const isPersonNote = isAiDanger && /người|nguoi|person|xâm nhập|xam nhap/i.test(aiNoteRaw);
  const isLandslideNote = isAiDanger && /sạt lở|sat lo|ngập|ngap|sập gầm|sap gam/i.test(aiNoteRaw);

  // Cập nhật trạng thái AI trên overlay hoàn toàn bằng tiếng Việt nếu chưa bật AI Camera
  if (!isAnyAiRunning() && els.aiOverlay) {
    els.aiOverlay.textContent = isAiDanger
      ? (aiNote ? `AI: ⚠️ ${aiNote}` : "AI: ⚠️ NGUY HIỂM!")
      : "AI đang tắt";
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

  // Cập nhật vùng cảnh báo sạt lở 500m trên bản đồ Leaflet (chỉ bật khi kết luận hợp nhất là NGUY HIỂM)
  updateDangerCircle(isDanger && (isSoilDanger || isAiDanger || isVibDanger));

  // Đọc cảnh báo tiếng Việt rõ ràng & chống spam khi kết luận hợp nhất đạt mức NGUY HIỂM
  const nowMs = Date.now();
  const waterJustEntered = isDanger && isWaterDanger && !alertSpamState.prevWaterDanger;
  const waterJustCleared = !isWaterDanger && alertSpamState.prevWaterDanger;
  const soilJustEntered = isDanger && isSoilDanger && !alertSpamState.prevSoilDanger;
  const vibJustEntered = isDanger && isVibDanger && !alertSpamState.prevVibDanger;
  const aiJustEntered = isDanger && isAiDanger && !alertSpamState.prevAiDanger;

  if (waterJustCleared) {
    voiceLastSpoken.water = 0;
  }
  if (!isAiDanger && alertSpamState.prevAiDanger) {
    voiceLastSpoken.person = 0;
  }

  if (isDanger && (isAiDanger || isWaterDanger || isSoilDanger || isVibDanger)) {
    if (isPersonNote) {
      speakVietnamese(MSG_PERSON_VOICE, "person", false, aiJustEntered ? 0 : PERSON_VOICE_REMIND_MS);
    } else if (isWaterDanger) {
      speakVietnamese(MSG_WATER_VOICE, "water", false, waterJustEntered ? 0 : SENSOR_VOICE_REMIND_MS);
    } else if (isVibDanger) {
      speakVietnamese(MSG_COLLAPSE_VOICE, "landslide", false, vibJustEntered ? 0 : SENSOR_VOICE_REMIND_MS);
    } else if (isLandslideNote || isSoilDanger) {
      speakVietnamese(MSG_LANDSLIDE_VOICE, "landslide", false, (soilJustEntered || aiJustEntered) ? 0 : SENSOR_VOICE_REMIND_MS);
    } else {
      speakVietnamese(MSG_DANGER_VOICE, "danger", false, SENSOR_VOICE_REMIND_MS);
    }
  }

  // Chuẩn hóa khóa AI để % thay đổi nhẹ không kích hoạt spam popup/log liên tục
  const aiDangerTag = isAiDanger ? (isPersonNote ? "A:PERSON" : (isLandslideNote ? "A:HAZARD" : "A:OTHER")) : "";
  const dangerKey = [
    isWaterDanger ? "W" : "",
    isSoilDanger ? "S" : "",
    isVibDanger ? "V" : "",
    aiDangerTag
  ].filter(Boolean).join("|");

  if (status === "DANGER" || isDanger) {
    if (dangerKey !== alertSpamState.lastDangerKey || (nowMs - alertSpamState.lastDangerPopupMs) >= POPUP_DANGER_REMIND_MS) {
      const aiTextVi = isAiDanger
        ? (aiNote ? `NGUY HIỂM (${aiNote})` : "NGUY HIỂM")
        : "BÌNH THƯỜNG";
      showPopup(`🚨 NGUY HIỂM (${fusion.score}/100): Nước: ${viWater} | Đất: ${soil}% (${viSoil}) | Rung: ${viVib} | AI: ${aiTextVi}`);
      alertSpamState.lastDangerKey = dangerKey;
      alertSpamState.lastDangerPopupMs = nowMs;
    }
  } else {
    if (waterJustCleared) {
      showPopup("✅ Mực nước đã trở lại trạng thái AN TOÀN.");
    }
    alertSpamState.lastDangerKey = "";
    alertSpamState.lastDangerPopupMs = 0;
  }

  // Thông báo đẩy cục bộ (Web Notification API + Service Worker, không qua bên thứ ba)
  const notifyLevel = (status === "DANGER" || isDanger) ? "danger" : ((fusion.level === "warn" || status === "WARNING") ? "warn" : "safe");
  const notifyReasonKey = [
    isWaterDanger ? "W" : "",
    isSoilDanger ? "SD" : (isSoilWarn ? "SW" : ""),
    isCollapseConfirmed ? "VC" : (isVibDanger ? "VD" : ""),
    isAiDanger ? (isPersonNote ? "AP" : "AH") : (fusion.pendingCam ? "AC" : "")
  ].filter(Boolean).join("_");
  evaluateLocalPushNotification(notifyLevel, notifyReasonKey, buildNotifySummary(fusion, fusionParams), nowMs, true);

  // Cập nhật biểu đồ & bảng lịch sử (Việt hóa hoàn toàn; chưa có độ ẩm đất thì hiện --, không hiện --%)
  const statusVi = toViStatus(status);
  if (measuredSoil || measuredAccel) {
    pushChartPoint(nowStr, readings.has("soil") || demoMode ? soil : null, readings.has("accel") || demoMode ? (vibOk ? accel : 0) : null);
  }
  const logSignature = `${status}|${isWaterDanger ? 1 : 0}|${viSoil}|${viVib}|${isAiDanger ? 1 : 0}`;
  if (
    (demoMode || isDanger || ((readings.has("soil") || data.hasSoilStatus) && (readings.has("accel") || data.hasRobotAccel) && (readings.has("water") || data.hasWaterStatus))) &&
    (logSignature !== alertSpamState.lastLogSignature || (nowMs - alertSpamState.lastLogMs) >= LOG_SAME_STATE_INTERVAL_MS)
  ) {
    appendLogRow({
      time: nowStr,
      soil: (demoMode || readings.has("soil")) ? soil : "--",
      accel: (demoMode || readings.has("accel")) ? accel.toFixed(2) : "--",
      water: measuredWater ? viWater : "--",
      dist: (demoMode || readings.has("dist")) ? dist : "--",
      riskScore: fusion.score,
      signature: logSignature,
      status,
      statusVi
    });
    alertSpamState.lastLogSignature = logSignature;
    alertSpamState.lastLogMs = nowMs;
  }

  alertSpamState.prevWaterDanger = isWaterDanger;
  alertSpamState.prevSoilDanger = isSoilDanger;
  alertSpamState.prevVibDanger = isVibDanger;
  alertSpamState.prevAiDanger = isAiDanger;
  alertSpamState.prevStatus = status;
}

function appendLogRow(entry) {
  const statusVi = entry.statusVi || toViStatus(entry.status);
  const soilText = typeof entry.soil === "number" && Number.isFinite(entry.soil)
    ? `${entry.soil}%`
    : (entry.soil ? String(entry.soil) : "--");
  const tagClass = entry.status === "DANGER" ? "tag-danger" : (entry.status === "WARNING" ? "tag-warn" : "tag-safe");

  // Gộp dòng liên tiếp nếu cùng trạng thái/tổ hợp cảnh báo để bảng lịch sử không bị spam
  if (
    entry.signature
    && experimentLogs.length > 0
    && experimentLogs[0].signature === entry.signature
    && els.logTbody.firstElementChild
  ) {
    const mergedCount = (experimentLogs[0].count || 1) + 1;
    Object.assign(experimentLogs[0], entry, { count: mergedCount });
    els.logTbody.firstElementChild.innerHTML = `
      <td>${entry.time} (×${mergedCount})</td>
      <td>${soilText}</td>
      <td>${entry.accel}</td>
      <td>${entry.water}</td>
      <td><span class="tag ${tagClass}">${statusVi}</span></td>
    `;
    return;
  }

  experimentLogs.unshift({ ...entry, count: 1 });
  if (experimentLogs.length > 100) experimentLogs.pop();

  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td>${entry.time}</td>
    <td>${soilText}</td>
    <td>${entry.accel}</td>
    <td>${entry.water}</td>
    <td><span class="tag ${tagClass}">${statusVi}</span></td>
  `;
  els.logTbody.prepend(tr);
  if (els.logTbody.children.length > 100) {
    els.logTbody.removeChild(els.logTbody.lastChild);
  }
}

// ===================== 5. BẢN ĐỒ LEAFLET & SƠ TÁN OSRM (QUẢNG UYÊN + TỰ GỢI Ý GẦN BẠN) =====================
let map = null;
let stationMarker = null;
let dangerCircle = null;
let userMarker = null;
let userAccuracyCircle = null;
let routePolyline = null;
let geoWatchId = null;
let lastUserPos = null;
let lastRouteOrigin = null;
let lastRouteFetchMs = 0;
let evacuationActive = false;

let dynamicSafePoints = [];
let nearbyMarkers = [];
let lastNearbyQueryPos = null;
let lastNearbyQueryMs = 0;
let nearbyQueryPromise = null;

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function classifyOsmAmenity(amenity) {
  switch (String(amenity || "").toLowerCase()) {
    case "hospital":
    case "clinic":
      return { icon: "🏥", label: "Cơ sở y tế / Bệnh viện" };
    case "school":
      return { icon: "🏫", label: "Trường học — Điểm tập kết" };
    case "townhall":
      return { icon: "🏛️", label: "UBND / Trụ sở hành chính" };
    case "community_centre":
      return { icon: "🏠", label: "Nhà văn hóa cộng đồng" };
    case "police":
    case "fire_station":
      return { icon: "🚒", label: "Công an / Cứu hộ" };
    default:
      return { icon: "🛡️", label: "Điểm tập kết an toàn" };
  }
}

function getAllCandidateSafePoints() {
  const merged = [...dynamicSafePoints];
  SAFE_POINTS.forEach((pt) => {
    const dup = merged.some(
      (m) => haversineKm(m.coords[0], m.coords[1], pt.coords[0], pt.coords[1]) < 0.08
    );
    if (!dup) merged.push(pt);
  });
  return merged;
}

function getSelectedSafePoint(userLat, userLng) {
  const candidates = getAllCandidateSafePoints();
  const ranked = candidates.map((pt) => ({
    ...pt,
    distKm: haversineKm(userLat, userLng, pt.coords[0], pt.coords[1])
  })).sort((a, b) => a.distKm - b.distKm);

  const nearest = ranked[0];
  const selectedId = els.selectSafePoint ? els.selectSafePoint.value : "auto";
  const chosen = selectedId !== "auto" ? ranked.find((pt) => pt.id === selectedId) : null;
  const target = chosen || nearest;
  return { target, directKm: target.distKm, nearest, ranked };
}

function renderNearbySafePointMarkers() {
  if (!map || typeof L === "undefined") return;
  nearbyMarkers.forEach((m) => map.removeLayer(m));
  nearbyMarkers = [];
  dynamicSafePoints.forEach((pt) => {
    const marker = L.marker(pt.coords, {
      icon: createMapPinIcon("nearby", pt.icon),
      zIndexOffset: 350
    })
      .addTo(map)
      .bindTooltip(`${pt.name} (Gần bạn)`, { direction: "top", offset: [0, -14] })
      .bindPopup(
        `<b>${pt.icon} Điểm an toàn gợi ý gần bạn</b><br>${pt.name}<br>${pt.note}<br>Tọa độ: ${pt.coords[0].toFixed(5)}, ${pt.coords[1].toFixed(5)}`
      );
    nearbyMarkers.push(marker);
  });
}

function refreshSafePointSelect(userLat, userLng) {
  const sel = els.selectSafePoint;
  if (!sel) return;
  const prevVal = sel.value || "auto";
  sel.replaceChildren();

  const autoOpt = document.createElement("option");
  autoOpt.value = "auto";
  autoOpt.textContent = "🎯 Tự động tìm điểm an toàn gần bạn nhất (≤ 5 km)";
  sel.appendChild(autoOpt);

  if (dynamicSafePoints.length > 0) {
    const nearGroup = document.createElement("optgroup");
    nearGroup.label = "📍 Gợi ý gần vị trí của bạn (≤ 5 km)";
    dynamicSafePoints.forEach((pt) => {
      const opt = document.createElement("option");
      const km = haversineKm(userLat, userLng, pt.coords[0], pt.coords[1]);
      opt.value = pt.id;
      opt.textContent = `${pt.icon} ${pt.name} (~${km.toFixed(2)} km)`;
      nearGroup.appendChild(opt);
    });
    sel.appendChild(nearGroup);
  }

  const quGroup = document.createElement("optgroup");
  quGroup.label = "🛡️ Khu vực trạm Quảng Uyên";
  SAFE_POINTS.forEach((pt) => {
    const opt = document.createElement("option");
    opt.value = pt.id;
    opt.textContent = `${pt.icon} ${pt.name}`;
    quGroup.appendChild(opt);
  });
  sel.appendChild(quGroup);

  const hasPrev = Array.from(sel.options).some((o) => o.value === prevVal);
  sel.value = hasPrev ? prevVal : "auto";
}

function renderSosNearbyList(userLat, userLng) {
  const stationDistKm = haversineKm(userLat, userLng, STATION_COORDS[0], STATION_COORDS[1]);
  if (els.btnGmapsNearby) {
    const q = encodeURIComponent("trường học OR bệnh viện OR UBND");
    els.btnGmapsNearby.href = `https://www.google.com/maps/search/${q}/@${userLat.toFixed(5)},${userLng.toFixed(5)},14z`;
    const showGmaps = stationDistKm > MAX_SAFE_EVAC_KM || dynamicSafePoints.length === 0;
    els.btnGmapsNearby.style.display = showGmaps ? "inline-flex" : "none";
  }

  if (!els.sosNearbyList) return;
  const { ranked } = getSelectedSafePoint(userLat, userLng);
  const nearby = ranked.filter((pt) => pt.distKm <= MAX_SAFE_EVAC_KM).slice(0, 4);
  els.sosNearbyList.replaceChildren();

  if (nearby.length === 0) {
    els.sosNearbyList.style.display = "none";
    return;
  }

  nearby.forEach((pt) => {
    const row = document.createElement("div");
    row.className = "nearby-item";

    const info = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = `${pt.icon} ${pt.name}`;
    const sub = document.createElement("small");
    sub.textContent = `${pt.note} • Cách ~${pt.distKm.toFixed(2)} km`;
    info.append(title, sub);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-primary";
    btn.textContent = "🗺️ Chỉ đường";
    btn.addEventListener("click", async () => {
      if (els.selectSafePoint) els.selectSafePoint.value = pt.id;
      if (els.sosModal) els.sosModal.classList.remove("open");
      await drawEvacuationRoute(userLat, userLng, false);
      document.getElementById("map")?.scrollIntoView({ behavior: "smooth", block: "center" });
    });

    row.append(info, btn);
    els.sosNearbyList.appendChild(row);
  });
  els.sosNearbyList.style.display = "flex";
}

async function discoverNearbySafePoints(lat, lng, force = false) {
  const sameSpot = lastNearbyQueryPos &&
    haversineKm(lastNearbyQueryPos[0], lastNearbyQueryPos[1], lat, lng) < 0.5 &&
    (Date.now() - lastNearbyQueryMs) < 300000;
  if (!force && sameSpot) return dynamicSafePoints;
  if (nearbyQueryPromise) return nearbyQueryPromise;

  nearbyQueryPromise = (async () => {
    const query = `[out:json][timeout:8];(nwr["amenity"~"^(school|hospital|clinic|townhall|community_centre|police|fire_station)$"]["name"](around:5000,${lat},${lng}););out center 30;`;
    const endpoints = [
      "https://overpass-api.de/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter"
    ];
    let data = null;
    for (const endpoint of endpoints) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: "data=" + encodeURIComponent(query),
          signal: controller ? controller.signal : undefined
        });
        if (timer) clearTimeout(timer);
        if (!res.ok) continue;
        data = await res.json();
        if (data && Array.isArray(data.elements)) break;
      } catch (err) {
        if (timer) clearTimeout(timer);
        console.warn("Overpass nearby lookup skip:", err?.message || err);
      }
    }

    lastNearbyQueryPos = [lat, lng];
    lastNearbyQueryMs = Date.now();
    if (!data || !Array.isArray(data.elements)) return dynamicSafePoints;

    const candidates = [];
    for (const el of data.elements) {
      const pLat = Number(el.lat ?? el.center?.lat);
      const pLng = Number(el.lon ?? el.center?.lon);
      const name = String(el.tags?.name || "").trim();
      if (!name || !Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;
      const distKm = haversineKm(lat, lng, pLat, pLng);
      if (distKm > MAX_SAFE_EVAC_KM) continue;

      const meta = classifyOsmAmenity(el.tags?.amenity);
      const normName = name.toLowerCase();
      const dup = candidates.some(
        (c) => c.normName === normName || haversineKm(c.coords[0], c.coords[1], pLat, pLng) < 0.08
      ) || SAFE_POINTS.some(
        (s) => haversineKm(s.coords[0], s.coords[1], pLat, pLng) < 0.08
      );
      if (dup) continue;

      candidates.push({
        id: `osm_${el.type || "n"}_${el.id}`,
        name,
        normName,
        icon: meta.icon,
        coords: [pLat, pLng],
        note: meta.label,
        distKm,
        isDynamic: true
      });
    }

    candidates.sort((a, b) => a.distKm - b.distKm);
    dynamicSafePoints = candidates.slice(0, 6).map(({ normName, ...rest }) => rest);
    renderNearbySafePointMarkers();
    refreshSafePointSelect(lat, lng);
    return dynamicSafePoints;
  })().finally(() => {
    nearbyQueryPromise = null;
  });

  return nearbyQueryPromise;
}

function createMapPinIcon(kind, emoji) {
  return L.divIcon({
    className: "map-pin-wrap",
    html: `<div class="map-pin map-pin-${kind}">${emoji}</div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18]
  });
}

function updateUserPositionMarker(lat, lng, accuracy = null, isLive = true) {
  if (typeof L !== "undefined" && map) {
    const accText = Number.isFinite(accuracy) && accuracy > 0 ? `<br>Độ chính xác: ±${Math.round(accuracy)} m` : "";
    const labelTitle = isLive ? "📍 Vị trí hiện tại của bạn" : "📍 Vị trí ước lượng / đã chọn";
    const popupHtml = `<b>${labelTitle}</b><br>${lat.toFixed(5)}, ${lng.toFixed(5)}${accText}`;

    if (userMarker) {
      userMarker.setLatLng([lat, lng]).setPopupContent(popupHtml);
    } else {
      userMarker = L.marker([lat, lng], {
        icon: createMapPinIcon("user", "📍"),
        zIndexOffset: 600
      })
        .addTo(map)
        .bindTooltip("Vị trí của bạn", { direction: "top", offset: [0, -14] })
        .bindPopup(popupHtml);
    }

    if (Number.isFinite(accuracy) && accuracy > 0) {
      const radius = Math.min(accuracy, 300);
      if (userAccuracyCircle) {
        userAccuracyCircle.setLatLng([lat, lng]).setRadius(radius);
      } else {
        userAccuracyCircle = L.circle([lat, lng], {
          radius,
          color: "#38bdf8",
          fillColor: "#38bdf8",
          fillOpacity: 0.12,
          weight: 1
        }).addTo(map);
      }
    } else if (userAccuracyCircle) {
      map.removeLayer(userAccuracyCircle);
      userAccuracyCircle = null;
    }
  }

  if (els.mapGpsStatus) {
    const { nearest } = getSelectedSafePoint(lat, lng);
    const accLabel = Number.isFinite(accuracy) && accuracy > 0 ? ` (±${Math.round(accuracy)} m)` : "";
    const farHint = nearest.distKm > MAX_SAFE_EVAC_KM ? " — vượt > 5 km (đang quét điểm gần hơn)" : "";
    els.mapGpsStatus.textContent =
      `GPS người dùng: ${lat.toFixed(5)}, ${lng.toFixed(5)}${accLabel} • Gần nhất: ${nearest.name} (~${nearest.distKm.toFixed(2)} km)${farHint}`;
  }
}

function formatGpsFallbackMessage(reason) {
  if (reason === "insecure") {
    return "⚠️ Trang chưa ở chế độ HTTPS an toàn (hoặc đang bị lỗi chứng chỉ) nên trình duyệt khóa GPS. Hãy mở https://tranphanhieuvn.github.io/ hoặc localhost.";
  }
  if (reason === "unsupported") {
    return "⚠️ Trình duyệt này không hỗ trợ định vị GPS — đang hiển thị vị trí mặc định gần THPT Quảng Uyên.";
  }
  if (reason === "denied") {
    return "⚠️ Trình duyệt đang chặn quyền Vị trí — bấm biểu tượng bên trái thanh địa chỉ → Vị trí → Cho phép, rồi bấm lại 📍.";
  }
  if (reason === "timeout") {
    return "⚠️ Quá thời gian chờ tín hiệu GPS (trong nhà/sóng yếu) — đang hiển thị vị trí mặc định gần THPT Quảng Uyên. Hãy thử bấm lại 📍 hoặc mở trên điện thoại.";
  }
  return "⚠️ Chưa xác định được vị trí mạng/GPS trên thiết bị này — đang hiển thị vị trí mặc định gần THPT Quảng Uyên (kiểm tra đã bật Vị trí trên máy rồi bấm lại 📍).";
}

function startUserLocationWatch(highAccuracy = true) {
  if (!window.isSecureContext) {
    if (els.mapGpsStatus) {
      els.mapGpsStatus.textContent = "GPS người dùng: Cần mở qua HTTPS an toàn (https://tranphanhieuvn.github.io/) để bật định vị.";
    }
    return;
  }
  if (!navigator.geolocation) {
    if (els.mapGpsStatus) {
      els.mapGpsStatus.textContent = "GPS người dùng: Thiết bị không hỗ trợ định vị trình duyệt.";
    }
    return;
  }
  if (geoWatchId !== null) {
    navigator.geolocation.clearWatch(geoWatchId);
    geoWatchId = null;
  }
  geoWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const accuracy = pos.coords.accuracy;
      lastUserPos = { lat, lng, accuracy, ts: Date.now(), fallback: false };
      updateUserPositionMarker(lat, lng, accuracy, true);

      const needDiscover = !lastNearbyQueryPos ||
        haversineKm(lastNearbyQueryPos[0], lastNearbyQueryPos[1], lat, lng) >= 0.5;
      if (needDiscover) {
        discoverNearbySafePoints(lat, lng).then(() => {
          if (lastUserPos) updateUserPositionMarker(lastUserPos.lat, lastUserPos.lng, lastUserPos.accuracy, true);
        });
      }

      if (evacuationActive && !adminRoute && map) {
        const movedKm = lastRouteOrigin
          ? haversineKm(lastRouteOrigin[0], lastRouteOrigin[1], lat, lng)
          : 999;
        if (movedKm >= 0.03 && Date.now() - lastRouteFetchMs >= 8000) {
          drawEvacuationRoute(lat, lng, false);
        }
      }
    },
    (err) => {
      if (highAccuracy && (err?.code === 2 || err?.code === 3)) {
        // Máy tính Windows / thiết bị trong nhà hay lỗi GPS độ chính xác cao -> tự hạ xuống định vị Wi-Fi/mạng
        startUserLocationWatch(false);
        return;
      }
      if (els.mapGpsStatus && !lastUserPos) {
        if (err?.code === 1) {
          els.mapGpsStatus.textContent = "GPS người dùng: Chưa được cấp quyền vị trí — bấm biểu tượng bên trái thanh địa chỉ → Vị trí → Cho phép.";
        } else if (err?.code === 3) {
          els.mapGpsStatus.textContent = "GPS người dùng: Quá thời gian chờ tín hiệu — bấm \"📍 Vị trí & gợi ý gần tôi\" để thử lại.";
        } else {
          els.mapGpsStatus.textContent = "GPS người dùng: Thiết bị chưa lấy được vị trí mạng/GPS — kiểm tra Dịch vụ vị trí trên máy.";
        }
      }
    },
    {
      enableHighAccuracy: highAccuracy,
      timeout: highAccuracy ? 10000 : 15000,
      maximumAge: highAccuracy ? 10000 : 60000
    }
  );
}

function initMap() {
  if (map) return;
  const mapEl = document.getElementById("map");
  if (typeof L === "undefined") {
    const hint = mapEl.querySelector(".meta");
    if (hint) hint.textContent = "Không tải được bản đồ. Hãy kiểm tra mạng.";
    return;
  }
  mapEl.replaceChildren();
  map = L.map("map", { zoomControl: false }).setView(STATION_COORDS, 15);
  L.control.zoom({ zoomInTitle: "Phóng to", zoomOutTitle: "Thu nhỏ" }).addTo(map);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; cộng đồng OpenStreetMap"
  }).addTo(map);

  stationMarker = L.marker(STATION_COORDS, {
    icon: createMapPinIcon("station", "🤖"),
    zIndexOffset: 500
  })
    .addTo(map)
    .bindTooltip("Trạm / Robot PWA-LINK", { direction: "top", offset: [0, -14] })
    .bindPopup(
      `<b>🤖 Trạm quan trắc &amp; Robot PWA-LINK</b><br>Khu vực THPT Quảng Uyên, Cao Bằng<br>Tọa độ: ${STATION_COORDS[0].toFixed(4)}, ${STATION_COORDS[1].toFixed(4)}`
    )
    .openPopup();

  SAFE_POINTS.forEach((pt) => {
    L.marker(pt.coords, {
      icon: createMapPinIcon("safe", pt.icon),
      zIndexOffset: 300
    })
      .addTo(map)
      .bindTooltip(pt.name, { direction: "top", offset: [0, -14] })
      .bindPopup(`<b>${pt.icon} Điểm an toàn: ${pt.name}</b><br>${pt.note}<br>Tọa độ: ${pt.coords[0].toFixed(4)}, ${pt.coords[1].toFixed(4)}`);
  });

  startUserLocationWatch();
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
        .bindPopup("⚠️ <b>VÙNG CẢNH BÁO SẠT LỞ (500m)</b><br>Sơ tán ngay tới điểm an toàn gần nhất tại Quảng Uyên!");
    }
  } else if (dangerCircle) {
    map.removeLayer(dangerCircle);
    dangerCircle = null;
  }
}

let adminRoute = false;
let routeVersion = 0;
const stationInfo = els.mapRouteInfo.textContent;

function buildTooFarMessage(targetName, distanceKm, nearest, stationDistKm) {
  const altHint = nearest && nearest.distKm <= MAX_SAFE_EVAC_KM && nearest.name !== targetName
    ? ` Điểm gần bạn hơn: "${nearest.name}" (~${nearest.distKm.toFixed(2)} km).`
    : " Chưa tìm thấy điểm an toàn công cộng được gắn nhãn trong bán kính 5 km quanh bạn — hãy di chuyển tới khu vực cao ráo, trường học/UBND gần nhất, bấm nút tìm quanh tôi trên Google Maps hoặc gọi ngay 114 / 115 để được cứu hộ!";
  const stationHint = stationDistKm > MAX_SAFE_EVAC_KM
    ? ` (Bạn đang cách trạm Quảng Uyên ~${stationDistKm.toFixed(1)} km.)`
    : "";
  return `⚠️ Khoảng cách tới "${targetName}" là ${distanceKm.toFixed(1)} km (> ${MAX_SAFE_EVAC_KM} km). Không hướng dẫn đi bộ đường dài.${stationHint}${altHint}`;
}

async function drawEvacuationRoute(userLat, userLng, fromAdmin = false) {
  adminRoute = fromAdmin;
  evacuationActive = !fromAdmin;
  const version = ++routeVersion;
  lastRouteOrigin = [userLat, userLng];
  lastRouteFetchMs = Date.now();

  if (els.mapRouteInfo) els.mapRouteInfo.classList.remove("warn-far");

  // Nếu người dùng ở nơi khác hoặc chưa quét quanh vị trí này, tự tìm trường học/bệnh viện/UBND ≤ 5 km trước khi chỉ đường
  const needScan = !fromAdmin && (
    !lastNearbyQueryPos ||
    haversineKm(lastNearbyQueryPos[0], lastNearbyQueryPos[1], userLat, userLng) >= 0.5
  );
  if (needScan) {
    const scanText = "🔎 Đang tìm trường học, bệnh viện, UBND gần vị trí của bạn (≤ 5 km)...";
    if (els.sosRouteSummary) els.sosRouteSummary.textContent = scanText;
    if (els.mapRouteInfo) els.mapRouteInfo.textContent = scanText;
    await discoverNearbySafePoints(userLat, userLng);
    if (version !== routeVersion) return;
  }

  const { target, directKm, nearest } = getSelectedSafePoint(userLat, userLng);
  const stationDistKm = haversineKm(userLat, userLng, STATION_COORDS[0], STATION_COORDS[1]);
  renderSosNearbyList(userLat, userLng);

  if (!map || typeof L === "undefined") {
    els.sosRouteSummary.textContent = "Bản đồ chưa sẵn sàng. Không thể tính đường sơ tán.";
    return;
  }

  updateUserPositionMarker(
    userLat,
    userLng,
    fromAdmin ? null : (lastUserPos?.accuracy ?? null),
    !fromAdmin
  );
  if (userMarker) userMarker.openPopup();

  if (routePolyline) {
    map.removeLayer(routePolyline);
    routePolyline = null;
  }

  // Bảo vệ khoảng cách > 5 km: không dẫn người dân đi bộ 25–30 km
  if (directKm > MAX_SAFE_EVAC_KM) {
    const farMsg = buildTooFarMessage(target.name, directKm, nearest, stationDistKm);
    els.sosRouteSummary.textContent = farMsg;
    els.mapRouteInfo.textContent = farMsg;
    els.mapRouteInfo.classList.add("warn-far");
    showPopup(farMsg);
    map.fitBounds([[userLat, userLng], target.coords], { padding: [36, 36], maxZoom: 14 });
    return;
  }

  const prefixNote = stationDistKm > MAX_SAFE_EVAC_KM
    ? `📍 Bạn cách trạm Quảng Uyên ~${stationDistKm.toFixed(1)} km • `
    : "";

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${userLng},${userLat};${target.coords[1]},${target.coords[0]}?overview=full&geometries=geojson`;
  try {
    const res = await fetch(osrmUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (version !== routeVersion) return;
    const route = json.routes && json.routes[0];
    if (!route || !route.geometry || !route.geometry.coordinates) {
      throw new Error("Không tìm thấy tuyến đường OSRM");
    }

    const routeKm = route.distance / 1000;
    if (routeKm > MAX_SAFE_EVAC_KM) {
      const farRoadMsg = buildTooFarMessage(target.name, routeKm, nearest, stationDistKm);
      els.sosRouteSummary.textContent = farRoadMsg;
      els.mapRouteInfo.textContent = farRoadMsg;
      els.mapRouteInfo.classList.add("warn-far");
      showPopup(farRoadMsg);
      map.fitBounds([[userLat, userLng], target.coords], { padding: [36, 36], maxZoom: 14 });
      return;
    }

    const latLngs = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    routePolyline = L.polyline(latLngs, {
      color: "#22c55e",
      weight: 5,
      opacity: 0.92
    }).addTo(map);
    map.fitBounds(routePolyline.getBounds(), { padding: [34, 34] });

    const mins = Math.max(1, Math.round(route.duration / 60));
    const msg = `${prefixNote}🛣️ Tuyến sơ tán gần bạn tới ${target.name}: ~${routeKm.toFixed(2)} km (~${mins} phút)`;
    els.sosRouteSummary.textContent = msg;
    els.mapRouteInfo.textContent = msg;
  } catch (err) {
    if (version !== routeVersion) return;
    console.warn("OSRM fallback:", err);
    routePolyline = L.polyline([[userLat, userLng], target.coords], {
      color: "#f59e0b",
      weight: 4,
      dashArray: "8, 8"
    }).addTo(map);
    map.fitBounds(routePolyline.getBounds(), { padding: [34, 34] });
    const msg = `${prefixNote}⚠️ OSRM tạm gián đoạn — Hướng thẳng tới ${target.name} (~${directKm.toFixed(2)} km).`;
    els.sosRouteSummary.textContent = msg;
    els.mapRouteInfo.textContent = msg;
  }
}

if (els.selectSafePoint) {
  els.selectSafePoint.addEventListener("change", () => {
    if (lastRouteOrigin && (evacuationActive || routePolyline)) {
      drawEvacuationRoute(lastRouteOrigin[0], lastRouteOrigin[1], adminRoute);
    } else if (lastUserPos) {
      updateUserPositionMarker(lastUserPos.lat, lastUserPos.lng, lastUserPos.accuracy, true);
    }
  });
}

if (els.btnLocateMe) {
  els.btnLocateMe.addEventListener("click", async () => {
    if (els.btnLocateMe.disabled) return;
    const origLabel = els.btnLocateMe.textContent;
    els.btnLocateMe.disabled = true;
    els.btnLocateMe.textContent = "⏳ Đang định vị...";
    try {
      const pos = await getCurrentPositionSafe(true);
      updateUserPositionMarker(pos.lat, pos.lng, pos.accuracy ?? lastUserPos?.accuracy ?? null, !pos.fallback);
      if (map) {
        map.setView([pos.lat, pos.lng], 15);
        userMarker?.openPopup();
      }
      if (pos.fallback) {
        const fallbackMsg = formatGpsFallbackMessage(pos.reason);
        if (els.mapGpsStatus) els.mapGpsStatus.textContent = fallbackMsg;
        showPopup(fallbackMsg);
        return;
      }
      if (geoWatchId === null) startUserLocationWatch(true);
      const found = await discoverNearbySafePoints(pos.lat, pos.lng, true);
      updateUserPositionMarker(pos.lat, pos.lng, pos.accuracy ?? lastUserPos?.accuracy ?? null, true);
      if (found.length > 0) {
        showPopup(`📍 Đã xác định vị trí của bạn và gợi ý ${found.length} điểm an toàn trong bán kính 5 km!`);
      } else {
        showPopup(`📍 Đã cập nhật vị trí GPS: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`);
      }
    } finally {
      els.btnLocateMe.disabled = false;
      els.btnLocateMe.textContent = origLabel;
    }
  });
}

window.addEventListener("pagehide", () => {
  if (geoWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(geoWatchId);
    geoWatchId = null;
  }
});

// ===================== 6. KẾT NỐI FIREBASE, AUTH & SOS =====================
function updateStandbyFusionChips() {
  if (!els.fusionScoreBadge) return;
  const wState = typeof latestWeatherState !== "undefined" ? latestWeatherState : null;
  if (manualLandslideAlert || tmHazardDetected || liveState.aiAlert === "DANGER") {
    els.fusionScoreBadge.textContent = "80/100 · Khẩn cấp";
    if (els.fusionBarFill) els.fusionBarFill.style.width = "80%";
    if (els.fusionFormulaNote) els.fusionFormulaNote.textContent = "🚨 Có cảnh báo khẩn cấp được kích hoạt trực tiếp — Đang chờ gói đo mới từ trạm ESP32.";
    if (typeof evaluateLocalPushNotification === "function") {
      evaluateLocalPushNotification("danger", manualLandslideAlert ? "MANUAL" : "AI_STANDBY", liveState.aiNote || "Cảnh báo khẩn cấp từ trạm hoặc AI Camera (80/100)", Date.now(), false);
    }
  } else if (typeof tmFusionPending !== "undefined" && tmFusionPending) {
    els.fusionScoreBadge.textContent = "38/100 · Theo dõi";
    if (els.fusionBarFill) els.fusionBarFill.style.width = "38%";
    if (els.fusionFormulaNote) {
      els.fusionFormulaNote.textContent = `🛡️ Đã chặn báo động giả (38/100): ${tmFusionSuspectNote || "Camera AI nghi ngờ"} nhưng trạm cảm biến chưa xác nhận → Giữ mức CHÚ Ý, không hú còi.`;
    }
    if (typeof evaluateLocalPushNotification === "function") {
      evaluateLocalPushNotification("warn", "AI_PENDING", tmFusionSuspectNote || "Camera AI nghi ngờ — đang chờ cảm biến xác nhận (38/100)", Date.now(), false);
    }
  } else {
    els.fusionScoreBadge.textContent = "--/100 · Chờ trạm";
    if (els.fusionBarFill) els.fusionBarFill.style.width = "0%";
    if (els.fusionFormulaNote) {
      els.fusionFormulaNote.textContent = "Cơ chế chuyên gia: Hợp nhất Mực nước + Độ ẩm đất + Rung chấn LSM6DS3 + Camera AI + Mưa KTTV (chống báo động giả khi chỉ 1 kênh nhiễu).";
    }
  }
  setFusionChip(els.fchipWater, "wait", "💧 Nước: Chờ đo");
  setFusionChip(els.fchipSoil, "wait", "🌱 Đất: Chờ đo");
  setFusionChip(els.fchipVib, "wait", "📳 Rung: Chờ đo");
  if (tmHazardDetected || liveState.aiAlert === "DANGER") {
    setFusionChip(els.fchipCam, "danger", "📷 Camera AI: Xác nhận nguy hiểm");
  } else if (typeof tmFusionPending !== "undefined" && tmFusionPending) {
    setFusionChip(els.fchipCam, "warn", "📷 Camera AI: Nghi ngờ (Chờ cảm biến)");
  } else {
    setFusionChip(els.fchipCam, isAnyAiRunning() ? "safe" : "wait", isAnyAiRunning() ? "📷 Camera AI: An toàn" : "📷 Camera AI: Đang tắt");
  }
  if (wState) {
    const r24 = Number(wState.rain24h || 0);
    const rNow = Number(wState.rainNow || 0);
    const rState = (r24 >= 50 || rNow >= 10) ? "danger" : ((r24 >= 16 || rNow >= 2) ? "warn" : "safe");
    setFusionChip(els.fchipRain, rState, `🌧️ Mưa 24h: ${r24.toFixed(0)} mm`);
  } else {
    setFusionChip(els.fchipRain, "wait", "🌧️ Mưa KTTV: Đang tải");
  }
}

function resetCardsToStandby(msg) {
  resetAlertSpamState();
  soilSampleBuf.length = 0;
  accelSampleBuf.length = 0;
  lastFusionResult = null;
  setOverview("wait", readDenied ? "Firebase chưa cấp quyền đọc dữ liệu. Kiểm tra quyền truy cập của khách." : msg);
  if (manualLandslideAlert || tmHazardDetected || liveState.aiAlert === "DANGER") {
    setOverview("danger", "Có cảnh báo khẩn cấp đã xác nhận. Đang chờ số đo mới từ trạm.");
  } else if (typeof tmFusionPending !== "undefined" && tmFusionPending) {
    setOverview("warn", `${tmFusionSuspectNote || "Camera AI nghi ngờ"} — Chờ cảm biến Nước/Đất/Rung xác nhận (lọc báo giả).`);
  }
  updateStandbyFusionChips();
  setCardTone(els.cardWater, "");
  els.valWater.textContent = "--";
  els.valWater.style.color = "var(--muted)";
  els.subWater.textContent = msg;

  setCardTone(els.cardSoil, "");
  els.valSoil.textContent = "-- %";
  els.barSoil.style.width = "0%";
  els.barSoil.style.background = "var(--safe)";
  els.subSoil.textContent = msg;

  setCardTone(els.cardAccel, "");
  els.valAccel.textContent = "-- m/s²";
  els.valAccel.style.color = "var(--muted)";
  els.subAccel.textContent = msg;

  setCardTone(els.cardDist, "");
  els.valDist.textContent = "-- cm";
  els.valMode.textContent = "--";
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
    els.espStatusBadge.textContent = customText || "ESP32 · Đã kết nối";
    updateCtrlHardwareStatus();
    return;
  }
  els.espStatusBadge.className = "pill pill-offline";
  els.espStatusBadge.textContent = customText || "ESP32 · Chưa có tín hiệu";
  updateCtrlHardwareStatus();
  if (!demoMode) {
    resetCardsToStandby("Chưa nhận được tín hiệu ESP32");
  }
}

function scheduleTelemetryRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (demoMode) return;
    if (espOnline && hasFreshTelemetry) {
      renderTelemetry({ ...liveState });
    } else if (manualLandslideAlert || tmHazardDetected || liveState.aiAlert === "DANGER") {
      setOverview("danger", "Có cảnh báo khẩn cấp đã xác nhận. Đang chờ số đo mới từ trạm.");
      updateStandbyFusionChips();
    } else if (typeof tmFusionPending !== "undefined" && tmFusionPending) {
      setOverview("warn", `${tmFusionSuspectNote || "Camera AI nghi ngờ"} — Chờ cảm biến Nước/Đất/Rung xác nhận (lọc báo giả).`);
      updateStandbyFusionChips();
    } else {
      if (els.overview.dataset.level === "danger" || els.overview.dataset.level === "warn") {
        setOverview("wait", "Đang chờ tín hiệu từ trạm quan trắc.");
      }
      updateStandbyFusionChips();
    }
  }, 50);
}

function markEspAlive(customText, freshTelemetry = false) {
  espOnline = true;
  if (freshTelemetry) hasFreshTelemetry = true;
  if (!demoMode) {
    setEspStatus(true, customText);
    if (!hasFreshTelemetry) {
      resetCardsToStandby("Đang chờ dữ liệu từ Arduino UNO");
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

  readDenied = false;
  updateConnection();
  const listen = (path, handler) => {
    const stop = onValue(ref(db, path), handler, (err) => {
      console.warn("Không đọc được " + path, err);
      if (path.startsWith("sensor/") || path.startsWith("esp_cam")) return;
      readDenied = true;
      updateConnection();
      if (!demoMode && !hasFreshTelemetry) resetCardsToStandby("Chưa nhận được dữ liệu");
    });
    telemetryStops.push(stop);
  };

  listen("esp_status", (snap) => {
    const val = snap.val();
    const hb = val && typeof val === "object" ? (val.heartbeat_ms ?? null) : null;
    if (!initialHbLoaded) {
      initialHbLoaded = true;
      lastHeartbeatMs = hb;
      lastUartOk = val && typeof val === "object" ? val.uart_ok : null;
      updateCtrlHardwareStatus();
      return;
    }
    if (hb !== null && hb !== lastHeartbeatMs) {
      lastHeartbeatMs = hb;
      lastUartOk = val.uart_ok;
      if (val.uart_ok === false) hasFreshTelemetry = false;
      const label = val.uart_ok === false ? "ESP32 · Chờ UNO" : "ESP32 · Đã kết nối";
      markEspAlive(label, val.uart_ok === true);
      updateCtrlHardwareStatus();
    }
  });

  listen("sensors/timestamp", (snap) => {
    const ts = snap.val();
    if (!initialTsLoaded) {
      initialTsLoaded = true;
      lastTimestamp = ts;
      if (!espOnline) setEspStatus(false, "ESP32 · Chưa có tín hiệu");
      return;
    }
    if (ts !== null && ts !== lastTimestamp) {
      lastTimestamp = ts;
      markEspAlive("ESP32 · Đã kết nối", true);
    }
  });

  listen("sensors/soil", (snap) => {
    if (snap.val() !== null) {
      readings.add("soil");
      const raw = Number(snap.val());
      liveState.soilRaw = raw;
      liveState.soil = pushMedian3(soilSampleBuf, normalizeSoilPercent(raw));
      scheduleTelemetryRender();
    }
  });

  listen("sensors/soilStatus", (snap) => {
    if (snap.val() !== null) {
      liveState.soilStatus = String(snap.val()).toUpperCase();
      liveState.hasSoilStatus = true;
      scheduleTelemetryRender();
    }
  });

  listen("sensors/water", (snap) => {
    if (snap.val() !== null) {
      readings.add("water");
      liveState.waterRaw = Number(snap.val());
      liveState.water = liveState.waterRaw;
      scheduleTelemetryRender();
    }
  });

  listen("sensors/waterStatus", (snap) => {
    if (snap.val() !== null) {
      liveState.waterStatus = String(snap.val()).toUpperCase();
      liveState.hasWaterStatus = true;
      scheduleTelemetryRender();
    }
  });

  listen("sensors/accel", (snap) => {
    if (snap.val() !== null) {
      readings.add("accel");
      liveState.accel = pushMedian3(accelSampleBuf, Number(snap.val()));
      liveState.hasRobotAccel = true;
      scheduleTelemetryRender();
    }
  });

  listen("alert", (snap) => {
    const val = snap.val();
    if (!val || typeof val !== "object") return;
    const rawAi = String(val.ai || "NO DANGER").toUpperCase();
    const rawTs = Number(val.ts || 0);
    // Chặn cảnh báo /alert cũ bị kẹt trên Firebase quá 90 giây từ phiên thử nghiệm trước
    const isStaleDanger = rawAi === "DANGER"
      && (!rawTs || Math.abs(Date.now() - rawTs) > ALERT_TTL_MS)
      && !manualLandslideAlert
      && !tmHazardDetected
      && !cocoAlertWasPushed;
    liveState.aiAlert = isStaleDanger ? "NO DANGER" : rawAi;
    liveState.aiNote = isStaleDanger ? "Bình thường" : String(val.note || "");
    liveState.hasAlertAi = !isStaleDanger && val.ai != null;
    scheduleTelemetryRender();
  });

  listen("esp_cam/stream_url", (snap) => {
    const prevStream = stationStream;
    stationStream = typeof snap.val() === "string" ? snap.val().trim() : "";
    applyStationCameraUrl(stationStream, prevStream);
    describeCamera();
  });

  listen("esp_cam/tunnel_url", (snap) => {
    const prevTunnel = tunnelStream;
    tunnelStream = typeof snap.val() === "string" ? snap.val().trim() : "";
    applyStationCameraUrl(tunnelStream, prevTunnel);
    describeCamera();
  });

  listen("esp_cam/frame", (snap) => {
    const val = snap.val();
    const imgStr = val && typeof val === "object" && typeof val.img === "string" ? val.img.trim() : "";
    if (!imgStr.startsWith("data:image/jpeg;base64,") || imgStr.length <= 64) return;
    cloudCamFrame = imgStr;
    cloudCamLastTs = val.ts ?? Date.now();
    cloudCamLastRecvMs = Date.now();
    if (cloudCamActive && els.camImg) {
      els.camImg.src = cloudCamFrame;
    }
    describeCamera();
  });

  listen("app_config/gemini_api_key", (snap) => {
    const val = typeof snap.val() === "string" ? snap.val().trim() : "";
    syncedGeminiKey = val;
    if (els.chkSyncGeminiFb && val) els.chkSyncGeminiFb.checked = true;
    updateGeminiStatusBadge();
  });

  // Node dự phòng ở nhánh /sensor (số ít) từ ESP32 hiện tại (bỏ qua nếu ESP32 chưa gửi gói mới để tránh kẹt trạng thái cũ)
  listen("sensor/AI", (snap) => {
    if (snap.val() !== null && !liveState.hasAlertAi && espOnline && hasFreshTelemetry) {
      liveState.aiAlert = String(snap.val()).toUpperCase();
      scheduleTelemetryRender();
    }
  });

  listen("sensor/vibration", (snap) => {
    if (snap.val() !== null) {
      liveState.vibrationStatus = String(snap.val()).toUpperCase();
      scheduleTelemetryRender();
    }
  });

  listen("sensor/sound", (snap) => {
    if (snap.val() !== null) {
      liveState.soundStatus = String(snap.val()).toUpperCase();
      scheduleTelemetryRender();
    }
  });

  // Giữ tương thích & đọc trực tiếp dữ liệu từ node /robot_data (esp32_s3_gateway.ino)
  listen("robot_data", (snap) => {
    const val = snap.val();
    if (val && typeof val === "object") {
      for (const key of ["water", "soil", "accel", "dist"]) {
        if (val[key] != null && Number.isFinite(Number(val[key]))) readings.add(key);
      }
      if (val.water !== undefined) {
        liveState.waterRaw = Number(val.water);
        liveState.water = liveState.waterRaw;
        liveState.hasWaterStatus = false;
        liveState.waterStatus = liveState.water === 1 ? "DANGER" : "SAFE";
      }
      if (val.soil !== undefined) {
        const rawSoil = Number(val.soil);
        liveState.soilRaw = rawSoil;
        liveState.soil = pushMedian3(soilSampleBuf, normalizeSoilPercent(rawSoil));
        liveState.hasSoilStatus = false;
        liveState.soilStatus = liveState.soil >= 80 ? "DANGER" : (liveState.soil >= 60 ? "WARNING" : "SAFE");
      }
      if (val.accel !== undefined) {
        liveState.accel = pushMedian3(accelSampleBuf, Number(val.accel));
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
        lastRobotDataRecvMs = Date.now();
        lastCmdAckTimeStr = new Date(lastRobotDataRecvMs).toLocaleTimeString("vi-VN");
        markEspAlive("ESP32 · Đã kết nối", true);
        updateCtrlHardwareStatus();
        return;
      }
      scheduleTelemetryRender();
    } else if (!initialRobotMsLoaded) {
      initialRobotMsLoaded = true;
      lastRobotUpdatedMs = null;
    }
  });
}

function attachSosListListener() {
  if (!db || !requireAdmin("attachSosListListener")) return;
  if (sosUnsubscribe) {
    sosUnsubscribe();
    sosUnsubscribe = null;
  }
  sosUnsubscribe = onValue(ref(db, "sos_alerts"), (snap) => {
    if (!isCurrentUserAdmin) return;
    const data = snap.val() || {};
    const rows = Object.entries(data).reverse();
    els.sosListTbody.innerHTML = "";
    if (rows.length === 0) {
      els.sosListTbody.innerHTML = '<tr><td colspan="4" style="color:var(--muted); text-align:center;">Chưa có tín hiệu SOS nào.</td></tr>';
      return;
    }
    rows.forEach(([id, item]) => {
      if (!item || typeof item !== "object") return;
      const lat = Number(item.lat || 0);
      const lng = Number(item.lng || 0);
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td></td><td></td>
        <td>${lat.toFixed(5)}, ${lng.toFixed(5)}</td>
        <td style="display:flex; gap:6px;">
          <button data-locate="${lat},${lng}" class="btn-primary" style="padding:4px 8px; font-size:11.5px;">🗺️ Định vị</button>
          <button data-del-sos="" class="btn-danger" style="padding:4px 8px; font-size:11.5px;">🗑️</button>
        </td>
      `;
      tr.cells[0].textContent = item.timeLocal || item.time || "--";
      const contactCell = tr.cells[1];
      const nameText = item.fullName
        ? item.fullName
        : (item.email && item.email !== "anonymous" ? item.email : "Khách chưa đăng nhập");
      const nameStrong = document.createElement("strong");
      nameStrong.textContent = nameText;
      contactCell.appendChild(nameStrong);
      if (item.phone) {
        const phoneSub = document.createElement("span");
        phoneSub.className = "cell-sub";
        const phoneA = document.createElement("a");
        phoneA.className = "phone-link";
        phoneA.href = `tel:${String(item.phone).replace(/[^\d+]/g, "")}`;
        phoneA.textContent = `📞 ${item.phone}`;
        phoneSub.appendChild(phoneA);
        contactCell.appendChild(phoneSub);
      }
      if (item.address) {
        const addrSub = document.createElement("span");
        addrSub.className = "cell-sub";
        addrSub.textContent = `📍 ${item.address}${item.householdNote ? ` (${item.householdNote})` : ""}`;
        contactCell.appendChild(addrSub);
      } else if (item.fullName && item.email && item.email !== "anonymous") {
        const emailSub = document.createElement("span");
        emailSub.className = "cell-sub";
        emailSub.textContent = item.email;
        contactCell.appendChild(emailSub);
      }
      tr.querySelector("[data-del-sos]").dataset.delSos = id;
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
    await drawEvacuationRoute(lat, lng, true);
    document.getElementById("map").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const delId = e.target.getAttribute("data-del-sos");
  if (delId && db) {
    remove(ref(db, `sos_alerts/${delId}`)).catch((err) => console.error("Xóa SOS lỗi:", err));
  }
});

async function getCurrentPositionSafe(forceFresh = false) {
  if (!forceFresh && lastUserPos && (Date.now() - lastUserPos.ts) < 60000) {
    return {
      lat: lastUserPos.lat,
      lng: lastUserPos.lng,
      accuracy: lastUserPos.accuracy,
      fallback: false,
      reason: "cached"
    };
  }
  if (!window.isSecureContext) {
    return { lat: FALLBACK_USER_COORDS[0], lng: FALLBACK_USER_COORDS[1], accuracy: null, fallback: true, reason: "insecure" };
  }
  if (!navigator.geolocation) {
    return { lat: FALLBACK_USER_COORDS[0], lng: FALLBACK_USER_COORDS[1], accuracy: null, fallback: true, reason: "unsupported" };
  }

  const requestPosition = (opts) => new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ ok: true, pos }),
      (err) => resolve({ ok: false, err }),
      opts
    );
  });

  // Bước 1: Thử định vị chính xác cao (GPS/AGPS)
  let attempt = await requestPosition({ enableHighAccuracy: true, timeout: 7000, maximumAge: 15000 });
  // Bước 2: Nếu không phải bị từ chối quyền (code=1), tự hạ xuống định vị Wi-Fi/mạng để chạy mượt trên laptop Windows & trong nhà
  if (!attempt.ok && attempt.err?.code !== 1) {
    attempt = await requestPosition({ enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  }

  if (attempt.ok) {
    const pos = attempt.pos;
    lastUserPos = {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      ts: Date.now(),
      fallback: false
    };
    return {
      lat: lastUserPos.lat,
      lng: lastUserPos.lng,
      accuracy: lastUserPos.accuracy,
      fallback: false,
      reason: "ok"
    };
  }

  const code = attempt.err?.code;
  const reason = code === 1 ? "denied" : (code === 2 ? "unavailable" : (code === 3 ? "timeout" : "error"));
  return { lat: FALLBACK_USER_COORDS[0], lng: FALLBACK_USER_COORDS[1], accuracy: null, fallback: true, reason };
}

let sosAttempt = 0;
async function triggerSOS() {
  const attempt = ++sosAttempt;
  els.sosState.textContent = "Đang chuẩn bị gửi SOS…";
  els.sosModal.classList.add("open");
  els.sosCoords.textContent = "Đang định vị GPS của bạn...";
  els.sosRouteSummary.textContent = "Đang tìm đường sơ tán qua OSRM...";

  const { lat, lng, fallback, reason } = await getCurrentPositionSafe(false);
  if (attempt !== sosAttempt) return;
  const sosFallbackNote = reason === "denied"
    ? "Chưa cấp quyền Vị trí"
    : (reason === "insecure"
      ? "Chưa mở qua HTTPS an toàn"
      : (reason === "timeout" ? "Quá thời gian chờ GPS" : "Thiết bị chưa lấy được vị trí mạng/GPS"));
  els.sosCoords.textContent = fallback
    ? `⚠️ ${sosFallbackNote} — Dùng tọa độ mặc định gần trạm: ${lat.toFixed(5)}, ${lng.toFixed(5)}`
    : `📍 Tọa độ GPS của bạn: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  if (db) {
    els.sosState.textContent = "Đang chờ xác nhận SOS…";
    push(ref(db, "sos_alerts"), {
      lat,
      lng,
      time: new Date().toISOString(),
      timeLocal: new Date().toLocaleString("vi-VN"),
      uid: currentUser ? currentUser.uid : null,
      email: currentUser ? currentUser.email : "anonymous",
      fullName: currentUserProfile?.fullName || currentUser?.displayName || "",
      phone: currentUserProfile?.phone || "",
      address: currentUserProfile?.address || "",
      householdNote: currentUserProfile?.householdNote || ""
    }).then(() => {
      if (attempt === sosAttempt) els.sosState.textContent = "Đã gửi tín hiệu SOS";
    }).catch((err) => {
      console.error("Push /sos_alerts lỗi:", err);
      if (attempt === sosAttempt) els.sosState.textContent = "Chưa gửi được SOS. Hãy gọi trực tiếp.";
    });
  } else {
    els.sosState.textContent = "Chưa kết nối Firebase. Hãy gọi trực tiếp.";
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
  if (code === "auth/unauthorized-domain") {
    return "Tên miền này chưa được thêm vào Authorized domains trên Firebase Authentication.";
  }
  if (code === "auth/too-many-requests") {
    return "Thử đăng nhập sai quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.";
  }
  if (code === "auth/network-request-failed") {
    return "Lỗi kết nối mạng tới Firebase. Hãy kiểm tra Wi-Fi/4G.";
  }
  if (code === "auth/email-already-in-use") return "Email này đã được đăng ký.";
  if (code === "auth/weak-password") return "Mật khẩu phải có ít nhất 6 ký tự.";
  if (code === "auth/operation-not-allowed") {
    return "Firebase chưa cho phép đăng nhập bằng mật khẩu.";
  }
  return `Không đăng nhập được${code ? ` (${code})` : ""}. Kiểm tra mạng và thử lại.`;
}

function validatePhoneVi(phone) {
  const cleaned = String(phone || "").replace(/[\s.-]/g, "");
  return /^(0|\+84)\d{8,10}$/.test(cleaned);
}

function normalizePhoneDisplay(phone) {
  return String(phone || "").trim().replace(/\s+/g, " ");
}

function getShortDeviceLabel() {
  const { isStandalone, isIos, isAndroid } = detectClientPlatform();
  if (isAndroid) return isStandalone ? "Android (APK)" : "Android (Web)";
  if (isIos) return isStandalone ? "iPhone/iPad (PWA)" : "iPhone/iPad (Web)";
  return isStandalone ? "Máy tính (App)" : "Máy tính (Web)";
}

function setAuthModalMode(mode) {
  authModalMode = mode === "register" ? "register" : "login";
  const isReg = authModalMode === "register";
  if (els.tabAuthLogin) els.tabAuthLogin.classList.toggle("active", !isReg);
  if (els.tabAuthRegister) els.tabAuthRegister.classList.toggle("active", isReg);
  if (els.authRegisterFields) els.authRegisterFields.hidden = !isReg;
  if (els.authConfirmWrap) els.authConfirmWrap.hidden = !isReg;

  if (els.authFullname) els.authFullname.required = isReg;
  if (els.authPhone) els.authPhone.required = isReg;
  if (els.authAddress) els.authAddress.required = isReg;
  if (els.authPasswordConfirm) els.authPasswordConfirm.required = isReg;
  if (els.authPassword) els.authPassword.autocomplete = isReg ? "new-password" : "current-password";

  if (els.authModalTitle) {
    els.authModalTitle.textContent = isReg ? "📝 Đăng ký Tài khoản Người dân" : "🔑 Đăng nhập PWA-LINK";
  }
  if (els.authModalSubtitle) {
    els.authModalSubtitle.textContent = isReg
      ? "Điền họ tên, số điện thoại và nơi ở để đội cứu hộ liên hệ kịp thời khi bạn gửi SOS."
      : "Đăng nhập tài khoản Người dân hoặc Quản trị viên trạm PWA-LINK.";
  }
  if (els.authModeHint) {
    els.authModeHint.textContent = isReg
      ? "Thông tin của bạn được bảo mật và chỉ hiển thị cho Quản trị viên trạm khi cần cứu hộ."
      : "Chưa có tài khoản? Chuyển sang tab 📝 Đăng ký ở trên (chỉ mất 20 giây).";
  }
  if (els.btnLogin) els.btnLogin.textContent = isReg ? "Tạo tài khoản" : "Đăng nhập";
  if (els.authError) els.authError.textContent = "";
}

function clearAuthFormInputs() {
  if (els.authFullname) els.authFullname.value = "";
  if (els.authPhone) els.authPhone.value = "";
  if (els.authHousehold) els.authHousehold.value = "";
  if (els.authAddress) els.authAddress.value = "";
  if (els.authEmail) els.authEmail.value = "";
  if (els.authPassword) els.authPassword.value = "";
  if (els.authPasswordConfirm) els.authPasswordConfirm.value = "";
  if (els.authError) els.authError.textContent = "";
}

function updateSignedInHeader() {
  if (!currentUser) {
    if (els.userProfilePill) els.userProfilePill.textContent = "👤 Khách";
    if (els.stationUserLabel) els.stationUserLabel.textContent = "";
    return;
  }
  const roleIcon = isCurrentUserAdmin ? "👑" : "👤";
  const displayName = isCurrentUserAdmin
    ? "Quản trị viên"
    : (currentUserProfile?.fullName || currentUser.displayName || currentUser.email);
  if (els.userProfilePill) {
    els.userProfilePill.textContent = `${roleIcon} ${displayName}`;
    els.userProfilePill.title = `${currentUser.email || ""}${currentUserProfile?.address ? " • " + currentUserProfile.address : ""}`;
  }
  if (els.stationUserLabel) {
    els.stationUserLabel.textContent = `${isCurrentUserAdmin ? "Quản trị" : displayName} · `;
  }
}

async function logAuthActivity(user, profile, action) {
  if (!db || !user) return;
  const nowIso = new Date().toISOString();
  const nowVi = new Date().toLocaleString("vi-VN");
  const role = isAdminEmail(user.email) ? "admin" : "citizen";
  try {
    await push(ref(db, "auth_logs"), {
      uid: user.uid,
      email: user.email || "",
      fullName: profile?.fullName || user.displayName || (role === "admin" ? "Quản trị viên" : ""),
      phone: profile?.phone || "",
      address: profile?.address || "",
      householdNote: profile?.householdNote || "",
      role,
      action,
      ts: Date.now(),
      time: nowIso,
      timeLocal: nowVi,
      device: getShortDeviceLabel()
    });
  } catch (err) {
    console.warn("Ghi /auth_logs cần mở Rules cho user đã đăng nhập:", err?.code || err);
  }
}

async function saveUserProfileOnAuth(user, regFields, isNewRegistration) {
  if (!db || !user) return null;
  const nowIso = new Date().toISOString();
  const nowVi = new Date().toLocaleString("vi-VN");
  const role = isAdminEmail(user.email) ? "admin" : "citizen";
  const userRef = ref(db, `users/${user.uid}`);

  let existing = null;
  if (!isNewRegistration) {
    try {
      const snap = await get(userRef);
      if (snap.exists()) existing = snap.val();
    } catch (err) {
      console.warn("Đọc /users/$uid:", err?.code || err);
    }
  }

  const profilePayload = {
    uid: user.uid,
    email: user.email || "",
    role,
    fullName: regFields?.fullName || existing?.fullName || user.displayName || (role === "admin" ? "Quản trị viên" : ""),
    phone: regFields?.phone || existing?.phone || "",
    address: regFields?.address || existing?.address || "",
    householdNote: regFields?.householdNote ?? existing?.householdNote ?? "",
    createdAt: existing?.createdAt || nowIso,
    createdAtLocal: existing?.createdAtLocal || nowVi,
    lastLoginAt: nowIso,
    lastLoginLocal: nowVi,
    loginCount: Number(existing?.loginCount || 0) + 1,
    device: getShortDeviceLabel()
  };

  try {
    await set(userRef, profilePayload);
  } catch (err) {
    console.warn("Lưu /users/$uid cần mở Rules cho chính user:", err?.code || err);
  }
  currentUserProfile = profilePayload;
  updateSignedInHeader();
  return profilePayload;
}

function showUsersNotice(text) {
  if (!els.usersAdminNotice) return;
  if (!text) {
    els.usersAdminNotice.hidden = true;
    els.usersAdminNotice.textContent = "";
    return;
  }
  els.usersAdminNotice.hidden = false;
  els.usersAdminNotice.textContent = text;
}

function updateUsersStatsAndBadge() {
  const totalUsers = adminUsersCache.length;
  const citizenCount = adminUsersCache.filter((u) => u.role !== "admin" && !isAdminEmail(u.email)).length;
  const totalLogs = adminAuthLogsCache.length;
  if (els.usersCountBadge) els.usersCountBadge.textContent = String(totalUsers);
  if (els.statTotalUsers) els.statTotalUsers.textContent = String(totalUsers);
  if (els.statCitizenUsers) els.statCitizenUsers.textContent = String(citizenCount);
  if (els.statTotalAuthLogs) els.statTotalAuthLogs.textContent = String(totalLogs);
}

function matchesUserSearch(item, q) {
  if (!q) return true;
  const haystack = [item.fullName, item.phone, item.address, item.householdNote, item.email, item.device]
    .map((v) => String(v || "").toLowerCase())
    .join(" ");
  return haystack.includes(q);
}

function renderAdminUsersTable(query = "") {
  if (!els.usersListTbody) return;
  const q = String(query || "").trim().toLowerCase();
  const rows = adminUsersCache.filter((u) => matchesUserSearch(u, q));
  els.usersListTbody.replaceChildren();
  if (rows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.style.color = "var(--muted)";
    td.style.textAlign = "center";
    td.textContent = q ? "Không tìm thấy người dùng phù hợp." : "Chưa có tài khoản người dân nào đăng ký.";
    tr.appendChild(td);
    els.usersListTbody.appendChild(tr);
    return;
  }

  rows.forEach((u) => {
    const tr = document.createElement("tr");
    const isAdm = u.role === "admin" || isAdminEmail(u.email);

    const tdName = document.createElement("td");
    const strongName = document.createElement("strong");
    strongName.textContent = u.fullName || "(Chưa cập nhật tên)";
    tdName.appendChild(strongName);

    const tdPhone = document.createElement("td");
    if (u.phone) {
      const a = document.createElement("a");
      a.className = "phone-link";
      a.href = `tel:${String(u.phone).replace(/[^\d+]/g, "")}`;
      a.textContent = u.phone;
      tdPhone.appendChild(a);
    } else {
      tdPhone.textContent = "--";
    }

    const tdAddr = document.createElement("td");
    tdAddr.style.whiteSpace = "normal";
    tdAddr.style.maxWidth = "250px";
    tdAddr.textContent = u.address || "--";
    if (u.householdNote) {
      const sub = document.createElement("span");
      sub.className = "cell-sub";
      sub.textContent = `🏠 ${u.householdNote}`;
      tdAddr.appendChild(sub);
    }

    const tdEmail = document.createElement("td");
    const emailTxt = document.createElement("div");
    emailTxt.textContent = u.email || "--";
    const roleBadge = document.createElement("span");
    roleBadge.className = `tag ${isAdm ? "tag-admin" : "tag-citizen"}`;
    roleBadge.textContent = isAdm ? "Quản trị" : "Người dân";
    tdEmail.appendChild(emailTxt);
    tdEmail.appendChild(roleBadge);

    const tdTime = document.createElement("td");
    const regLine = document.createElement("div");
    regLine.textContent = `ĐK: ${u.createdAtLocal || "--"}`;
    const lastLine = document.createElement("span");
    lastLine.className = "cell-sub";
    lastLine.textContent = `ĐN gần nhất: ${u.lastLoginLocal || "--"} (${u.loginCount || 1} lần)`;
    tdTime.appendChild(regLine);
    tdTime.appendChild(lastLine);

    const tdAction = document.createElement("td");
    if (!isAdm) {
      const delBtn = document.createElement("button");
      delBtn.className = "btn-danger";
      delBtn.style.cssText = "padding:4px 9px; font-size:11.5px; min-height:30px;";
      delBtn.textContent = "🗑️ Xóa hồ sơ";
      delBtn.dataset.delUser = u.uid;
      tdAction.appendChild(delBtn);
    } else {
      tdAction.textContent = "Quản trị";
      tdAction.style.color = "var(--muted)";
    }

    tr.append(tdName, tdPhone, tdAddr, tdEmail, tdTime, tdAction);
    els.usersListTbody.appendChild(tr);
  });
}

function renderAdminAuthLogsTable(query = "") {
  if (!els.authLogsTbody) return;
  const q = String(query || "").trim().toLowerCase();
  const rows = adminAuthLogsCache.filter((item) => matchesUserSearch(item, q));
  els.authLogsTbody.replaceChildren();
  if (rows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.style.color = "var(--muted)";
    td.style.textAlign = "center";
    td.textContent = q ? "Không có lịch sử khớp từ khóa." : "Chưa có lịch sử đăng ký / đăng nhập nào.";
    tr.appendChild(td);
    els.authLogsTbody.appendChild(tr);
    return;
  }

  rows.forEach((item) => {
    const tr = document.createElement("tr");

    const tdTime = document.createElement("td");
    tdTime.textContent = item.timeLocal || item.time || "--";

    const tdAct = document.createElement("td");
    const span = document.createElement("span");
    if (item.action === "register") {
      span.className = "tag tag-reg";
      span.textContent = "📝 Đăng ký mới";
    } else if (item.action === "profile_update") {
      span.className = "tag tag-edit";
      span.textContent = "✏️ Cập nhật hồ sơ";
    } else {
      span.className = "tag tag-login";
      span.textContent = "🔑 Đăng nhập";
    }
    tdAct.appendChild(span);

    const tdPerson = document.createElement("td");
    const nEl = document.createElement("strong");
    nEl.textContent = item.fullName || "(Chưa rõ tên)";
    const eEl = document.createElement("span");
    eEl.className = "cell-sub";
    eEl.textContent = `${item.email || "--"} (${item.role === "admin" ? "Quản trị" : "Người dân"})`;
    tdPerson.append(nEl, eEl);

    const tdContact = document.createElement("td");
    tdContact.style.whiteSpace = "normal";
    tdContact.style.maxWidth = "250px";
    const pEl = document.createElement("div");
    pEl.textContent = item.phone ? `📞 ${item.phone}` : "--";
    const aEl = document.createElement("span");
    aEl.className = "cell-sub";
    aEl.textContent = item.address ? `📍 ${item.address}` : "Chưa cập nhật nơi ở";
    tdContact.append(pEl, aEl);

    const tdDev = document.createElement("td");
    tdDev.textContent = item.device || "--";

    tr.append(tdTime, tdAct, tdPerson, tdContact, tdDev);
    els.authLogsTbody.appendChild(tr);
  });
}

function attachCurrentUserProfileListener(user) {
  userProfileUnsubscribe?.();
  userProfileUnsubscribe = null;
  currentUserProfile = null;
  if (!db || !user) return;
  userProfileUnsubscribe = onValue(
    ref(db, `users/${user.uid}`),
    (snap) => {
      const val = snap.val();
      if (val && typeof val === "object") {
        currentUserProfile = val;
        updateSignedInHeader();
      }
    },
    (err) => console.warn("Không đọc được /users/$uid:", err?.code || err)
  );
}

function attachAdminUsersListeners() {
  if (!db || !requireAdmin("attachAdminUsersListeners")) return;
  usersUnsubscribe?.();
  authLogsUnsubscribe?.();
  showUsersNotice("");

  usersUnsubscribe = onValue(
    ref(db, "users"),
    (snap) => {
      if (!isCurrentUserAdmin) return;
      const val = snap.val() || {};
      adminUsersCache = Object.entries(val)
        .filter(([, v]) => v && typeof v === "object")
        .map(([uid, v]) => ({ uid, ...v }))
        .sort((a, b) => String(b.lastLoginAt || b.createdAt || "").localeCompare(String(a.lastLoginAt || a.createdAt || "")));
      updateUsersStatsAndBadge();
      renderAdminUsersTable(els.inputSearchUsers?.value || "");
    },
    (err) => {
      console.warn("Lỗi đọc /users:", err);
      showUsersNotice("⚠️ Firebase RTDB chưa cấp quyền đọc nhánh /users cho Admin — hãy cập nhật Firebase Rules theo hướng dẫn.");
    }
  );

  authLogsUnsubscribe = onValue(
    ref(db, "auth_logs"),
    (snap) => {
      if (!isCurrentUserAdmin) return;
      const val = snap.val() || {};
      adminAuthLogsCache = Object.entries(val)
        .filter(([, v]) => v && typeof v === "object")
        .map(([id, v]) => ({ id, ...v }))
        .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))
        .slice(0, 200);
      updateUsersStatsAndBadge();
      renderAdminAuthLogsTable(els.inputSearchUsers?.value || "");
    },
    (err) => {
      console.warn("Lỗi đọc /auth_logs:", err);
      showUsersNotice("⚠️ Firebase RTDB chưa cấp quyền đọc nhánh /auth_logs cho Admin — hãy cập nhật Firebase Rules theo hướng dẫn.");
    }
  );
}

function applyRoleUI(user) {
  const wasAdmin = isCurrentUserAdmin;
  currentUser = user;
  isCurrentUserAdmin = Boolean(user && isAdminEmail(user.email));
  document.body.classList.toggle("is-signed-in", Boolean(user));
  document.body.classList.toggle("role-admin", isCurrentUserAdmin);
  document.body.classList.toggle("role-user", !isCurrentUserAdmin);
  els.userEmailBadge.textContent = isCurrentUserAdmin ? user.email : "";

  if (user) {
    if (els.authOverlay.open) els.authOverlay.close();
    attachCurrentUserProfileListener(user);
  } else {
    userProfileUnsubscribe?.();
    userProfileUnsubscribe = null;
    currentUserProfile = null;
    els.profileModal?.classList.remove("open");
  }
  updateSignedInHeader();

  if (isCurrentUserAdmin) {
    attachSosListListener();
    attachAdminUsersListeners();
  } else {
    if (wasAdmin) {
      haltAutoControlsOnExit(true);
      if (demoMode) stopDemoMode();
      stopCamera();
      manualLandslideAlert = false;
      els.btnTriggerLandslide.textContent = "⚠️ KÍCH HOẠT CẢNH BÁO SẠT LỞ";
      els.btnTriggerLandslide.className = "btn-danger admin-only";
      els.camUrl.value = "";
      els.chkAiParallel.checked = false;
      if (adminRoute) {
        if (routePolyline) map.removeLayer(routePolyline);
        routePolyline = null;
        if (lastUserPos) {
          updateUserPositionMarker(lastUserPos.lat, lastUserPos.lng, lastUserPos.accuracy, true);
        } else if (userMarker) {
          map.removeLayer(userMarker);
          userMarker = null;
        }
        map.setView(STATION_COORDS, 15);
        els.mapRouteInfo.classList.remove("warn-far");
        els.mapRouteInfo.textContent = stationInfo;
        els.sosRouteSummary.textContent = "";
        adminRoute = false;
        evacuationActive = false;
        routeVersion++;
      }
    }
    els.sosListModal.classList.remove("open");
    els.sosListTbody.replaceChildren();
    sosUnsubscribe?.();
    sosUnsubscribe = null;

    els.usersModal?.classList.remove("open");
    els.usersListTbody?.replaceChildren();
    els.authLogsTbody?.replaceChildren();
    adminUsersCache = [];
    adminAuthLogsCache = [];
    updateUsersStatsAndBadge();
    usersUnsubscribe?.();
    usersUnsubscribe = null;
    authLogsUnsubscribe?.();
    authLogsUnsubscribe = null;
  }

  if (wasAdmin !== isCurrentUserAdmin) {
    // Firebase hủy listener bị từ chối khi chưa đăng nhập; đăng ký lại khi quyền thay đổi
    telemetryStops.splice(0).forEach((stop) => stop());
    telemetryBound = false;
    clearTimeout(espWatchdogTimer);
    espOnline = hasFreshTelemetry = initialTsLoaded = initialRobotMsLoaded = initialHbLoaded = false;
    Object.assign(liveState, emptyState);
    readings.clear();
    stationStream = "";
    tunnelStream = "";
    cloudCamFrame = "";
    cloudCamLastTs = null;
    cloudCamLastRecvMs = 0;
    setEspStatus(false, "ESP32 · Đang chờ");
    attachTelemetryListeners();
    describeCamera();
  }
  requestAnimationFrame(() => { map?.invalidateSize(); sensorChart?.resize(); });
}

if (els.tabAuthLogin) els.tabAuthLogin.addEventListener("click", () => setAuthModalMode("login"));
if (els.tabAuthRegister) els.tabAuthRegister.addEventListener("click", () => setAuthModalMode("register"));

els.btnAdminLogin.addEventListener("click", () => {
  clearAuthFormInputs();
  setAuthModalMode("login");
  els.authError.textContent = auth ? "" : "Đang chờ kết nối dịch vụ xác thực Firebase.";
  els.authOverlay.showModal();
});
els.btnCloseAuth.addEventListener("click", () => els.authOverlay.close());
els.authOverlay.addEventListener("close", () => {
  if (els.authOverlay.open) return;
  clearAuthFormInputs();
  setAuthModalMode("login");
});
els.authOverlay.addEventListener("cancel", (e) => {
  if (els.btnLogin.disabled) e.preventDefault();
});

els.authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!auth) {
    els.authError.textContent = "Chưa kết nối Firebase. Hãy kiểm tra mạng.";
    return;
  }
  if (els.btnLogin.disabled) return;

  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;

  if (authModalMode === "register") {
    const fullName = String(els.authFullname?.value || "").trim();
    const phone = normalizePhoneDisplay(els.authPhone?.value || "");
    const householdNote = String(els.authHousehold?.value || "").trim();
    const address = String(els.authAddress?.value || "").trim();
    const confirmPw = els.authPasswordConfirm?.value || "";

    if (fullName.length < 2) {
      els.authError.textContent = "Vui lòng nhập họ và tên đầy đủ (tối thiểu 2 ký tự).";
      return;
    }
    if (!validatePhoneVi(phone)) {
      els.authError.textContent = "Số điện thoại chưa đúng định dạng Việt Nam (VD: 0912345678).";
      return;
    }
    if (address.length < 4) {
      els.authError.textContent = "Vui lòng nhập nơi ở / địa chỉ chi tiết để hỗ trợ cứu hộ.";
      return;
    }
    if (password.length < 6) {
      els.authError.textContent = "Mật khẩu phải có ít nhất 6 ký tự.";
      return;
    }
    if (password !== confirmPw) {
      els.authError.textContent = "Mật khẩu nhập lại chưa khớp!";
      return;
    }
    if (isAdminEmail(email)) {
      els.authError.textContent = "Email quản trị không dùng để đăng ký mới tại đây.";
      return;
    }

    els.btnLogin.disabled = els.btnCloseAuth.disabled = true;
    els.authError.textContent = "";
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      try {
        await updateProfile(cred.user, { displayName: fullName });
      } catch (_) {}
      skipNextLoginLog = true;
      const profile = await saveUserProfileOnAuth(
        cred.user,
        { fullName, phone, householdNote, address },
        true
      );
      await logAuthActivity(cred.user, profile, "register");
      if (els.authOverlay.open) els.authOverlay.close();
      showPopup(`✅ Đăng ký thành công! Chào mừng ${fullName} đến với PWA-LINK.`);
    } catch (err) {
      els.authError.textContent = formatAuthError(err);
    } finally {
      els.btnLogin.disabled = els.btnCloseAuth.disabled = false;
    }
    return;
  }

  els.btnLogin.disabled = els.btnCloseAuth.disabled = true;
  els.authError.textContent = "";
  try {
    const result = await signInWithEmailAndPassword(auth, email, password);
    const profile = await saveUserProfileOnAuth(result.user, null, false);
    if (!skipNextLoginLog) {
      await logAuthActivity(result.user, profile, "login");
    }
    skipNextLoginLog = false;
    if (els.authOverlay.open) els.authOverlay.close();
    const helloName = isAdminEmail(result.user.email)
      ? "👑 Đã đăng nhập Quản trị viên!"
      : `✅ Chào mừng ${profile?.fullName || result.user.displayName || result.user.email}!`;
    showPopup(helloName);
  } catch (err) {
    els.authError.textContent = formatAuthError(err);
  } finally {
    els.btnLogin.disabled = els.btnCloseAuth.disabled = false;
  }
});

if (els.btnEditProfile) {
  els.btnEditProfile.addEventListener("click", () => {
    if (!currentUser) return;
    if (els.profileEmailDisplay) {
      els.profileEmailDisplay.textContent = `Tài khoản: ${currentUser.email} (${isCurrentUserAdmin ? "Quản trị viên" : "Người dân"})`;
    }
    if (els.profileFullname) els.profileFullname.value = currentUserProfile?.fullName || currentUser.displayName || "";
    if (els.profilePhone) els.profilePhone.value = currentUserProfile?.phone || "";
    if (els.profileHousehold) els.profileHousehold.value = currentUserProfile?.householdNote || "";
    if (els.profileAddress) els.profileAddress.value = currentUserProfile?.address || "";
    if (els.profileStatus) els.profileStatus.textContent = "";
    els.profileModal?.classList.add("open");
  });
}
if (els.btnCloseProfile) {
  els.btnCloseProfile.addEventListener("click", () => els.profileModal?.classList.remove("open"));
}
if (els.profileForm) {
  els.profileForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser || !db) return;
    const fullName = String(els.profileFullname?.value || "").trim();
    const phone = normalizePhoneDisplay(els.profilePhone?.value || "");
    const householdNote = String(els.profileHousehold?.value || "").trim();
    const address = String(els.profileAddress?.value || "").trim();

    if (fullName.length < 2) {
      if (els.profileStatus) els.profileStatus.textContent = "⚠️ Họ tên phải có ít nhất 2 ký tự.";
      return;
    }
    if (!validatePhoneVi(phone)) {
      if (els.profileStatus) els.profileStatus.textContent = "⚠️ Số điện thoại không đúng định dạng Việt Nam.";
      return;
    }
    if (address.length < 4) {
      if (els.profileStatus) els.profileStatus.textContent = "⚠️ Vui lòng nhập nơi ở chi tiết.";
      return;
    }

    if (els.btnSaveProfile) els.btnSaveProfile.disabled = true;
    try {
      try {
        await updateProfile(currentUser, { displayName: fullName });
      } catch (_) {}
      const nowIso = new Date().toISOString();
      const nowVi = new Date().toLocaleString("vi-VN");
      const updated = {
        ...(currentUserProfile || {}),
        uid: currentUser.uid,
        email: currentUser.email || "",
        role: isCurrentUserAdmin ? "admin" : "citizen",
        fullName,
        phone,
        householdNote,
        address,
        createdAt: currentUserProfile?.createdAt || nowIso,
        createdAtLocal: currentUserProfile?.createdAtLocal || nowVi,
        lastLoginAt: currentUserProfile?.lastLoginAt || nowIso,
        lastLoginLocal: currentUserProfile?.lastLoginLocal || nowVi,
        updatedAtLocal: nowVi
      };
      await update(ref(db, `users/${currentUser.uid}`), updated);
      currentUserProfile = updated;
      updateSignedInHeader();
      await logAuthActivity(currentUser, updated, "profile_update");
      if (els.profileStatus) els.profileStatus.textContent = "✅ Đã lưu thông tin nơi ở & liên hệ!";
      setTimeout(() => els.profileModal?.classList.remove("open"), 700);
    } catch (err) {
      console.error("Cập nhật hồ sơ lỗi:", err);
      if (els.profileStatus) els.profileStatus.textContent = "⚠️ Chưa lưu được vào Firebase (kiểm tra mạng hoặc Rules).";
    } finally {
      if (els.btnSaveProfile) els.btnSaveProfile.disabled = false;
    }
  });
}

if (els.btnViewUsers) {
  els.btnViewUsers.addEventListener("click", () => {
    if (!requireAdmin("viewUsersModal")) return;
    els.usersModal?.classList.add("open");
  });
}
if (els.btnCloseUsers) {
  els.btnCloseUsers.addEventListener("click", () => els.usersModal?.classList.remove("open"));
}
if (els.tabAdminUsers && els.tabAdminAuthlogs) {
  const switchAdminUsersTab = (showLogs) => {
    els.tabAdminUsers.classList.toggle("active", !showLogs);
    els.tabAdminAuthlogs.classList.toggle("active", showLogs);
    if (els.panelAdminUsers) els.panelAdminUsers.hidden = showLogs;
    if (els.panelAdminAuthlogs) els.panelAdminAuthlogs.hidden = !showLogs;
  };
  els.tabAdminUsers.addEventListener("click", () => switchAdminUsersTab(false));
  els.tabAdminAuthlogs.addEventListener("click", () => switchAdminUsersTab(true));
}
if (els.inputSearchUsers) {
  els.inputSearchUsers.addEventListener("input", () => {
    renderAdminUsersTable(els.inputSearchUsers.value);
    renderAdminAuthLogsTable(els.inputSearchUsers.value);
  });
}
if (els.usersListTbody) {
  els.usersListTbody.addEventListener("click", (e) => {
    if (!requireAdmin("deleteUserProfile")) return;
    const uid = e.target.getAttribute("data-del-user");
    if (!uid || !db) return;
    if (!confirm("Xóa hồ sơ người dùng này khỏi danh sách quản lý?")) return;
    remove(ref(db, `users/${uid}`)).catch((err) => console.error("Xóa hồ sơ lỗi:", err));
  });
}
if (els.btnExportUsersCsv) {
  els.btnExportUsersCsv.addEventListener("click", () => {
    if (!requireAdmin("exportUsersCsv")) return;
    if (adminUsersCache.length === 0) return alert("Chưa có dữ liệu người dùng để xuất!");
    const csvEscape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = "Ho_ten,So_dien_thoai,Noi_o,Ghi_chu_ho,Email,Vai_tro,Ngay_dang_ky,Dang_nhap_cuoi,So_lan_DN\n";
    const rows = adminUsersCache.map((u) => [
      u.fullName || "",
      u.phone || "",
      u.address || "",
      u.householdNote || "",
      u.email || "",
      u.role === "admin" ? "Quan tri" : "Nguoi dan",
      u.createdAtLocal || "",
      u.lastLoginLocal || "",
      u.loginCount || 1
    ].map(csvEscape).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `danh_sach_nguoi_dung_PWA_LINK_${Date.now()}.csv`;
    link.click();
  });
}

els.btnLogout.addEventListener("click", async () => {
  if (!currentUser) return;
  const wasAdmin = isCurrentUserAdmin;
  els.btnLogout.disabled = true;
  try {
    // Nếu là Admin, gửi lệnh dừng robot trước khi kết thúc phiên
    const halt = wasAdmin ? haltAutoControlsOnExit(true) : Promise.resolve();
    applyRoleUI(null);
    await Promise.race([halt, new Promise((resolve) => setTimeout(resolve, 1500))]);
    await signOut(auth);
    showPopup("👋 Đã đăng xuất khỏi tài khoản.");
  } catch (err) {
    showPopup("Không thể kết thúc phiên. Vui lòng tải lại trang.");
    console.error(err);
  } finally {
    els.btnLogout.disabled = false;
  }
});

async function initFirebase() {
  initMap();
  if (!sensorChart) els.chartWait.textContent = "Không tải được biểu đồ. Hãy kiểm tra mạng.";
  resetCardsToStandby("Đang chờ dữ liệu từ trạm");
  try {
    const base = "https://www.gstatic.com/firebasejs/10.12.2/";
    const [{ initializeApp }, database, authentication] = await Promise.all([
      import(base + "firebase-app.js"),
      import(base + "firebase-database.js"),
      import(base + "firebase-auth.js")
    ]);
    const app = initializeApp(firebaseConfig);
    ({ ref, onValue, set, push, remove, get, update } = database);
    db = database.getDatabase(app);
    ({ signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut } = authentication);

    // Giữ phiên đăng nhập Admin ổn định qua F5 / chuyển tab (chỉ về Khách khi bấm Đăng xuất)
    auth = authentication.initializeAuth(app, {
      persistence: [
        authentication.browserLocalPersistence,
        authentication.browserSessionPersistence,
        authentication.inMemoryPersistence
      ]
    });

    els.authError.textContent = "";
    authentication.onAuthStateChanged(auth, applyRoleUI);
    onValue(ref(db, ".info/connected"), (snap) => {
      const wasOnline = firebaseOnline;
      firebaseOnline = snap.val() === true;
      updateConnection();
      updateCtrlHardwareStatus();
      if (wasOnline && !firebaseOnline) {
        releaseAllDriveInputsAndStop("mất kết nối Firebase");
      }
    });
    attachTelemetryListeners();
  } catch (err) {
    console.error("Lỗi khởi tạo Firebase", err);
    setConnectionBadge("offline", "Firebase · Mất kết nối");
    els.authError.textContent = "Chưa kết nối Firebase. Hãy kiểm tra mạng và tải lại trang.";
    setOverview("wait", "Chưa kết nối được với Firebase. Hãy kiểm tra mạng và tải lại trang.");
  }
}

function updateConnection() {
  if (demoMode) return;
  if (readDenied) setConnectionBadge("offline", "Firebase · Thiếu quyền đọc");
  else if (firebaseOnline) setConnectionBadge("online", "Firebase · Đã kết nối");
  else setConnectionBadge("offline", "Firebase · Mất kết nối");
}

function setConnectionBadge(type, text) {
  els.connBadge.className = `pill pill-${type}`;
  els.connBadge.textContent = text;
}

// ===================== 6. GỬI LỆNH ĐIỀU KHIỂN 2 CHIỀU + TỰ ĐỘNG + AN TOÀN (CHỈ ADMIN) =====================
const ALLOWED_SCRIPT_CMDS = new Set(["F", "B", "L", "R", "S", "A", "M", "Z", "X", "T"]);
const BUZZER_CMD_COOLDOWN_MS = 4000;
let autoPatrolActive = false;
let scriptRunning = false;
let scriptRunToken = 0;
let scriptStepTimer = null;
let scriptStepResolve = null;

let lastCmdSentTs = 0;
let lastRobotDataRecvMs = 0;
let lastCmdAckTimeStr = "";
let lastBuzzerCmd = null;
let lastBuzzerCmdMs = 0;
let lastOfflineWarnMs = 0;

const activeDrivePointers = new Map();
const activeDriveKeys = new Set();
let activeManualMoveCmd = null;

function setCmdFeedback(text, tone = "") {
  if (!els.cmdFeedbackStatus) return;
  els.cmdFeedbackStatus.textContent = text;
  els.cmdFeedbackStatus.className = tone ? `cmd-feedback ${tone}` : "cmd-feedback";
}

function updateCtrlModeBadge(modeLabel) {
  if (els.ctrlModeBadge) {
    els.ctrlModeBadge.textContent = modeLabel;
  }
}

function updateCtrlHardwareStatus() {
  if (!els.ctrlUartStatus) return;
  if (demoMode) {
    els.ctrlUartStatus.textContent = "⚡ Mô phỏng";
  } else if (!espOnline) {
    els.ctrlUartStatus.textContent = "🔴 Chờ kết nối ESP32";
  } else if (lastUartOk === false) {
    els.ctrlUartStatus.textContent = "🟠 Chờ UNO UART";
  } else if (lastCmdSentTs > 0 && lastRobotDataRecvMs >= lastCmdSentTs) {
    els.ctrlUartStatus.textContent = `🟢 Đã nhận lệnh (${lastCmdAckTimeStr})`;
  } else if (lastUartOk === true || hasFreshTelemetry) {
    els.ctrlUartStatus.textContent = "🟢 UART sẵn sàng";
  } else {
    els.ctrlUartStatus.textContent = "🟡 Đang kiểm tra UNO...";
  }
}

function updateAutoPatrolUI() {
  if (els.btnAutoPatrol) {
    els.btnAutoPatrol.textContent = autoPatrolActive ? "🛑 Tắt Tự động tuần tra" : "🚁 Tự động tuần tra";
    els.btnAutoPatrol.className = autoPatrolActive ? "btn-danger admin-only" : "btn-primary admin-only";
  }
  if (els.autoPatrolStatus) {
    els.autoPatrolStatus.textContent = autoPatrolActive
      ? "🚁 Đang ở chế độ AUTO — Tự động tuần tra né vật cản"
      : (activeManualMoveCmd ? "🕹️ Đang ở chế độ MANUAL — Đang chạy" : "Chế độ điều khiển: MANUAL / DỪNG");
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
  if (scriptStepResolve) {
    const res = scriptStepResolve;
    scriptStepResolve = null;
    res(false);
  }
  scriptRunning = false;
  if (els.btnScriptStart) els.btnScriptStart.disabled = false;
  if (els.btnScriptStop) els.btnScriptStop.disabled = true;
  if (statusMsg && els.autoScriptStatus) {
    els.autoScriptStatus.textContent = statusMsg;
  }
}

async function haltAutoControlsOnExit(wasAdmin) {
  const wasMoving = activeDrivePointers.size > 0 || activeDriveKeys.size > 0 || Boolean(activeManualMoveCmd);
  const hadAuto = scriptRunning || autoPatrolActive;
  activeDrivePointers.clear();
  activeDriveKeys.clear();
  activeManualMoveCmd = null;
  document.querySelectorAll(".dpad button").forEach((b) => b.classList.remove("active-cmd"));

  stopAutoScript("Sẵn sàng — nhập chuỗi lệnh rồi bấm ▶ Bắt đầu");
  autoPatrolActive = false;
  updateAutoPatrolUI();
  updateCtrlModeBadge("DỪNG");
  if (els.lastCmd) els.lastCmd.textContent = "S";
  if (els.valMode) els.valMode.textContent = "Thủ công";
  if (els.valMoving) els.valMoving.textContent = "Đang dừng";

  if ((hadAuto || wasMoving) && wasAdmin && db && !demoMode && firebaseOnline) {
    cmdSeq++;
    const sentTs = Date.now();
    try {
      await set(ref(db, "robot_control"), { cmd: "S", seq: cmdSeq, ts: sentTs });
      lastCmdSentTs = sentTs;
      if (els.lastCmdSeq) els.lastCmdSeq.textContent = `#${cmdSeq}`;
      if (els.lastCmdTime) els.lastCmdTime.textContent = new Date(sentTs).toLocaleTimeString("vi-VN");
    } catch (e) {
      console.error("Gửi lệnh S khi thoát lỗi:", e);
    }
  }
}

function interruptAutoOnManualInput(sourceLabel) {
  if (!scriptRunning && !autoPatrolActive) return false;
  if (scriptRunning) {
    stopAutoScript(`🛑 Đã dừng kịch bản do ${sourceLabel} — đã gửi lệnh S.`);
  }
  if (autoPatrolActive) {
    autoPatrolActive = false;
    updateAutoPatrolUI();
  }
  updateCtrlModeBadge("DỪNG");
  sendCommand("S");
  return true;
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
    scriptStepResolve = resolve;
    scriptStepTimer = setTimeout(() => {
      scriptStepTimer = null;
      if (scriptStepResolve === resolve) scriptStepResolve = null;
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
    const okSend = await sendCommand(step.cmd, { force: step.cmd === "Z" || step.cmd === "X" });
    if (myToken !== scriptRunToken || !isCurrentUserAdmin) return;
    if (!okSend && !demoMode) {
      stopAutoScript(`❌ Dừng kịch bản ở bước ${idx + 1}/${total} vì mất kết nối Firebase.`);
      return;
    }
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
  if (els.valMode) els.valMode.textContent = "Thủ công";
  if (els.valMoving) els.valMoving.textContent = "Đang dừng";
  if (els.autoScriptStatus) {
    els.autoScriptStatus.textContent = `✅ Hoàn tất kịch bản (${total}/${total} bước) — đã tự gửi lệnh S (Dừng).`;
  }
}

async function sendCommand(cmd, opts = {}) {
  if (!requireAdmin("sendCommand")) return false;

  // Chống gửi lặp liên tục lệnh còi Z / X (cho phép chuyển trạng thái Z <-> X ngay, chỉ chặn gửi trùng lặp)
  if ((cmd === "Z" || cmd === "X") && !opts.force) {
    if (lastBuzzerCmd === cmd) {
      return false;
    }
  }

  // Không giả vờ thành công khi Firebase offline hoặc chưa khởi tạo
  if (!demoMode && (!db || !firebaseOnline)) {
    document.querySelectorAll(".dpad button").forEach((b) => b.classList.remove("active-cmd"));
    setCmdFeedback(`❌ Chưa gửi được lệnh ${cmd} — Firebase đang mất kết nối!`, "cmd-err");
    updateCtrlHardwareStatus();
    if (Date.now() - lastOfflineWarnMs > 3000) {
      lastOfflineWarnMs = Date.now();
      showPopup(`❌ Firebase đang mất kết nối — không thể gửi lệnh ${cmd} xuống robot!`);
    }
    return false;
  }

  cmdSeq++;
  const sentTs = Date.now();
  const sentTimeStr = new Date(sentTs).toLocaleTimeString("vi-VN");

  const applySuccessUi = () => {
    els.lastCmd.textContent = cmd;
    if (els.lastCmdSeq) els.lastCmdSeq.textContent = `#${cmdSeq}`;
    if (els.lastCmdTime) els.lastCmdTime.textContent = sentTimeStr;
    lastCmdSentTs = sentTs;
    if (cmd === "Z" || cmd === "X") {
      lastBuzzerCmd = cmd;
      lastBuzzerCmdMs = sentTs;
    }

    document.querySelectorAll(".dpad button").forEach((b) => {
      b.classList.toggle("active-cmd", b.dataset.cmd === cmd);
    });

    if (cmd === "A") {
      if (els.valMode) els.valMode.textContent = "Tự hành";
      if (els.valMoving) els.valMoving.textContent = "Đang tuần tra";
      updateCtrlModeBadge("AUTO");
    } else if (cmd === "S") {
      if (els.valMode) els.valMode.textContent = "Thủ công";
      if (els.valMoving) els.valMoving.textContent = "Đang dừng";
      updateCtrlModeBadge("DỪNG");
    } else if (cmd === "M") {
      if (els.valMode) els.valMode.textContent = "Thủ công";
      if (els.valMoving) els.valMoving.textContent = "Đang dừng";
      updateCtrlModeBadge("MANUAL");
    } else if (cmd === "F" || cmd === "B" || cmd === "L" || cmd === "R") {
      if (els.valMode) els.valMode.textContent = "Thủ công";
      if (els.valMoving) els.valMoving.textContent = "Đang chạy";
      updateCtrlModeBadge("MANUAL");
    }
  };

  if (demoMode) {
    applySuccessUi();
    setCmdFeedback(`⚡ Mô phỏng lệnh ${cmd} (#${cmdSeq} • ${sentTimeStr})`, "cmd-ok");
    updateCtrlHardwareStatus();
    return true;
  }

  setCmdFeedback(`⏳ Đang gửi lệnh ${cmd} (#${cmdSeq})...`, "");
  try {
    await set(ref(db, "robot_control"), { cmd, seq: cmdSeq, ts: sentTs });
    applySuccessUi();
    setCmdFeedback(`✅ Đã gửi ${cmd} (#${cmdSeq} • ${sentTimeStr})`, "cmd-ok");
    updateCtrlHardwareStatus();
    return true;
  } catch (e) {
    console.error("Gửi lệnh thất bại:", e);
    document.querySelectorAll(".dpad button").forEach((b) => b.classList.remove("active-cmd"));
    setCmdFeedback(`❌ Gửi lệnh ${cmd} thất bại (${e?.code || "lỗi mạng / Rules"})!`, "cmd-err");
    showPopup(`❌ Gửi lệnh ${cmd} thất bại! Kiểm tra mạng hoặc Firebase Rules.`);
    return false;
  }
}

function getNextHeldDriveCmd() {
  if (activeDrivePointers.size > 0) return Array.from(activeDrivePointers.values()).at(-1);
  if (activeDriveKeys.size > 0) return Array.from(activeDriveKeys).at(-1);
  return null;
}

function releaseAllDriveInputsAndStop(reason, forceSendStop = false) {
  const wasMoving = activeDrivePointers.size > 0 || activeDriveKeys.size > 0 || Boolean(activeManualMoveCmd);
  activeDrivePointers.clear();
  activeDriveKeys.clear();
  activeManualMoveCmd = null;
  document.querySelectorAll(".dpad button").forEach((b) => b.classList.remove("active-cmd"));
  if (!isCurrentUserAdmin) return;
  if (wasMoving || forceSendStop) {
    updateCtrlModeBadge("DỪNG");
    updateAutoPatrolUI();
    sendCommand("S");
    if (reason && (demoMode || (db && firebaseOnline))) {
      setCmdFeedback(`🛑 An toàn (${reason}) — đã gửi lệnh DỪNG (S).`, "cmd-ok");
    }
  }
}

// Gắn sự kiện nút D-Pad đa điểm (nhấn giữ chạy, nhả ra chuyển hướng còn giữ hoặc tự STOP; tự ngắt AUTO/Kịch bản)
document.querySelectorAll(".dpad button[data-cmd]").forEach((btn) => {
  const cmd = btn.dataset.cmd;
  btn.addEventListener("contextmenu", (e) => e.preventDefault());

  if (cmd === "S") {
    btn.addEventListener("click", () => {
      if (!requireAdmin("stopButton")) return;
      activeDrivePointers.clear();
      activeDriveKeys.clear();
      activeManualMoveCmd = null;
      stopAutoScript("🛑 Đã dừng khẩn cấp — đã gửi lệnh S.");
      autoPatrolActive = false;
      updateAutoPatrolUI();
      sendCommand("S");
    });
    return;
  }

  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (!requireAdmin("dpadMove")) return;
    try { btn.setPointerCapture?.(e.pointerId); } catch (_) {}
    if (interruptAutoOnManualInput("nhấn nút điều hướng tay")) return;

    activeDrivePointers.set(e.pointerId, cmd);
    activeManualMoveCmd = cmd;
    updateAutoPatrolUI();
    sendCommand(cmd);
  });

  const handlePointerRelease = (e) => {
    if (!activeDrivePointers.has(e.pointerId)) return;
    activeDrivePointers.delete(e.pointerId);
    const nextCmd = getNextHeldDriveCmd();
    if (nextCmd) {
      activeManualMoveCmd = nextCmd;
      sendCommand(nextCmd);
    } else if (activeManualMoveCmd !== null) {
      activeManualMoveCmd = null;
      updateAutoPatrolUI();
      sendCommand("S");
    }
  };

  btn.addEventListener("pointerup", handlePointerRelease);
  btn.addEventListener("pointercancel", handlePointerRelease);
  btn.addEventListener("lostpointercapture", handlePointerRelease);
});

if (els.btnModeManual) {
  els.btnModeManual.addEventListener("click", () => {
    if (!requireAdmin("modeManual")) return;
    activeDrivePointers.clear();
    activeDriveKeys.clear();
    activeManualMoveCmd = null;
    if (scriptRunning) stopAutoScript("⏹ Đã dừng kịch bản — chuyển sang MANUAL.");
    autoPatrolActive = false;
    updateAutoPatrolUI();
    sendCommand("M");
  });
}
if (els.btnModeAuto) {
  els.btnModeAuto.addEventListener("click", () => {
    if (!requireAdmin("modeAuto")) return;
    activeDrivePointers.clear();
    activeDriveKeys.clear();
    activeManualMoveCmd = null;
    if (scriptRunning) stopAutoScript("⏹ Đã dừng kịch bản — bật chế độ AUTO.");
    autoPatrolActive = true;
    updateAutoPatrolUI();
    sendCommand("A");
  });
}
if (els.btnAutoPatrol) {
  els.btnAutoPatrol.addEventListener("click", () => {
    if (!requireAdmin("autoPatrol")) return;
    activeDrivePointers.clear();
    activeDriveKeys.clear();
    activeManualMoveCmd = null;
    if (scriptRunning) stopAutoScript("⏹ Đã dừng kịch bản để chuyển trạng thái tuần tra.");
    autoPatrolActive = !autoPatrolActive;
    updateAutoPatrolUI();
    sendCommand(autoPatrolActive ? "A" : "S");
  });
}
if (els.btnEmergencyStop) {
  els.btnEmergencyStop.addEventListener("click", () => {
    if (!requireAdmin("emergencyStop")) return;
    activeDrivePointers.clear();
    activeDriveKeys.clear();
    activeManualMoveCmd = null;
    stopAutoScript("🛑 Dừng khẩn cấp — đã gửi ngay lệnh S.");
    autoPatrolActive = false;
    updateAutoPatrolUI();
    updateCtrlModeBadge("DỪNG");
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
    updateCtrlModeBadge("DỪNG");
    sendCommand("S");
  });
}
document.getElementById("btn-mute-buzzer").addEventListener("click", () => sendCommand("T"));

// Điều khiển bằng bàn phím W/A/S/D hoặc mũi tên, Space để dừng (chặn khi User thường)
const keyMap = { w: "F", ArrowUp: "F", s: "B", ArrowDown: "B", a: "L", ArrowLeft: "L", d: "R", ArrowRight: "R", " ": "S" };
window.addEventListener("keydown", (e) => {
  if (!isCurrentUserAdmin) return;
  if (document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) return;
  const cmd = keyMap[e.key] || keyMap[e.key.toLowerCase()];
  if (!cmd || e.repeat) return;
  e.preventDefault();
  if (cmd === "S") {
    activeDrivePointers.clear();
    activeDriveKeys.clear();
    activeManualMoveCmd = null;
    stopAutoScript("🛑 Đã dừng khẩn cấp — đã gửi lệnh S.");
    autoPatrolActive = false;
    updateAutoPatrolUI();
    updateCtrlModeBadge("DỪNG");
    sendCommand("S");
    return;
  }
  if (interruptAutoOnManualInput("nhấn phím điều hướng")) return;
  activeDriveKeys.add(cmd);
  activeManualMoveCmd = cmd;
  updateAutoPatrolUI();
  sendCommand(cmd);
});
window.addEventListener("keyup", (e) => {
  if (!isCurrentUserAdmin) return;
  if (document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) return;
  const cmd = keyMap[e.key] || keyMap[e.key.toLowerCase()];
  if (!cmd || cmd === "S") return;
  activeDriveKeys.delete(cmd);
  const nextCmd = getNextHeldDriveCmd();
  if (nextCmd) {
    activeManualMoveCmd = nextCmd;
    sendCommand(nextCmd);
  } else if (activeManualMoveCmd !== null) {
    activeManualMoveCmd = null;
    updateAutoPatrolUI();
    sendCommand("S");
  }
});

// Chống kẹt nút: mất tiêu điểm, ẩn tab, rời trang hoặc rớt mạng đều dừng giữ nút và gửi S
window.addEventListener("blur", () => releaseAllDriveInputsAndStop("mất tiêu điểm"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) releaseAllDriveInputsAndStop("ẩn tab");
});
window.addEventListener("pagehide", () => releaseAllDriveInputsAndStop("rời trang"));
window.addEventListener("offline", () => {
  releaseAllDriveInputsAndStop("mất mạng");
  if (isCurrentUserAdmin) {
    setCmdFeedback("❌ Mất kết nối mạng — đã hủy giữ nút điều khiển!", "cmd-err");
  }
});

// ===================== 7. CHẾ ĐỘ MÔ PHỎNG DEMO & XUẤT CSV (CHỈ ADMIN) =====================
function startDemoMode() {
  if (!requireAdmin("startDemoMode")) return;
  resetAlertSpamState();
  demoMode = true;
  els.btnToggleDemo.textContent = "⏹️ Tắt Mô phỏng";
  setConnectionBadge("demo", "Dữ liệu mô phỏng");
  els.espStatusBadge.className = "pill pill-demo";
  els.espStatusBadge.textContent = "ESP32 · Mô phỏng";
  updateCtrlHardwareStatus();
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
  resetAlertSpamState();
  clearInterval(demoTimer);
  els.btnToggleDemo.textContent = "⚡ Bật Mô phỏng";
  updateConnection();
  setEspStatus(espOnline);
  if (espOnline && !hasFreshTelemetry) {
    resetCardsToStandby("Đang chờ dữ liệu từ Arduino UNO");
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
  alertSpamState.lastLogMs = 0;
  alertSpamState.lastLogSignature = "";
});

// Xuất CSV số liệu thực nghiệm (rất hữu ích khi viết báo cáo KHKT!)
els.btnExportCsv.addEventListener("click", () => {
  if (!requireAdmin("exportCsv")) return;
  if (experimentLogs.length === 0) return alert("Chưa có dữ liệu đo để xuất!");
  const header = "Thoi_gian,Do_am_dat_pct,Rung_chan_ms2,Muc_nuoc,Khoang_cach_cm,Chi_so_rui_ro_100,Trang_thai\n";
  const rows = experimentLogs.map((r) => `${r.time},${r.soil},${r.accel},${r.water},${r.dist},${r.riskScore ?? ""},${r.statusVi || toViStatus(r.status)}`).join("\n");
  const blob = new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `so_lieu_thuc_nghiem_PWA_LINK_${Date.now()}.csv`;
  link.click();
});

// ===================== 8. ESP32-CAM & AI KÉP (COCO-SSD NGƯỜI + TEACHABLE MACHINE SẠT LỞ) =====================
let cocoModel = null;
let tmModel = null;
let loadedTmUrl = "";
let cocoRunning = false;
let tmRunning = false;
let cocoLoading = false;
let tmLoading = false;
let aiLoopActive = false;
let aiParallelTurn = 0;
let lastDetectedPersons = [];
let lastHazardBox = null;
let lastCocoStatusPart = "";
let lastTmStatusPart = "";
let lastPersonInDanger = false;
let activeMediaSource = null; // img (ESP32-CAM) hoặc video (Webcam)

let lastPersonSeenMs = 0;
let lastHazardSeenMs = 0;
let cocoAlertWasPushed = false;
let tmHazardAlertPushed = false;
let personHitStreak = 0;
let hazardHitStreak = 0;
let lastTmHazardType = "";
let tmFusionPending = false;
let tmFusionSuspectNote = "";

const AI_CONFIRM_FRAMES = 2;
const TM_SAFE_MARGIN = 0.20;
const AI_CLEAR_HOLD_MS = 3200;
const PERSON_SCORE_THRESHOLD = 0.55;
const TM_URL_STORAGE_KEY = "pwa_link_tm_url";
const DEFAULT_TM_URL = "https://teachablemachine.withgoogle.com/models/aMN-mNLBs/";
const TM_THRESHOLD_STORAGE_KEY = "pwa_link_tm_threshold";
let tmHazardThreshold = 0.70;

function clampTmThresholdPct(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return 70;
  return Math.min(85, Math.max(60, Math.round(n)));
}

function setTmModelState(label, tone = "idle") {
  if (!els.tmModelStateBadge) return;
  els.tmModelStateBadge.textContent = label;
  els.tmModelStateBadge.classList.remove("ok", "warn", "bad");
  if (tone === "ready") els.tmModelStateBadge.classList.add("ok");
  else if (tone === "loading") els.tmModelStateBadge.classList.add("warn");
  else if (tone === "error") els.tmModelStateBadge.classList.add("bad");
}

function summarizeTmPredictions(preds) {
  const scores = { an_toan: 0, sat_lo: 0, ngap_nuoc: 0 };
  if (Array.isArray(preds)) {
    for (const item of preds) {
      const key = classifyTmLabel(item?.className);
      const prob = Number(item?.probability || 0);
      if (prob > (scores[key] || 0)) scores[key] = prob;
    }
  }
  return scores;
}

function renderTmClassProbs(scores) {
  if (!els.tmClassProbs) return;
  if (!scores) {
    els.tmClassProbs.textContent = "An toàn --% | Sạt lở --% | Ngập nước --%";
    return;
  }
  const a = Math.round((scores.an_toan || 0) * 100);
  const s = Math.round((scores.sat_lo || 0) * 100);
  const n = Math.round((scores.ngap_nuoc || 0) * 100);
  els.tmClassProbs.textContent = `An toàn ${a}% | Sạt lở ${s}% | Ngập nước ${n}%`;
}
const aiFrameCanvas = document.createElement("canvas");
const aiFrameCtx = aiFrameCanvas.getContext("2d", { willReadFrequently: true });

function isAnyAiRunning() {
  return cocoRunning || tmRunning;
}

function syncCameraFsButtons() {
  if (els.btnFsToggleCoco) {
    els.btnFsToggleCoco.textContent = cocoRunning ? "⏹️ Tắt AI Người" : "🧠 Bật AI Người";
    els.btnFsToggleCoco.className = cocoRunning ? "btn-danger" : "btn-success";
  }
  if (els.btnFsToggleTm) {
    els.btnFsToggleTm.textContent = tmRunning ? "⏹️ Tắt AI Sạt lở" : "🧠 Bật AI Sạt lở";
    els.btnFsToggleTm.className = tmRunning ? "btn-danger" : "btn-primary";
  }
}

function updateAiModeStatusLabel() {
  syncCameraFsButtons();
  if (!els.aiModelStatus) return;
  if (cocoRunning && tmRunning) {
    els.aiModelStatus.textContent = "Đang chạy SONG SONG: COCO-SSD (Người) + Teachable Machine (Sạt lở/Ngập)";
  } else if (cocoRunning) {
    els.aiModelStatus.textContent = "Chế độ 1: COCO-SSD nhận diện người (Tiếng Việt)";
  } else if (tmRunning) {
    els.aiModelStatus.textContent = "Chế độ 2: Teachable Machine (an toàn, sạt lở, ngập nước)";
  } else {
    els.aiModelStatus.textContent = "Chế độ kép: COCO-SSD (Người) & Teachable Machine (an toàn, sạt lở, ngập nước)";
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

function drawAiDetections(persons, hazardBox, srcW, srcH, personInDanger = false) {
  const layout = prepareAiOverlayCanvas(srcW, srcH);
  if (!layout) return;
  const { ctx2d, scale, offsetX, offsetY } = layout;

  if (hazardBox) {
    const fw = srcW * scale;
    const fh = srcH * scale;
    const isPending = Boolean(hazardBox.pending);
    ctx2d.lineWidth = 4;
    ctx2d.strokeStyle = isPending ? "#f59e0b" : "#ef4444";
    ctx2d.shadowColor = isPending ? "rgba(245, 158, 11, 0.85)" : "rgba(239, 68, 68, 0.9)";
    ctx2d.shadowBlur = 14;
    ctx2d.strokeRect(offsetX + 4, offsetY + 4, Math.max(20, fw - 8), Math.max(20, fh - 8));
    ctx2d.shadowBlur = 0;

    ctx2d.font = "bold 14px 'Segoe UI', sans-serif";
    const hW = ctx2d.measureText(hazardBox.label).width + 18;
    const hX = offsetX + 10;
    const hY = offsetY + 10;
    ctx2d.fillStyle = isPending ? "#b45309" : "#b91c1c";
    ctx2d.fillRect(hX, hY, hW, 26);
    ctx2d.fillStyle = "#ffffff";
    ctx2d.fillText(hazardBox.label, hX + 9, hY + 18);
  }

  if (persons && persons.length > 0) {
    ctx2d.lineWidth = 3;
    ctx2d.font = "bold 13px 'Segoe UI', sans-serif";
    const strokeCol = personInDanger ? "#ef4444" : "#38bdf8";
    const shadowCol = personInDanger ? "rgba(239, 68, 68, 0.85)" : "rgba(56, 189, 248, 0.75)";
    const fillCol = personInDanger ? "#dc2626" : "#0369a1";

    persons.forEach((p) => {
      const [bx, by, bw, bh] = p.bbox;
      const x = offsetX + bx * scale;
      const y = offsetY + by * scale;
      const w = bw * scale;
      const h = bh * scale;

      ctx2d.strokeStyle = strokeCol;
      ctx2d.shadowColor = shadowCol;
      ctx2d.shadowBlur = 10;
      ctx2d.strokeRect(x, y, w, h);
      ctx2d.shadowBlur = 0;

      const pct = Math.round(p.score * 100);
      const label = personInDanger ? `Người trong vùng nguy hiểm ${pct}%` : `Người (${pct}%) · An toàn`;
      const textW = ctx2d.measureText(label).width + 12;
      const labelY = Math.max(0, y - 22);
      ctx2d.fillStyle = fillCol;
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
    .replace(/đ/g, "d")
    .replace(/[\s-]+/g, "_");
  if (/sat_?lo|landslide|sut_?dat|da_?roi|nut_?dat|lo_?dat/.test(norm)) return "sat_lo";
  if (/ngap_?nuoc|ngap|lu_?lut|lu_?quet|\blu\b|flood|nuoc_?dang/.test(norm)) return "ngap_nuoc";
  return "an_toan";
}

function hasSensorOrWeatherCorroboration() {
  const wState = typeof latestWeatherState !== "undefined" ? latestWeatherState : null;
  const heavyRain = Boolean(wState && (Number(wState.rain24h || 0) >= 40 || Number(wState.rainNow || 0) >= 5));
  const vibConfirmed = (liveState.vib_ok !== false && typeof liveState.accel === "number" && liveState.accel >= 1.0)
    || liveState.vibrationStatus === "DANGER"
    || liveState.vibrationStatus === "ALERT";
  const soilWet = (typeof liveState.soil === "number" && liveState.soil >= 50)
    || liveState.soilStatus === "WARNING"
    || liveState.soilStatus === "HIGH"
    || liveState.soilStatus === "DANGER";
  const waterWet = liveState.water === 1 || liveState.waterStatus === "DANGER";
  return Boolean(manualLandslideAlert || waterWet || soilWet || vibConfirmed || heavyRain);
}

function isActiveEnvironmentHazard() {
  return Boolean(
    manualLandslideAlert ||
    tmHazardDetected ||
    liveState.water === 1 ||
    liveState.waterStatus === "DANGER" ||
    (typeof liveState.soil === "number" && liveState.soil >= 85) ||
    ((typeof liveState.soil === "number" && liveState.soil >= 65) && (liveState.vib_ok !== false && Number(liveState.accel || 0) >= 1.2)) ||
    (liveState.vib_ok !== false && Number(liveState.accel || 0) >= 3.0) ||
    liveState.vibrationStatus === "DANGER" ||
    liveState.vibrationStatus === "ALERT"
  );
}

function pushFirebaseAiAlert(aiState, note, source) {
  if (!requireAdmin("pushAiAlert") || !db || demoMode || manualLandslideAlert) return;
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
  personHitStreak = 0;
  lastDetectedPersons = [];
  lastCocoStatusPart = "";
  lastPersonInDanger = false;
  aiParallelTurn = 0;
  voiceLastSpoken.person = 0;
  if (els.btnLoadAi) {
    els.btnLoadAi.textContent = "🧠 Bật AI Người (COCO-SSD)";
    els.btnLoadAi.className = "btn-success";
  }
  if (cocoAlertWasPushed) {
    cocoAlertWasPushed = false;
    if (!tmHazardAlertPushed && !manualLandslideAlert) {
      pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_COCO_SSD");
      sendCommand("X");
    }
  }
  if (updateStatus) {
    clearAiOverlayCanvas();
    if (!tmHazardDetected && els.personAlertBadge) els.personAlertBadge.style.display = "none";
    updateAiModeStatusLabel();
    if (!isAnyAiRunning() && els.aiOverlay) {
      els.aiOverlay.textContent = "AI đang tắt";
      els.aiOverlay.style.borderColor = "#38bdf8";
    }
  }
}

function stopTmAi(updateStatus = true) {
  tmRunning = false;
  tmHazardDetected = false;
  const hadPending = tmFusionPending;
  tmFusionPending = false;
  tmFusionSuspectNote = "";
  hazardHitStreak = 0;
  lastTmHazardType = "";
  lastHazardBox = null;
  lastTmStatusPart = "";
  aiParallelTurn = 0;
  renderTmClassProbs(null);
  setTmModelState(tmModel ? "Sẵn sàng" : "Chưa tải", tmModel ? "ready" : "idle");
  if (els.btnLoadTmAi) {
    els.btnLoadTmAi.textContent = "🧠 Bật AI Sạt lở";
    els.btnLoadTmAi.className = "btn-primary";
  }
  if (tmHazardAlertPushed) {
    tmHazardAlertPushed = false;
    if (!cocoAlertWasPushed && !manualLandslideAlert) {
      liveState.aiAlert = "NO DANGER";
      liveState.aiNote = "Bình thường";
      pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_TM_AI");
      sendCommand("X");
      scheduleTelemetryRender();
    }
  } else if (hadPending) {
    scheduleTelemetryRender();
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

if (els.chkAiPersonBuzzer) {
  els.chkAiPersonBuzzer.addEventListener("change", () => {
    if (!requireAdmin("togglePersonBuzzer")) return;
    if (!els.chkAiPersonBuzzer.checked && cocoAlertWasPushed) {
      cocoAlertWasPushed = false;
      if (!tmHazardAlertPushed && !manualLandslideAlert) {
        pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_COCO_SSD");
        sendCommand("X");
      }
    }
  });
}

// Đọc địa chỉ không khởi động luồng. Chỉ mở khi người xem bấm nút; Khách KHÔNG bao giờ tự mở webcam selfie.
let stationStream = "";
let tunnelStream = "";
let cloudCamFrame = "";
let cloudCamLastTs = null;
let cloudCamLastRecvMs = 0;
let cloudCamActive = false;
let cameraVersion = 0;
let cameraTimer = null;
let firstFramePoll = null;
let tunnelSnapshotTimer = null;
let tunnelWs = null;
let tunnelBlobUrl = "";
let decodeWatchdogTimer = null;
let wsStaleTimer = null;
let aiVersion = 0;
const isHttps = location.protocol === "https:";
const defaultPlaceholder = els.camPlaceholder.innerHTML;

function hasCloudFrame() {
  return typeof cloudCamFrame === "string"
    && cloudCamFrame.startsWith("data:image/jpeg;base64,")
    && cloudCamFrame.length > 64;
}

function effectiveStationStream() {
  if (isHttps) {
    if (/^https:\/\//i.test(tunnelStream)) return tunnelStream;
    if (/^https:\/\//i.test(stationStream)) return stationStream;
  }
  return stationStream || tunnelStream;
}

function applyStationCameraUrl(nextUrl, prevUrl) {
  if (!els.camUrl) return;
  const displayHint = effectiveStationStream();
  els.camUrl.placeholder = displayHint || "Địa chỉ luồng MJPEG/HTTPS của ESP32-CAM";
  if (!/^https:\/\//i.test(nextUrl)) return;
  const curVal = els.camUrl.value.trim();
  const isStaleTunnel = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.test(curVal);
  const isMalformed = /^h{2,}ttps?:\/\//i.test(curVal);
  if (!curVal || curVal === prevUrl || (isHttps && /^http:/i.test(curVal)) || isStaleTunnel || isMalformed) {
    els.camUrl.value = nextUrl;
  }
}

function cameraAddress() {
  return (isCurrentUserAdmin && els.camUrl.value.trim()) || effectiveStationStream();
}

function usableAddress(value) {
  try {
    const cleaned = String(value || "").trim().replace(/^h+(https?:\/\/)/i, "$1");
    const url = new URL(cleaned);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    if (isHttps && url.protocol === "http:") return null;
    return url.href;
  } catch {
    return null;
  }
}

function describeCamera() {
  const value = cameraAddress();
  const directUrl = usableAddress(value);
  const cloudReady = !directUrl && hasCloudFrame();
  els.camMixedNote.classList.toggle("https-warn", isHttps && /^http:/i.test(value) && !cloudReady);
  if (!els.camOn.disabled) {
    if (directUrl) {
      els.cameraStatus.textContent = "Đã tắt · Camera tại trạm";
    } else if (cloudReady) {
      els.cameraStatus.textContent = "Đã tắt · ESP32-CAM (Cloud HTTPS sẵn sàng)";
    } else if (isCurrentUserAdmin) {
      els.cameraStatus.textContent = (isHttps && /^http:/i.test(value))
        ? "Đã tắt · Đổi http:// sang link https:// tunnel hoặc Webcam"
        : "Đã tắt · Dùng webcam (Quản trị)";
    } else {
      els.cameraStatus.textContent = "Đã tắt · Chưa có luồng HTTPS từ trạm";
    }
  }
}

function tunnelCaptureEndpoint(urlStr) {
  try {
    const u = new URL(urlStr);
    const isTunnelHost = /(?:^|\.)(?:trycloudflare\.com|lhr\.life|ngrok-free\.app|ngrok\.io)$/i.test(u.hostname);
    if (/\/capture$/i.test(u.pathname)) return u.origin + u.pathname;
    if (isTunnelHost && /\/stream$/i.test(u.pathname)) {
      return u.origin + u.pathname.replace(/\/stream$/i, "/capture");
    }
    return null;
  } catch {
    return null;
  }
}

function tunnelWsEndpoint(urlStr) {
  try {
    const u = new URL(urlStr);
    const isTunnelHost = /(?:^|\.)(?:trycloudflare\.com|lhr\.life|ngrok-free\.app|ngrok\.io)$/i.test(u.hostname);
    if (!isTunnelHost && !/\/(?:stream|capture|ws)$/i.test(u.pathname)) return null;
    if (!isTunnelHost) return null;
    const wsProto = u.protocol === "https:" ? "wss:" : "ws:";
    const basePath = u.pathname.replace(/\/(?:stream|capture|ws)$/i, "");
    return wsProto + "//" + u.host + basePath + "/ws";
  } catch {
    return null;
  }
}

function revokeTunnelBlob() {
  if (tunnelBlobUrl) {
    try { URL.revokeObjectURL(tunnelBlobUrl); } catch {}
    tunnelBlobUrl = "";
  }
}

function clearConnectTimers() {
  clearTimeout(cameraTimer);
  clearInterval(firstFramePoll);
  cameraTimer = null;
  firstFramePoll = null;
}

function clearCameraTimers() {
  clearConnectTimers();
  clearTimeout(tunnelSnapshotTimer);
  clearTimeout(decodeWatchdogTimer);
  clearTimeout(wsStaleTimer);
  tunnelSnapshotTimer = null;
  decodeWatchdogTimer = null;
  wsStaleTimer = null;
  if (tunnelWs) {
    const ws = tunnelWs;
    tunnelWs = null;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch {}
  }
  revokeTunnelBlob();
}

function stopCamera(message = "") {
  cameraVersion++;
  aiVersion++;
  aiLoopActive = false;
  cloudCamActive = false;
  clearCameraTimers();
  if (!isCurrentUserAdmin) cocoAlertWasPushed = tmHazardAlertPushed = false;
  stopCocoAi(false);
  stopTmAi(false);
  clearAiOverlayCanvas();
  updateAiModeStatusLabel();
  els.aiOverlay.textContent = "AI đang tắt";
  els.personAlertBadge.style.display = "none";
  activeMediaSource = null;
  const video = els.webcamVideo;
  video.onplaying = video.onerror = null;
  video.pause();
  video.srcObject?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
  video.removeAttribute("src");
  video.load();
  video.style.display = "none";
  els.camImg.onload = els.camImg.onerror = null;
  els.camImg.removeAttribute("crossorigin");
  els.camImg.removeAttribute("src");
  els.camImg.style.display = "none";
  els.camPlaceholder.innerHTML = defaultPlaceholder;
  els.camPlaceholder.style.display = "";
  els.camOn.disabled = false;
  els.camOff.disabled = true;
  delete els.cameraStatus.dataset.live;
  describeCamera();
  if (message) {
    els.camPlaceholder.textContent = message;
    els.cameraStatus.textContent = "Đã tắt";
  }
}

async function startCamera(mode = "auto") {
  if (mode !== "auto" && !requireAdmin("configureCamera")) return;
  const url = mode === "webcam" ? null : usableAddress(cameraAddress());
  const useCloud = mode !== "webcam" && !url && hasCloudFrame();
  if (!url && !useCloud && mode === "station") {
    const rawAddr = cameraAddress();
    if (isHttps && /^http:/i.test(rawAddr)) {
      showPopup("Trang đang chạy HTTPS nên trình duyệt chặn http://192.168... Hãy chạy START_CAM_TUNNEL.ps1 và dán link https://...trycloudflare.com/stream (hoặc dùng Webcam Quản trị).");
    } else {
      showPopup("Kiểm tra địa chỉ camera. Trên HTTPS, hãy dùng luồng HTTPS (https://...trycloudflare.com/stream) hoặc webcam (chỉ Quản trị).");
    }
    return;
  }

  // CHẶN KHÁCH TỰ MỞ WEBCAM SELFIE: Khi ở chế độ Khách và không có luồng trạm hợp lệ -> giữ Camera TẮT + hiện thông báo
  if (!url && !useCloud && !isCurrentUserAdmin) {
    if (els.camOn.disabled) stopCamera();
    els.camOn.disabled = false;
    els.camOff.disabled = true;
    activeMediaSource = null;
    delete els.cameraStatus.dataset.live;
    els.camPlaceholder.textContent = GUEST_NO_CAM_MSG;
    els.camPlaceholder.style.display = "";
    els.cameraStatus.textContent = "Đã tắt · Chưa có luồng HTTPS từ trạm";
    showPopup(GUEST_NO_CAM_MSG);
    return;
  }

  if (els.camOn.disabled) stopCamera();
  const ticket = ++cameraVersion;
  els.camOn.disabled = true;
  els.camOff.disabled = false;
  const label = url ? "Camera tại trạm" : (useCloud ? "ESP32-CAM (Cloud HTTPS)" : "Webcam (Quản trị)");
  els.cameraStatus.textContent = "Đang kết nối · " + label;
  els.camPlaceholder.textContent = (url || useCloud)
    ? "Đang chờ hình ảnh từ trạm…"
    : "Cho phép sử dụng webcam trên thiết bị này để test AI (Quản trị).";

  const fail = (message) => {
    if (ticket === cameraVersion) stopCamera(message);
  };
  const ready = (source) => {
    if (ticket !== cameraVersion || activeMediaSource) return;
    clearConnectTimers();
    activeMediaSource = source;
    source.style.display = "block";
    els.camPlaceholder.style.display = "none";
    els.cameraStatus.dataset.live = "true";
    els.cameraStatus.textContent = "Đang xem trực tiếp · " + label;
  };

  if (url || useCloud) {
    const img = els.camImg;
    const captureUrl = !useCloud ? tunnelCaptureEndpoint(url) : null;
    const wsUrl = !useCloud ? tunnelWsEndpoint(url) : null;
    const checkImage = () => {
      if (img.naturalWidth && img.naturalHeight) ready(img);
    };
    if (useCloud) {
      cloudCamActive = true;
      img.removeAttribute("crossorigin");
    } else {
      cloudCamActive = false;
      if (isCurrentUserAdmin) img.crossOrigin = "anonymous";
      else img.removeAttribute("crossorigin");
    }

    const startCapturePolling = () => {
      let consecutiveErrors = 0;
      const scheduleNextSnap = (delayMs) => {
        clearTimeout(tunnelSnapshotTimer);
        tunnelSnapshotTimer = setTimeout(() => {
          if (ticket === cameraVersion) {
            img.src = captureUrl + "?t=" + Date.now();
          }
        }, delayMs);
      };
      img.onload = () => {
        consecutiveErrors = 0;
        checkImage();
        if (ticket === cameraVersion) scheduleNextSnap(80);
      };
      img.onerror = () => {
        if (++consecutiveErrors >= 6) {
          fail("Không đọc được luồng ảnh từ HTTPS Tunnel. Hãy kiểm tra START_CAM_TUNNEL.ps1 và nguồn ESP32-CAM.");
        } else if (ticket === cameraVersion) {
          scheduleNextSnap(350);
        }
      };
      firstFramePoll = setInterval(checkImage, 250);
      cameraTimer = setTimeout(() => fail("Trạm chưa trả hình ảnh qua Tunnel. Hãy kiểm tra ESP32-CAM đang bật."), 15000);
      img.src = captureUrl + "?t=" + Date.now();
      checkImage();
    };

    if (wsUrl && typeof WebSocket !== "undefined") {
      // Binary WebSocket (wss://.../ws) với cơ chế ACK theo từng khung: chỉ gửi khung mới nhất khi trình duyệt vẽ xong, chống đơ/dồn buffer
      img.removeAttribute("crossorigin");
      img.decoding = "async";
      let gotWsFrame = false;
      let decoding = false;
      let pendingBlob = null;

      const sendWsAck = () => {
        if (tunnelWs && tunnelWs.readyState === 1) {
          try { tunnelWs.send("1"); } catch {}
        }
      };

      const armStaleWatchdog = () => {
        clearTimeout(wsStaleTimer);
        wsStaleTimer = setTimeout(() => {
          if (ticket !== cameraVersion || !gotWsFrame) return;
          if (tunnelWs) {
            try { tunnelWs.close(); } catch {}
          }
        }, 6000);
      };

      const finishDecode = (revokedPrevUrl, didLoad) => {
        clearTimeout(decodeWatchdogTimer);
        decodeWatchdogTimer = null;
        if (revokedPrevUrl && didLoad) {
          try { URL.revokeObjectURL(revokedPrevUrl); } catch {}
        }
        if (didLoad) checkImage();
        decoding = false;
        if (pendingBlob && ticket === cameraVersion) {
          const queued = pendingBlob;
          pendingBlob = null;
          paintBlob(queued);
        } else if (ticket === cameraVersion) {
          sendWsAck();
        }
      };

      const paintBlob = (blob) => {
        if (ticket !== cameraVersion) return;
        decoding = true;
        const nextUrl = URL.createObjectURL(blob);
        const prevUrl = tunnelBlobUrl;
        tunnelBlobUrl = nextUrl;
        clearTimeout(decodeWatchdogTimer);
        decodeWatchdogTimer = setTimeout(() => {
          finishDecode(null, false);
        }, 1500);
        img.onload = () => finishDecode(prevUrl, true);
        img.onerror = () => {
          try { URL.revokeObjectURL(nextUrl); } catch {}
          if (tunnelBlobUrl === nextUrl) tunnelBlobUrl = prevUrl;
          finishDecode(null, false);
        };
        img.src = nextUrl;
      };

      const connectWs = () => {
        if (ticket !== cameraVersion) return;
        const ws = new WebSocket(wsUrl);
        ws.binaryType = "blob";
        tunnelWs = ws;
        ws.onmessage = (ev) => {
          if (ticket !== cameraVersion) return;
          const blob = ev.data instanceof Blob ? ev.data : new Blob([ev.data], { type: "image/jpeg" });
          gotWsFrame = true;
          armStaleWatchdog();
          if (decoding) pendingBlob = blob;
          else paintBlob(blob);
        };
        ws.onerror = () => {
          if (!gotWsFrame && captureUrl && ticket === cameraVersion) {
            if (tunnelWs === ws) tunnelWs = null;
            try { ws.close(); } catch {}
            clearTimeout(cameraTimer);
            clearTimeout(wsStaleTimer);
            clearInterval(firstFramePoll);
            if (isCurrentUserAdmin) img.crossOrigin = "anonymous";
            startCapturePolling();
          }
        };
        ws.onclose = () => {
          clearTimeout(wsStaleTimer);
          if (tunnelWs !== ws || ticket !== cameraVersion) return;
          tunnelWs = null;
          if (!gotWsFrame && captureUrl) {
            clearTimeout(cameraTimer);
            clearInterval(firstFramePoll);
            if (isCurrentUserAdmin) img.crossOrigin = "anonymous";
            startCapturePolling();
          } else {
            tunnelSnapshotTimer = setTimeout(connectWs, 1000);
          }
        };
      };

      firstFramePoll = setInterval(checkImage, 250);
      cameraTimer = setTimeout(() => {
        if (!gotWsFrame && captureUrl && ticket === cameraVersion) {
          if (tunnelWs) {
            const old = tunnelWs;
            tunnelWs = null;
            old.onclose = old.onerror = old.onmessage = null;
            try { old.close(); } catch {}
          }
          if (isCurrentUserAdmin) img.crossOrigin = "anonymous";
          startCapturePolling();
        } else if (!activeMediaSource) {
          fail("Trạm chưa trả hình ảnh qua WebSocket. Hãy kiểm tra START_CAM_TUNNEL.ps1.");
        }
      }, 6000);
      connectWs();
      return;
    }

    if (captureUrl) {
      startCapturePolling();
      return;
    }
    img.onload = checkImage;
    img.onerror = () => fail(
      useCloud
        ? "Không đọc được khung ảnh Cloud từ ESP32-CAM."
        : "Không đọc được hình ảnh. Kiểm tra đường dẫn, kết nối và cấu hình CORS của trạm."
    );
    firstFramePoll = setInterval(checkImage, 250);
    cameraTimer = setTimeout(() => fail("Trạm chưa trả hình ảnh. Hãy thử bật lại camera."), 15000);
    img.src = useCloud ? cloudCamFrame : url;
    checkImage();
    return;
  }

  if (!requireAdmin("openWebcam")) {
    stopCamera(GUEST_NO_CAM_MSG);
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    fail("Thiết bị không hỗ trợ webcam ở địa chỉ này. Hãy mở trang bằng HTTPS hoặc localhost.");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (ticket !== cameraVersion || !isCurrentUserAdmin) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const video = els.webcamVideo;
    stream.getVideoTracks().forEach((track) => track.addEventListener("ended", () => fail("Webcam đã ngắt kết nối.")));
    video.onerror = () => fail("Webcam không trả hình ảnh.");
    video.onplaying = () => ready(video);
    video.srcObject = stream;
    cameraTimer = setTimeout(() => fail("Không nhận được hình ảnh từ webcam."), 15000);
    await video.play();
  } catch (err) {
    fail(
      err.name === "NotAllowedError"
        ? "Chưa được cấp quyền webcam. Hãy kiểm tra quyền camera của trình duyệt."
        : "Không mở được webcam. Hãy kiểm tra thiết bị và thử lại."
    );
  }
}

els.camOn.addEventListener("click", () => startCamera());
els.camOff.addEventListener("click", () => stopCamera());

function openCameraFullscreen() {
  if (!els.camStageWrap) return;
  els.camStageWrap.classList.add("cam-fs-active");
  document.body.classList.add("cam-fs-open");
  syncCameraFsButtons();
  clearAiOverlayCanvas();
}
function closeCameraFullscreen() {
  if (!els.camStageWrap) return;
  els.camStageWrap.classList.remove("cam-fs-active");
  document.body.classList.remove("cam-fs-open");
  clearAiOverlayCanvas();
}
if (els.btnCamFullscreen) els.btnCamFullscreen.addEventListener("click", openCameraFullscreen);
if (els.btnCamFsClose) els.btnCamFsClose.addEventListener("click", closeCameraFullscreen);
if (els.btnFsToggleCoco) els.btnFsToggleCoco.addEventListener("click", () => { if (requireAdmin("fsCoco")) els.btnLoadAi?.click(); });
if (els.btnFsToggleTm) els.btnFsToggleTm.addEventListener("click", () => { if (requireAdmin("fsTm")) els.btnLoadTmAi?.click(); });
if (els.btnFsCamOff) els.btnFsCamOff.addEventListener("click", () => stopCamera());
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && els.camStageWrap?.classList.contains("cam-fs-active")) closeCameraFullscreen();
});
const handleCamOrientationResize = () => {
  if (els.camStageWrap?.classList.contains("cam-fs-active")) clearAiOverlayCanvas();
};
window.addEventListener("resize", handleCamOrientationResize);
window.addEventListener("orientationchange", handleCamOrientationResize);
els.camUrl.addEventListener("input", describeCamera);
document.getElementById("btn-connect-cam").addEventListener("click", () => startCamera("station"));
document.getElementById("btn-use-webcam").addEventListener("click", () => startCamera("webcam"));
window.addEventListener("pagehide", () => stopCamera());
describeCamera();
try {
  if (els.tmUrl) els.tmUrl.value = (localStorage.getItem(TM_URL_STORAGE_KEY) || "").trim() || DEFAULT_TM_URL;
  const savedPct = clampTmThresholdPct(localStorage.getItem(TM_THRESHOLD_STORAGE_KEY) || 70);
  tmHazardThreshold = savedPct / 100;
  if (els.inputTmThreshold) els.inputTmThreshold.value = String(savedPct);
  if (els.tmThresholdValue) els.tmThresholdValue.textContent = `${savedPct}%`;
} catch {}
setTmModelState("Chưa tải", "idle");
renderTmClassProbs(null);

if (els.tmUrl) {
  els.tmUrl.addEventListener("change", () => {
    try { localStorage.setItem(TM_URL_STORAGE_KEY, els.tmUrl.value.trim()); } catch {}
  });
}
if (els.inputTmThreshold) {
  els.inputTmThreshold.addEventListener("input", () => {
    if (!requireAdmin("setTmThreshold")) return;
    const pct = clampTmThresholdPct(els.inputTmThreshold.value);
    tmHazardThreshold = pct / 100;
    if (els.tmThresholdValue) els.tmThresholdValue.textContent = `${pct}%`;
    try { localStorage.setItem(TM_THRESHOLD_STORAGE_KEY, String(pct)); } catch {}
  });
}
if (els.chkAiSensorFusion) {
  els.chkAiSensorFusion.addEventListener("change", () => {
    if (!requireAdmin("toggleSensorFusion")) return;
    const on = Boolean(els.chkAiSensorFusion.checked);
    showPopup(
      on
        ? "🛡️ Đã bật Hợp nhất Đa cảm biến: Camera AI cần Nước / Độ ẩm đất / Rung chấn đồng thuận mới hú còi (chống báo giả)."
        : "🎯 Đã chuyển sang chế độ Test độc lập Camera AI (dùng khi demo riêng ảnh giấy A4)."
    );
    scheduleTelemetryRender();
  });
}

// Khách chỉ xem hình ảnh, không tải các thư viện AI
const libraries = new Map();
function loadLibrary(path) {
  if (!libraries.has(path)) {
    libraries.set(path, new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/" + path;
      script.onload = resolve;
      script.onerror = () => {
        libraries.delete(path);
        script.remove();
        reject(new Error("Không tải được thư viện AI"));
      };
      document.head.append(script);
    }));
  }
  return libraries.get(path);
}
async function loadAiLibrary(kind) {
  if (!requireAdmin("aiLibrary")) return false;
  try {
    if (!window.tf) await loadLibrary("@tensorflow/tfjs@4.17.0/dist/tf.min.js");
    if (!isCurrentUserAdmin) return false;
    if (kind === "coco" && !window.cocoSsd) await loadLibrary("@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
    if (kind === "tm" && !window.tmImage) await loadLibrary("@teachablemachine/image@0.8.5/dist/teachablemachine-image.min.js");
    return isCurrentUserAdmin;
  } catch {
    els.aiModelStatus.textContent = "Không tải được thư viện AI. Kiểm tra kết nối mạng rồi thử lại.";
    return false;
  }
}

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

    const ticket = cameraVersion;
    if (!await loadAiLibrary("coco") || ticket !== cameraVersion || cocoLoading || cocoRunning) return;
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

    if (ticket !== cameraVersion || !isCurrentUserAdmin) return;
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
      : 'AI Người: Đã bật — Hãy bấm "Bật Camera"';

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
      baseUrl = DEFAULT_TM_URL;
    }
    if (!baseUrl.endsWith("/")) baseUrl += "/";
    if (els.tmUrl) els.tmUrl.value = baseUrl;
    try { localStorage.setItem(TM_URL_STORAGE_KEY, baseUrl); } catch (_) {}

    const ticket = cameraVersion;
    if (!tmModel || loadedTmUrl !== baseUrl) {
      setTmModelState("Đang tải...", "loading");
      if (!await loadAiLibrary("tm") || ticket !== cameraVersion || tmLoading || tmRunning) {
        setTmModelState("Lỗi tải mô hình", "error");
        return;
      }
      if (!window.tmImage) {
        setTmModelState("Lỗi tải mô hình", "error");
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
        loadedTmUrl = baseUrl;
        setTmModelState("Sẵn sàng", "ready");
      } catch (err) {
        console.error("Lỗi tải Teachable Machine:", err);
        const isCorsOrFetch = /CORS|Failed to fetch|NetworkError/i.test(err?.message || "");
        setTmModelState("Lỗi tải mô hình", "error");
        els.aiOverlay.textContent = isCorsOrFetch
          ? "AI Sạt lở: Lỗi mạng/CORS khi tải model.json — kiểm tra link Teachable Machine công khai"
          : "AI Sạt lở: Lỗi tải mô hình (kiểm tra đường dẫn Teachable Machine)";
        if (els.aiModelStatus) els.aiModelStatus.textContent = "Lỗi tải liên kết Teachable Machine — kiểm tra lại URL";
        els.btnLoadTmAi.disabled = false;
        els.btnLoadTmAi.textContent = "🧠 Bật AI Sạt lở";
        tmLoading = false;
        return;
      }

      tmLoading = false;
      els.btnLoadTmAi.disabled = false;
    } else {
      setTmModelState("Sẵn sàng", "ready");
    }

    if (ticket !== cameraVersion || !isCurrentUserAdmin) return;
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
      : 'AI Sạt lở: Đã bật — Hãy bấm "Bật Camera"';

    if (!aiLoopActive) {
      aiLoopActive = true;
      runAiLoop();
    }
  });
}

async function runAiLoop(version = aiVersion) {
  if (version !== aiVersion) return;
  if (!isAnyAiRunning() || !isCurrentUserAdmin) {
    aiLoopActive = false;
    return;
  }

  if (!activeMediaSource) {
    els.aiOverlay.textContent = 'AI: Đã bật — Hãy bấm "Bật Camera"';
    clearAiOverlayCanvas();
    setTimeout(() => runAiLoop(version), 450);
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
    ready = activeMediaSource.naturalWidth > 0;
    srcW = activeMediaSource.naturalWidth;
    srcH = activeMediaSource.naturalHeight;
  }

  let inferMs = 0;
  if (ready && srcW > 0 && srcH > 0) {
    const loopStartMs = Date.now();
    try {
      const aiScale = srcW > 320 ? 320 / srcW : 1;
      const aiW = Math.max(1, Math.round(srcW * aiScale));
      const aiH = Math.max(1, Math.round(srcH * aiScale));
      if (aiFrameCanvas.width !== aiW) aiFrameCanvas.width = aiW;
      if (aiFrameCanvas.height !== aiH) aiFrameCanvas.height = aiH;
      aiFrameCtx.drawImage(activeMediaSource, 0, 0, aiW, aiH);

      let detectedPersons = lastDetectedPersons;
      let hazardBox = lastHazardBox;
      const statusParts = [];
      let anyDanger = false;
      let personInDanger = lastPersonInDanger;
      let tmStatusPart = lastTmStatusPart;
      let cocoStatusPart = lastCocoStatusPart;

      const bothActive = Boolean(tmRunning && tmModel && cocoRunning && cocoModel);
      const turnIdx = bothActive ? (aiParallelTurn++) : 0;
      const runTmThisTick = Boolean(tmRunning && tmModel) && (!bothActive || turnIdx % 2 === 0);
      const runCocoThisTick = Boolean(cocoRunning && cocoModel) && (!bothActive || turnIdx % 2 === 1);

      // Chạy Teachable Machine (Sạt lở/Ngập) luân phiên nhịp khi bật song song để tránh nghẽn GPU Desktop
      if (runTmThisTick) {
        hazardBox = null;
        tmStatusPart = "";
        const tmPreds = await tmModel.predict(aiFrameCanvas);
        if (window.tf && typeof window.tf.nextFrame === "function") await window.tf.nextFrame();
        if (version !== aiVersion || !isCurrentUserAdmin) return;
        if (!tmRunning) return runAiLoop(version);
        const tmScores = summarizeTmPredictions(tmPreds);
        renderTmClassProbs(tmScores);

        const sortedPreds = [...tmPreds].sort((a, b) => b.probability - a.probability);
        const top = sortedPreds[0];
        const topProb = Number(top?.probability || 0);
        const topPct = Math.round(topProb * 100);
        const topType = classifyTmLabel(top?.className);
        const safeProb = Number(tmScores.an_toan || 0);
        const fusionGuardOn = Boolean(els.chkAiSensorFusion && els.chkAiSensorFusion.checked);
        const confirmFramesNeeded = fusionGuardOn ? 3 : AI_CONFIRM_FRAMES;
        const marginOk = (topProb - safeProb) >= TM_SAFE_MARGIN;

        if ((topType === "sat_lo" || topType === "ngap_nuoc") && topProb > tmHazardThreshold && marginOk) {
          hazardHitStreak++;
          lastHazardSeenMs = Date.now();
          if (hazardHitStreak >= confirmFramesNeeded || tmHazardDetected || tmFusionPending) {
            const corroborated = !fusionGuardOn || hasSensorOrWeatherCorroboration();
            if (!corroborated) {
              // CHỐNG BÁO GIẢ: Camera AI nghi ngờ nhưng toàn bộ cảm biến Nước/Đất/Rung đều ổn định -> chỉ giữ mức CHÚ Ý, không hú còi
              const wasPending = tmFusionPending;
              tmFusionPending = true;
              const shortKind = topType === "sat_lo" ? "SẠT LỞ" : "NGẬP NƯỚC";
              tmFusionSuspectNote = `Camera AI nghi ngờ ${shortKind} (${topPct}%)`;
              if (tmHazardDetected || tmHazardAlertPushed) {
                tmHazardDetected = false;
                tmHazardAlertPushed = false;
                lastTmHazardType = "";
                if (!cocoAlertWasPushed && !manualLandslideAlert) {
                  liveState.aiAlert = "NO DANGER";
                  liveState.aiNote = "Bình thường";
                  pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_TM_AI");
                  sendCommand("X");
                  updateDangerCircle(false);
                }
              }
              hazardBox = { label: `🔍 Nghi ngờ ${shortKind} ${topPct}% · Chờ cảm biến`, pending: true };
              tmStatusPart = `🔍 Nghi ngờ ${shortKind} (${topPct}%) · Cảm biến ổn định → CHÚ Ý`;
              if (!wasPending) scheduleTelemetryRender();
            } else {
              const justEntered = !tmHazardDetected;
              tmFusionPending = false;
              tmFusionSuspectNote = "";
              tmHazardDetected = true;
              anyDanger = true;
              const viTag = topType === "sat_lo" ? `⚠️ SẠT LỞ ${topPct}%` : `⚠️ NGẬP NƯỚC ${topPct}%`;
              const fixedNote = topType === "sat_lo"
                ? "AI Camera phát hiện SẠT LỞ!"
                : "AI Camera phát hiện NGẬP NƯỚC!";

              hazardBox = { label: viTag, pending: false };
              tmStatusPart = viTag;
              updateDangerCircle(true);
              speakVietnamese(topType === "sat_lo" ? MSG_LANDSLIDE_VOICE : MSG_FLOOD_VOICE, "landslide", false, justEntered ? 0 : SENSOR_VOICE_REMIND_MS);

              if (!tmHazardAlertPushed || lastTmHazardType !== topType) {
                const shouldTriggerBuzzer = !tmHazardAlertPushed;
                tmHazardAlertPushed = true;
                lastTmHazardType = topType;
                liveState.aiAlert = "DANGER";
                liveState.aiNote = fixedNote;
                pushFirebaseAiAlert("DANGER", fixedNote, "WEB_TM_AI");
                if (shouldTriggerBuzzer) sendCommand("Z"); // Chống spam Z khi đang bật còi
                scheduleTelemetryRender();
              }
            }
          } else {
            tmStatusPart = "Đang kiểm tra dấu hiệu sạt lở/ngập...";
          }
        } else {
          hazardHitStreak = 0;
          if ((tmHazardDetected || tmFusionPending) && (Date.now() - lastHazardSeenMs <= AI_CLEAR_HOLD_MS)) {
            if (tmHazardDetected) {
              anyDanger = true;
              tmStatusPart = lastTmHazardType === "ngap_nuoc" ? "⚠️ NGẬP NƯỚC" : "⚠️ SẠT LỞ";
            } else {
              tmStatusPart = "🔍 Đang kiểm chứng lại môi trường...";
            }
          } else {
            const hadPending = tmFusionPending;
            tmHazardDetected = false;
            tmFusionPending = false;
            tmFusionSuspectNote = "";
            lastTmHazardType = "";
            if (tmHazardAlertPushed) {
              tmHazardAlertPushed = false;
              if (!cocoAlertWasPushed && !manualLandslideAlert) {
                liveState.aiAlert = "NO DANGER";
                liveState.aiNote = "Bình thường";
                pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_TM_AI");
                sendCommand("X"); // Giữ an toàn > 3 giây tự tắt còi D4 & về Bình thường
                scheduleTelemetryRender();
              }
            } else if (hadPending) {
              scheduleTelemetryRender();
            }
            const safePct = Math.round((tmScores.an_toan || topProb || 0) * 100);
            tmStatusPart = `Môi trường: An toàn (${safePct}%)`;
          }
        }
        lastHazardBox = hazardBox;
        lastTmStatusPart = tmStatusPart;
      } else if (tmRunning && tmHazardDetected) {
        anyDanger = true;
      }

      // Chế độ 1: COCO-SSD Nhận diện người (chỉ cảnh báo sơ tán/kêu còi khi môi trường đang NGUY HIỂM)
      if (runCocoThisTick) {
        detectedPersons = [];
        personInDanger = false;
        cocoStatusPart = "";
        const predictions = await cocoModel.detect(aiFrameCanvas);
        if (window.tf && typeof window.tf.nextFrame === "function") await window.tf.nextFrame();
        if (version !== aiVersion || !isCurrentUserAdmin) return;
        if (!cocoRunning) return runAiLoop(version);
        detectedPersons = predictions
          .filter((p) => p.class === "person" && p.score >= PERSON_SCORE_THRESHOLD)
          .sort((a, b) => b.score - a.score)
          .map((p) => aiScale < 1
            ? { ...p, bbox: p.bbox.map((v) => v / aiScale) }
            : p
          );

        const buzzerEnabledOnPerson = els.chkAiPersonBuzzer ? els.chkAiPersonBuzzer.checked : true;
        const envHazardNow = isActiveEnvironmentHazard();
        if (detectedPersons.length > 0) {
          personHitStreak++;
          lastPersonSeenMs = Date.now();
          if (personHitStreak >= AI_CONFIRM_FRAMES || tmPersonDetected) {
            const justEntered = !tmPersonDetected;
            tmPersonDetected = true;
            const topPct = Math.round(detectedPersons[0].score * 100);

            if (envHazardNow) {
              anyDanger = true;
              personInDanger = true;
              cocoStatusPart = detectedPersons.length === 1
                ? `⚠️ Người trong vùng nguy hiểm (${topPct}%)`
                : `⚠️ ${detectedPersons.length} người trong vùng nguy hiểm (${topPct}%)`;
              speakVietnamese(MSG_PERSON_VOICE, "person", false, justEntered ? 0 : PERSON_VOICE_REMIND_MS);

              if (buzzerEnabledOnPerson) {
                if (!cocoAlertWasPushed) {
                  cocoAlertWasPushed = true;
                  pushFirebaseAiAlert("DANGER", "Phát hiện người trong vùng nguy hiểm!", "WEB_COCO_SSD");
                  sendCommand("Z");
                }
              } else if (cocoAlertWasPushed) {
                cocoAlertWasPushed = false;
                if (!tmHazardAlertPushed && !manualLandslideAlert) {
                  pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_COCO_SSD");
                  sendCommand("X");
                }
              }
            } else {
              cocoStatusPart = detectedPersons.length === 1
                ? `Có người (${topPct}%) · An toàn`
                : `Có ${detectedPersons.length} người (${topPct}%) · An toàn`;
              voiceLastSpoken.person = 0;
              if (cocoAlertWasPushed) {
                cocoAlertWasPushed = false;
                if (!tmHazardAlertPushed && !manualLandslideAlert) {
                  pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_COCO_SSD");
                  sendCommand("X");
                }
              }
            }
          } else {
            cocoStatusPart = "Đang xác nhận có người...";
          }
        } else {
          personHitStreak = 0;
          if (tmPersonDetected && (Date.now() - lastPersonSeenMs <= AI_CLEAR_HOLD_MS)) {
            if (envHazardNow) {
              anyDanger = true;
              personInDanger = true;
              cocoStatusPart = "⚠️ Người trong vùng nguy hiểm";
            } else {
              cocoStatusPart = "Có người · An toàn";
            }
          } else {
            if (tmPersonDetected) {
              tmPersonDetected = false;
              voiceLastSpoken.person = 0;
            }
            if (cocoAlertWasPushed) {
              cocoAlertWasPushed = false;
              if (!tmHazardAlertPushed && !manualLandslideAlert) {
                pushFirebaseAiAlert("NO DANGER", "Bình thường", "WEB_COCO_SSD");
                sendCommand("X");
              }
            }
            cocoStatusPart = "Không có người";
          }
        }
        lastDetectedPersons = detectedPersons;
        lastPersonInDanger = personInDanger;
        lastCocoStatusPart = cocoStatusPart;
      } else if (cocoRunning && personInDanger) {
        anyDanger = true;
      }

      if (cocoRunning && cocoStatusPart) statusParts.push(cocoStatusPart);
      if (tmRunning && tmStatusPart) statusParts.push(tmStatusPart);

      // Vẽ khung hình & nhãn tổng hợp lên Canvas + Badge
      drawAiDetections(detectedPersons, hazardBox, srcW, srcH, personInDanger);
      els.aiOverlay.textContent = statusParts.join(" | ");
      els.aiOverlay.style.borderColor = anyDanger ? "#ef4444" : "#22c55e";

      if (els.personAlertBadge) {
        if (hazardBox && !hazardBox.pending) {
          els.personAlertBadge.textContent = `🚨 ${hazardBox.label}`;
          els.personAlertBadge.style.display = "inline-block";
        } else if (detectedPersons.length > 0 && personInDanger) {
          const pPct = Math.round(detectedPersons[0].score * 100);
          els.personAlertBadge.textContent = detectedPersons.length === 1
            ? `🚨 Phát hiện người trong vùng nguy hiểm (${pPct}%)!`
            : `🚨 Phát hiện ${detectedPersons.length} người trong vùng nguy hiểm (${pPct}%)!`;
          els.personAlertBadge.style.display = "inline-block";
        } else if (!tmHazardDetected && !(tmPersonDetected && personInDanger)) {
          els.personAlertBadge.style.display = "none";
        }
      }
    } catch (e) {
      clearAiOverlayCanvas();
      if (/tainted|cross-origin|CORS|SecurityError/i.test(`${e?.name || ""} ${e?.message || ""}`)) {
        els.aiOverlay.textContent = "AI: Lỗi CORS luồng ảnh — hãy dùng Relay/Tunnel mới hoặc Webcam Quản trị";
        if (els.aiModelStatus) els.aiModelStatus.textContent = "Lỗi CORS khi đọc pixel ảnh camera — kiểm tra header Access-Control-Allow-Origin";
      }
      console.warn("AI predict skip:", e.message);
    } finally {
      inferMs = Date.now() - loopStartMs;
    }
  }

  const baseDelay = (cocoRunning && tmRunning) ? 550 : 380;
  const nextDelay = Math.max(baseDelay, Math.min(1400, Math.round(inferMs * 1.25)));
  setTimeout(() => runAiLoop(version), nextDelay);
}

// ===================== 10. TẢI ỨNG DỤNG ANDROID (APK) & NHẬN DIỆN NỀN TẢNG =====================
function detectClientPlatform() {
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  const isStandalone = Boolean(
    (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) ||
    window.navigator?.standalone === true
  );
  const isIos = /iPad|iPhone|iPod/i.test(ua) || (platform === "MacIntel" && maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isDesktop = !isIos && !isAndroid;
  return { isStandalone, isIos, isAndroid, isDesktop };
}

function initApkDownloadUI() {
  const { isStandalone, isIos, isAndroid } = detectClientPlatform();
  if (isStandalone) {
    if (els.apkHeaderWrap) {
      els.apkHeaderWrap.hidden = true;
      els.apkHeaderWrap.style.display = "none";
    }
    if (els.installAppSection) {
      els.installAppSection.hidden = true;
      els.installAppSection.style.display = "none";
    }
    return;
  }

  const iosInstruction = "Trên iPhone/iPad, bấm biểu tượng Chia sẻ (⬆️) trên Safari → chọn ‘Thêm vào MH chính’ để cài ứng dụng.";
  const androidInstruction = "Nếu trình duyệt báo không cho cài, vào Cài đặt → Bảo mật → cho phép cài ứng dụng từ nguồn không xác định (hoặc “Cài đặt ứng dụng không rõ nguồn gốc”).";
  const desktopTooltip = "Tải APK để cài lên điện thoại Android.";

  const buttons = [els.btnDownloadApk, els.btnDownloadApkCard].filter(Boolean);
  if (isIos && els.apkPlatformHint) {
    els.apkPlatformHint.textContent = iosInstruction;
  } else if (isAndroid && els.apkPlatformHint) {
    els.apkPlatformHint.textContent = "Bấm tải PWA-LINK.apk, mở file vừa tải và cho phép cài đặt nguồn không xác định nếu được hỏi.";
  }

  buttons.forEach((btn) => {
    if (!isIos && !isAndroid) {
      btn.title = desktopTooltip;
    }
    btn.addEventListener("click", (e) => {
      if (isIos) {
        e.preventDefault();
        showPopup("📱 " + iosInstruction);
        return;
      }
      if (isAndroid) {
        setTimeout(() => showPopup("📥 Đang tải PWA-LINK.apk! " + androidInstruction), 500);
        return;
      }
      showPopup("💻 Đang tải PWA-LINK.apk — " + desktopTooltip);
    });
  });
}

// ===================== 11. DỰ BÁO THỜI TIẾT & CẢNH BÁO MƯA LŨ CHUẨN VIỆT NAM =====================
const WEATHER_LOCATIONS = {
  quang_uyen: { name: "Quảng Uyên, Cao Bằng", coords: STATION_COORDS },
  tp_cao_bang: { name: "TP. Cao Bằng", coords: [22.6657, 106.2579] }
};
const WMO_WEATHER_VI = {
  0: { icon: "☀️", text: "Trời quang, nắng nhẹ", isStorm: false, isHeavyRain: false },
  1: { icon: "🌤️", text: "Ít mây", isStorm: false, isHeavyRain: false },
  2: { icon: "⛅", text: "Mây thay đổi", isStorm: false, isHeavyRain: false },
  3: { icon: "☁️", text: "Nhiều mây", isStorm: false, isHeavyRain: false },
  45: { icon: "🌫️", text: "Có sương mù", isStorm: false, isHeavyRain: false },
  48: { icon: "🌫️", text: "Sương mù dày", isStorm: false, isHeavyRain: false },
  51: { icon: "🌦️", text: "Mưa phùn nhẹ", isStorm: false, isHeavyRain: false },
  53: { icon: "🌦️", text: "Mưa phùn vừa", isStorm: false, isHeavyRain: false },
  55: { icon: "🌧️", text: "Mưa phùn dày", isStorm: false, isHeavyRain: false },
  61: { icon: "🌦️", text: "Mưa nhỏ", isStorm: false, isHeavyRain: false },
  63: { icon: "🌧️", text: "Mưa vừa", isStorm: false, isHeavyRain: false },
  65: { icon: "⛈️", text: "Mưa to", isStorm: false, isHeavyRain: true },
  80: { icon: "🌦️", text: "Mưa rào nhẹ", isStorm: false, isHeavyRain: false },
  81: { icon: "🌧️", text: "Mưa rào vừa", isStorm: false, isHeavyRain: false },
  82: { icon: "⛈️", text: "Mưa rào rất to", isStorm: false, isHeavyRain: true },
  95: { icon: "⛈️", text: "Mưa rào và dông", isStorm: true, isHeavyRain: true },
  96: { icon: "⛈️", text: "Dông kèm mưa đá nhẹ", isStorm: true, isHeavyRain: true },
  99: { icon: "🌩️", text: "Dông mạnh kèm mưa đá", isStorm: true, isHeavyRain: true }
};

let latestWeatherState = null;
let weatherRefreshTimer = null;
let lastWeatherDangerNotified = "";

function describeWmoCodeVi(code) {
  return WMO_WEATHER_VI[Number(code)] || { icon: "🌤️", text: "Thời tiết biến đổi", isStorm: false, isHeavyRain: false };
}

function evaluateVietnamWeatherAlert(summary, soilPct = 0, isWaterDanger = false) {
  const rain24h = Number(summary?.rain24h || 0);
  const maxHourlyRain = Number(summary?.maxHourlyRain || 0);
  const windMax = Math.max(Number(summary?.windSpeed || 0), Number(summary?.windGusts || 0));
  const wmo = describeWmoCodeVi(summary?.weatherCode);

  // Phân cấp mưa Việt Nam theo KTTV Quốc gia: 16–50mm mưa vừa, 50–100mm mưa to, >100mm/24h mưa rất to
  if (
    rain24h > 100 ||
    maxHourlyRain >= 25 ||
    (rain24h >= 50 && (soilPct >= 70 || isWaterDanger)) ||
    (wmo.isStorm && rain24h >= 50)
  ) {
    return {
      level: "danger",
      title: "🚨 CẢNH BÁO ĐỎ: Mưa lớn / Nguy cơ cao lũ quét & sạt lở đất",
      detail: `Dự báo lượng mưa 24h tới ~${rain24h.toFixed(1)} mm (cao nhất ${maxHourlyRain.toFixed(1)} mm/h). Tuyệt đối tránh xa taluy dốc, khe suối và sẵn sàng sơ tán!`,
      rain24h,
      maxHourlyRain
    };
  }
  if (
    rain24h >= 16 ||
    maxHourlyRain >= 10 ||
    (rain24h >= 10 && soilPct >= 60) ||
    wmo.isStorm ||
    windMax >= 40
  ) {
    const tier = rain24h >= 50 ? "Mưa to" : (rain24h >= 16 ? "Mưa vừa" : "Có dông/gió mạnh");
    return {
      level: "warn",
      title: `⚠️ CẢNH BÁO THỜI TIẾT: ${tier} — Theo dõi sát nguy cơ sạt lở`,
      detail: `Tổng mưa 24h tới ~${rain24h.toFixed(1)} mm • Gió tối đa ${Math.round(windMax)} km/h. Hạn chế đi qua khu vực đất yếu, ngầm tràn.`,
      rain24h,
      maxHourlyRain
    };
  }
  return {
    level: "safe",
    title: "✅ Thời tiết ổn định — Chưa có cảnh báo mưa lớn tại khu vực",
    detail: `Tổng mưa 24h tới ~${rain24h.toFixed(1)} mm (< 16 mm theo ngưỡng KTTV). Tiếp tục theo dõi cảm biến đất và mực nước.`,
    rain24h,
    maxHourlyRain
  };
}

function getSelectedWeatherLocation() {
  const key = els.selectWeatherLoc?.value || "quang_uyen";
  if (key === "my_gps") {
    if (lastUserPos) {
      return { name: `Vị trí GPS (${lastUserPos.lat.toFixed(3)}, ${lastUserPos.lng.toFixed(3)})`, coords: [lastUserPos.lat, lastUserPos.lng] };
    }
    return { name: "Quảng Uyên (mặc định)", coords: STATION_COORDS };
  }
  return WEATHER_LOCATIONS[key] || WEATHER_LOCATIONS.quang_uyen;
}

function formatViDayLabel(dateStr, idx) {
  if (idx === 0) return "Hôm nay";
  if (idx === 1) return "Ngày mai";
  const d = new Date(`${dateStr}T00:00:00+07:00`);
  const days = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  return `${days[d.getDay()]} (${dateStr.slice(8, 10)}/${dateStr.slice(5, 7)})`;
}

function renderVietnamWeatherUI(state) {
  if (!state) return;
  const wmo = describeWmoCodeVi(state.weatherCode);
  if (els.weatherIcon) els.weatherIcon.textContent = wmo.icon;
  if (els.weatherTemp) els.weatherTemp.textContent = `${Math.round(state.temp)}°C`;
  if (els.weatherDesc) els.weatherDesc.textContent = `${wmo.text} • ${state.locationName}`;
  if (els.weatherFeels) els.weatherFeels.textContent = `Cảm giác như ${Math.round(state.feelsLike)}°C`;
  if (els.weatherHumidity) els.weatherHumidity.textContent = `${Math.round(state.humidity)}%`;
  if (els.weatherWind) els.weatherWind.textContent = `${Math.round(state.windSpeed)} / giật ${Math.round(state.windGusts)} km/h`;
  if (els.weatherRainNow) els.weatherRainNow.textContent = `${state.rainNow.toFixed(1)} mm/h`;
  if (els.weatherRain24h) els.weatherRain24h.textContent = `${state.rain24h.toFixed(1)} mm`;
  if (els.weatherUpdated) els.weatherUpdated.textContent = `Cập nhật ${state.updatedTimeVi}`;

  const alert = evaluateVietnamWeatherAlert(state, liveState.soil || 0, liveState.water === 1);
  if (els.weatherAlertBanner) {
    els.weatherAlertBanner.className = `weather-alert-banner wa-${alert.level}`;
  }
  if (els.weatherAlertTitle) els.weatherAlertTitle.textContent = alert.title;
  if (els.weatherAlertDesc) els.weatherAlertDesc.textContent = alert.detail;

  if (alert.level === "danger" && lastWeatherDangerNotified !== state.updatedDateHour) {
    lastWeatherDangerNotified = state.updatedDateHour;
    showPopup(alert.title);
  }

  if (els.weatherHourly) {
    els.weatherHourly.replaceChildren();
    state.hourly.forEach((h) => {
      const chip = document.createElement("div");
      chip.className = "weather-hour-chip";
      const hWmo = describeWmoCodeVi(h.code);
      const tDiv = document.createElement("div");
      tDiv.textContent = h.hourLabel;
      const iDiv = document.createElement("div");
      iDiv.style.fontSize = "19px";
      iDiv.textContent = hWmo.icon;
      const tmpB = document.createElement("b");
      tmpB.textContent = `${Math.round(h.temp)}°C`;
      const rainS = document.createElement("small");
      rainS.textContent = `${h.rainProb}% • ${h.rainMm.toFixed(1)}mm`;
      chip.append(tDiv, iDiv, tmpB, rainS);
      els.weatherHourly.appendChild(chip);
    });
  }

  if (els.weatherDaily) {
    els.weatherDaily.replaceChildren();
    state.daily.forEach((d, idx) => {
      const card = document.createElement("div");
      card.className = "weather-day-card";
      const dWmo = describeWmoCodeVi(d.code);

      const top = document.createElement("div");
      top.className = "wd-top";
      const daySpan = document.createElement("span");
      daySpan.textContent = `${dWmo.icon} ${formatViDayLabel(d.date, idx)}`;
      const tempSpan = document.createElement("span");
      tempSpan.className = "wd-temp";
      tempSpan.textContent = `${Math.round(d.tMin)}° – ${Math.round(d.tMax)}°C`;
      top.append(daySpan, tempSpan);

      const desc = document.createElement("div");
      desc.className = "meta";
      desc.textContent = dWmo.text;

      const rain = document.createElement("div");
      rain.className = "wd-rain";
      rain.textContent = `Mưa: ${d.rainSum.toFixed(1)} mm (${d.rainProbMax}%) • Gió ${Math.round(d.windMax)} km/h`;

      card.append(top, desc, rain);
      els.weatherDaily.appendChild(card);
    });
  }
}

async function fetchVietnamWeather(manual = false) {
  const loc = getSelectedWeatherLocation();
  if (els.btnRefreshWeather) els.btnRefreshWeather.disabled = true;
  if (manual && els.weatherUpdated) els.weatherUpdated.textContent = "Đang tải...";
  try {
    const [lat, lng] = loc.coords;
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m` +
      `&hourly=temperature_2m,precipitation_probability,precipitation,weather_code` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max` +
      `&timezone=Asia%2FHo_Chi_Minh&forecast_days=4`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const cur = data.current || {};
    const hourlyTimes = data.hourly?.time || [];
    const curHourPrefix = String(cur.time || "").slice(0, 13);
    let startIdx = hourlyTimes.findIndex((t) => t.startsWith(curHourPrefix));
    if (startIdx < 0) startIdx = 0;

    const next24 = [];
    for (let i = startIdx; i < Math.min(startIdx + 24, hourlyTimes.length); i++) {
      next24.push({
        hourLabel: hourlyTimes[i].slice(11, 16),
        temp: Number(data.hourly.temperature_2m?.[i] ?? 0),
        rainProb: Number(data.hourly.precipitation_probability?.[i] ?? 0),
        rainMm: Number(data.hourly.precipitation?.[i] ?? 0),
        code: Number(data.hourly.weather_code?.[i] ?? 0)
      });
    }

    const hourlyRain24h = next24.reduce((s, h) => s + h.rainMm, 0);
    const maxHourlyRain = next24.reduce((m, h) => Math.max(m, h.rainMm), 0);
    const daily0Rain = Number(data.daily?.precipitation_sum?.[0] ?? 0);
    const rain24h = Math.max(hourlyRain24h, daily0Rain);

    const daily = (data.daily?.time || []).map((date, idx) => ({
      date,
      code: Number(data.daily.weather_code?.[idx] ?? 0),
      tMax: Number(data.daily.temperature_2m_max?.[idx] ?? 0),
      tMin: Number(data.daily.temperature_2m_min?.[idx] ?? 0),
      rainSum: Number(data.daily.precipitation_sum?.[idx] ?? 0),
      rainProbMax: Number(data.daily.precipitation_probability_max?.[idx] ?? 0),
      windMax: Number(data.daily.wind_speed_10m_max?.[idx] ?? 0)
    }));

    latestWeatherState = {
      locationName: loc.name,
      temp: Number(cur.temperature_2m ?? 0),
      feelsLike: Number(cur.apparent_temperature ?? cur.temperature_2m ?? 0),
      humidity: Number(cur.relative_humidity_2m ?? 0),
      windSpeed: Number(cur.wind_speed_10m ?? 0),
      windGusts: Number(cur.wind_gusts_10m ?? 0),
      rainNow: Number(cur.rain ?? cur.precipitation ?? 0),
      weatherCode: Number(cur.weather_code ?? 0),
      rain24h,
      maxHourlyRain,
      hourly: next24.slice(0, 10),
      daily,
      updatedTimeVi: new Date().toLocaleTimeString("vi-VN"),
      updatedDateHour: curHourPrefix
    };

    renderVietnamWeatherUI(latestWeatherState);
    if (typeof scheduleTelemetryRender === "function") scheduleTelemetryRender();
  } catch (err) {
    console.warn("Open-Meteo lỗi:", err);
    if (els.weatherAlertTitle) {
      els.weatherAlertTitle.textContent = "⚠️ Chưa tải được bản tin thời tiết Open-Meteo";
    }
    if (els.weatherAlertDesc) {
      els.weatherAlertDesc.textContent = "Kiểm tra kết nối mạng rồi bấm 🔄 Cập nhật.";
    }
  } finally {
    if (els.btnRefreshWeather) els.btnRefreshWeather.disabled = false;
  }
}

function initWeatherForecast() {
  if (els.selectWeatherLoc) {
    els.selectWeatherLoc.addEventListener("change", () => fetchVietnamWeather(true));
  }
  if (els.btnRefreshWeather) {
    els.btnRefreshWeather.addEventListener("click", () => fetchVietnamWeather(true));
  }
  fetchVietnamWeather(false);
  clearInterval(weatherRefreshTimer);
  weatherRefreshTimer = setInterval(() => fetchVietnamWeather(false), 15 * 60 * 1000);
}

// ===================== 12. TRỢ LÝ CHAT AI GOOGLE GEMINI (KHÔNG DÙNG CLAUDE / SK-) =====================
const GEMINI_STORAGE_KEY = "pwa_link_gemini_api_key";
const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];
let localGeminiKey = "";
let syncedGeminiKey = "";
const geminiChatHistory = [];
let geminiBusy = false;

try {
  const saved = localStorage.getItem(GEMINI_STORAGE_KEY) || "";
  if (saved && !/^sk-/i.test(saved.trim())) localGeminiKey = saved.trim();
} catch (_) {}

function getActiveGeminiKey() {
  const candidate = (syncedGeminiKey || localGeminiKey || "").trim();
  if (!candidate || /^sk-/i.test(candidate)) return "";
  return candidate;
}

function updateGeminiStatusBadge() {
  if (!els.geminiStatusBadge) return;
  const hasKey = Boolean(getActiveGeminiKey());
  els.geminiStatusBadge.textContent = hasKey
    ? "🟢 Gemini AI đang kết nối"
    : "⚡ Chế độ trợ lý nội bộ (Admin gắn Gemini Key)";
}

function buildGeminiSystemPrompt() {
  const weatherLine = latestWeatherState
    ? `Thời tiết tại ${latestWeatherState.locationName}: ${Math.round(latestWeatherState.temp)}°C, ${describeWmoCodeVi(latestWeatherState.weatherCode).text}, độ ẩm ${Math.round(latestWeatherState.humidity)}%, mưa hiện tại ${latestWeatherState.rainNow.toFixed(1)} mm/h, dự báo mưa 24h tới ${latestWeatherState.rain24h.toFixed(1)} mm.`
    : "Chưa có dữ liệu thời tiết Open-Meteo.";

  const sensorLine = espOnline && hasFreshTelemetry
    ? `Cảm biến trạm: Mực nước=${liveState.water === 1 ? "NGẬP NƯỚC" : "AN TOÀN"}, Độ ẩm đất=${liveState.soil}%, Rung chấn=${Number(liveState.accel || 0).toFixed(2)} m/s², Vật cản=${liveState.dist} cm, AI=${toViStatus(liveState.aiAlert)}.`
    : "ESP32 hiện đang ngoại tuyến hoặc chưa nhận đủ gói đo từ UNO.";

  const fusionLine = (typeof lastFusionResult !== "undefined" && lastFusionResult)
    ? `Chỉ số rủi ro hợp nhất đa kênh: ${lastFusionResult.score}/100 (${lastFusionResult.formulaNote})`
    : "Cơ chế quyết định: Hợp nhất trọng số Mực nước + Độ ẩm đất + Rung chấn LSM6DS3 + Camera AI + Mưa KTTV (ngưỡng ≥70/100 mới kết luận NGUY HIỂM để chống báo giả đơn kênh).";

  const safeList = SAFE_POINTS.map((p) => `${p.name} (${p.note})`).join("; ");

  return [
    "Bạn là Trợ lý AI Google Gemini chính thức của hệ thống cảnh báo sạt lở & ngập lụt ROBOT PWA-LINK tại Quảng Uyên, Cao Bằng.",
    "Trả lời bằng tiếng Việt ngắn gọn, rõ ràng, dễ hiểu cho người dân và học sinh/giám khảo KHKT.",
    "Luôn ưu tiên an toàn tính mạng: khi có nguy cơ sạt lở/ngập lụt nghiêm trọng, nhắc di chuyển tới điểm cao ráo hoặc gọi Cứu hộ 114 / Cấp cứu 115.",
    `Dữ liệu thực tế hiện tại — ${sensorLine}`,
    fusionLine,
    weatherLine,
    `Điểm sơ tán tham khảo quanh Quảng Uyên: ${safeList}.`
  ].join("\n");
}

function buildLocalAiReply(userMessage) {
  const q = String(userMessage || "").toLowerCase();
  const weatherAlert = latestWeatherState
    ? evaluateVietnamWeatherAlert(latestWeatherState, liveState.soil || 0, liveState.water === 1)
    : null;

  if (/thời tiết|mưa|nắng|nhiệt độ|bão|dự báo/.test(q)) {
    if (!latestWeatherState) {
      return "Hiện chưa tải xong bản tin Open-Meteo. Bạn bấm 🔄 Cập nhật ở thẻ Dự báo thời tiết phía trên để xem chi tiết nhé.";
    }
    const wmo = describeWmoCodeVi(latestWeatherState.weatherCode);
    return `🌦️ **Thời tiết tại ${latestWeatherState.locationName}:** ${wmo.icon} ${wmo.text}, **${Math.round(latestWeatherState.temp)}°C**, độ ẩm **${Math.round(latestWeatherState.humidity)}%**, mưa 24h tới ~**${latestWeatherState.rain24h.toFixed(1)} mm**.\n${weatherAlert.title}`;
  }

  if (/hợp nhất|thuật toán|báo giả|tại sao|điểm rủi ro|chỉ số|kết luận/.test(q)) {
    const fRes = (typeof lastFusionResult !== "undefined" && lastFusionResult) ? lastFusionResult : null;
    if (fRes) {
      return `🛡️ **Phân tích Hợp nhất Đa cảm biến & AI:**\n• Chỉ số rủi ro hiện tại: **${fRes.score}/100**\n• Kết luận: **${fRes.level === "danger" ? "NGUY HIỂM" : (fRes.level === "warn" ? "CHÚ Ý" : "AN TOÀN")}**\n• Giải thích: ${fRes.formulaNote}`;
    }
    return "🛡️ **Thuật toán Hợp nhất Đa kênh PWA-LINK:** Hệ thống tích hợp **Mực nước XKC-Y25-V + Độ ẩm đất + Rung chấn LSM6DS3 + Camera AI + Dự báo mưa KTTV** trên thang rủi ro `0–100`. Nếu chỉ riêng Camera AI nghi ngờ trong khi Nước/Đất/Rung đều khô & tĩnh, hệ thống chỉ cảnh báo vàng **CHÚ Ý (38/100)** để triệt tiêu báo động giả; chỉ khi tổng điểm đồng thuận **≥ 70/100** mới kích hoạt còi & loa sơ tán.";
  }

  if (/cảm biến|đo|nước|độ ẩm|rung|robot|trạm/.test(q)) {
    if (!espOnline || !hasFreshTelemetry) {
      return "📡 Trạm ESP32 hiện chưa gửi gói đo mới lên Firebase. Hãy kiểm tra nguồn Arduino UNO & ESP32-S3 rồi đợi 5 giây.";
    }
    const fTxt = (typeof lastFusionResult !== "undefined" && lastFusionResult) ? `\n• Chỉ số rủi ro hợp nhất: **${lastFusionResult.score}/100**` : "";
    return `📊 **Thông số thực tế từ Robot PWA-LINK:**\n• Mực nước: **${liveState.water === 1 ? "NGẬP NƯỚC" : "AN TOÀN"}**\n• Độ ẩm đất: **${liveState.soil}%** (${toViSoilStatus(liveState.soil >= 80, liveState.soil >= 60)})\n• Rung chấn: **${Number(liveState.accel || 0).toFixed(2)} m/s²**\n• Vật cản siêu âm: **${liveState.dist} cm**${fTxt}`;
  }

  if (/sơ tán|an toàn|điểm|bản đồ|gps|tránh/.test(q)) {
    const names = SAFE_POINTS.map((p) => `• ${p.icon} **${p.name}**`).join("\n");
    return `📍 **Các điểm sơ tán an toàn mặc định tại Quảng Uyên:**\n${names}\nBạn có thể bấm nút **📍 Vị trí & gợi ý gần tôi** hoặc **🆘 SOS KHẨN CẤP** để tìm trường học / bệnh viện / UBND trong bán kính 5 km quanh bạn.`;
  }

  if (/thoát hiểm|kỹ năng|sạt lở|lũ quét|114|115/.test(q)) {
    return "🛟 **Kỹ năng an toàn khi có nguy cơ sạt lở / lũ quét:**\n1. Lập tức rời khỏi chân taluy, khe suối, nhà có vết nứt tường hoặc nước suối đục bất thường.\n2. Không lội qua ngầm tràn khi nước chảy xiết.\n3. Di chuyển lên điểm cao ráo (trường học, UBND, nhà văn hóa), bấm **🆘 SOS KHẨN CẤP** hoặc gọi ngay **114 / 115**.";
  }

  return "✨ Mình đang chạy ở **Chế độ Trợ lý nội bộ** (chưa gắn Google Gemini API Key). Bạn có thể hỏi nhanh về **thời tiết/mưa 24h**, **số đo cảm biến**, **điểm sơ tán**, hoặc **kỹ năng thoát hiểm**; hoặc Quản trị viên bấm ⚙️ để dán **Gemini API Key (AIza...)** mở khóa hội thoại AI đầy đủ!";
}

async function callGeminiChat(userMessage) {
  const apiKey = getActiveGeminiKey();
  if (!apiKey) {
    return { text: buildLocalAiReply(userMessage), fromGemini: false };
  }

  const contents = [
    ...geminiChatHistory.slice(-8),
    { role: "user", parts: [{ text: userMessage }] }
  ];
  const payload = {
    system_instruction: { parts: [{ text: buildGeminiSystemPrompt() }] },
    contents,
    generationConfig: { temperature: 0.4, maxOutputTokens: 600 }
  };

  let lastErr = null;
  for (const model of GEMINI_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error?.message || `HTTP ${res.status}`;
        if (res.status === 404) {
          lastErr = new Error(msg);
          continue; // Thử model dự phòng tiếp theo
        }
        throw new Error(`HTTP_${res.status}: ${msg}`);
      }
      const reply = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
      if (!reply) throw new Error("Gemini không trả về nội dung.");

      geminiChatHistory.push({ role: "user", parts: [{ text: userMessage }] });
      geminiChatHistory.push({ role: "model", parts: [{ text: reply }] });
      if (geminiChatHistory.length > 16) geminiChatHistory.splice(0, geminiChatHistory.length - 16);
      return { text: reply, fromGemini: true, model };
    } catch (err) {
      lastErr = err;
      if (!String(err?.message || "").includes("404")) break;
    }
  }

  const errText = String(lastErr?.message || "");
  if (errText.includes("HTTP_400") || errText.includes("HTTP_403") || /API key/i.test(errText)) {
    return {
      text: `⚠️ Gemini API Key chưa hợp lệ hoặc bị giới hạn quyền. Đang chuyển sang trả lời nội bộ:\n\n${buildLocalAiReply(userMessage)}`,
      fromGemini: false
    };
  }
  if (errText.includes("HTTP_429")) {
    return {
      text: `⏳ Gemini API đang tạm quá tải lượt gọi miễn phí (429). Đang dùng trợ lý nội bộ:\n\n${buildLocalAiReply(userMessage)}`,
      fromGemini: false
    };
  }
  return {
    text: `⚠️ Tạm thời không kết nối được Gemini (${errText || "lỗi mạng"}). Trả lời nội bộ:\n\n${buildLocalAiReply(userMessage)}`,
    fromGemini: false
  };
}

function renderFormattedTextSafe(container, rawText) {
  const lines = String(rawText || "").split("\n");
  lines.forEach((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    parts.forEach((part) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        const b = document.createElement("strong");
        b.textContent = part.slice(2, -2);
        container.appendChild(b);
      } else {
        container.appendChild(document.createTextNode(part));
      }
    });
    if (lineIdx < lines.length - 1) {
      container.appendChild(document.createElement("br"));
    }
  });
}

function appendChatMessage(role, text) {
  if (!els.aiChatMessages) return null;
  const div = document.createElement("div");
  div.className = `chat-msg ${role === "user" ? "chat-msg-user" : "chat-msg-ai"}`;
  renderFormattedTextSafe(div, text);
  els.aiChatMessages.appendChild(div);
  els.aiChatMessages.scrollTop = els.aiChatMessages.scrollHeight;
  return div;
}

async function handleSendAiChat(promptText) {
  const msg = String(promptText || "").trim();
  if (!msg || geminiBusy) return;
  geminiBusy = true;
  if (els.btnSendAiChat) els.btnSendAiChat.disabled = true;
  if (els.inputAiChat) els.inputAiChat.value = "";

  appendChatMessage("user", msg);
  const thinkingNode = appendChatMessage("ai", "⏳ Đang suy nghĩ...");
  try {
    const result = await callGeminiChat(msg);
    if (thinkingNode) {
      thinkingNode.replaceChildren();
      renderFormattedTextSafe(thinkingNode, result.text);
      if (els.aiChatMessages) els.aiChatMessages.scrollTop = els.aiChatMessages.scrollHeight;
    }
  } finally {
    geminiBusy = false;
    if (els.btnSendAiChat) els.btnSendAiChat.disabled = false;
  }
}

function initGeminiChat() {
  updateGeminiStatusBadge();
  if (els.aiChatMessages && els.aiChatMessages.children.length === 0) {
    appendChatMessage(
      "ai",
      "Xin chào! Mình là **Trợ lý AI Google Gemini** của **PWA-LINK**. Bạn có thể hỏi về **dự báo mưa lũ Việt Nam**, **số đo cảm biến**, **điểm sơ tán** hoặc **kỹ năng thoát hiểm sạt lở**!"
    );
  }

  const toggleChat = (open) => {
    if (!els.aiChatPanel) return;
    const next = typeof open === "boolean" ? open : !els.aiChatPanel.classList.contains("open");
    els.aiChatPanel.classList.toggle("open", next);
    els.btnOpenChat?.setAttribute("aria-expanded", String(next));
    if (next) els.inputAiChat?.focus();
  };

  if (els.btnOpenChat) els.btnOpenChat.addEventListener("click", () => toggleChat());
  if (els.btnCloseChat) els.btnCloseChat.addEventListener("click", () => toggleChat(false));

  if (els.aiChatChips) {
    els.aiChatChips.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-prompt]");
      if (!btn) return;
      handleSendAiChat(btn.getAttribute("data-prompt"));
    });
  }

  if (els.aiChatForm) {
    els.aiChatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      handleSendAiChat(els.inputAiChat?.value || "");
    });
  }

  if (els.btnGeminiSettings) {
    els.btnGeminiSettings.addEventListener("click", () => {
      if (!requireAdmin("geminiSettings")) return;
      if (!els.geminiKeyPanel) return;
      els.geminiKeyPanel.hidden = !els.geminiKeyPanel.hidden;
      if (!els.geminiKeyPanel.hidden && els.inputGeminiKey) {
        els.inputGeminiKey.value = getActiveGeminiKey();
        if (els.geminiKeyStatus) els.geminiKeyStatus.textContent = "";
      }
    });
  }

  if (els.btnSaveGeminiKey) {
    els.btnSaveGeminiKey.addEventListener("click", async () => {
      if (!requireAdmin("saveGeminiKey")) return;
      const key = String(els.inputGeminiKey?.value || "").trim();
      if (!key) {
        if (els.geminiKeyStatus) els.geminiKeyStatus.textContent = "⚠️ Vui lòng dán Gemini API Key (AIza...).";
        return;
      }
      if (/^sk-/i.test(key)) {
        if (els.geminiKeyStatus) els.geminiKeyStatus.textContent = "❌ Chỉ hỗ trợ Google Gemini API Key (AIza...), không dùng key sk- của Claude!";
        return;
      }
      localGeminiKey = key;
      try { localStorage.setItem(GEMINI_STORAGE_KEY, key); } catch (_) {}

      if (els.chkSyncGeminiFb?.checked && db) {
        try {
          await set(ref(db, "app_config/gemini_api_key"), key);
          syncedGeminiKey = key;
          if (els.geminiKeyStatus) els.geminiKeyStatus.textContent = "✅ Đã lưu Key & đồng bộ lên Firebase!";
        } catch (err) {
          console.warn("Lưu /app_config/gemini_api_key lỗi:", err);
          if (els.geminiKeyStatus) els.geminiKeyStatus.textContent = "✅ Đã lưu Key trên máy này (Firebase cần mở quyền /app_config).";
        }
      } else if (els.geminiKeyStatus) {
        els.geminiKeyStatus.textContent = "✅ Đã lưu Gemini API Key trên trình duyệt này!";
      }
      updateGeminiStatusBadge();
    });
  }

  if (els.btnClearGeminiKey) {
    els.btnClearGeminiKey.addEventListener("click", async () => {
      if (!requireAdmin("clearGeminiKey")) return;
      localGeminiKey = "";
      syncedGeminiKey = "";
      if (els.inputGeminiKey) els.inputGeminiKey.value = "";
      try { localStorage.removeItem(GEMINI_STORAGE_KEY); } catch (_) {}
      if (db) {
        try { await remove(ref(db, "app_config/gemini_api_key")); } catch (_) {}
      }
      if (els.geminiKeyStatus) els.geminiKeyStatus.textContent = "🗑️ Đã xóa Gemini API Key.";
      updateGeminiStatusBadge();
    });
  }
}

function initNetworkResilience() {
  const syncNetBanner = () => {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (els.netOfflineBanner) els.netOfflineBanner.hidden = !offline;
    if (!offline && typeof fetchVietnamWeather === "function" && !latestWeatherState) {
      fetchVietnamWeather(false);
    }
  };
  window.addEventListener("online", syncNetBanner);
  window.addEventListener("offline", syncNetBanner);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncNetBanner();
      if (!demoMode) scheduleTelemetryRender();
      requestAnimationFrame(() => { map?.invalidateSize(); sensorChart?.resize(); });
    }
  });
  syncNetBanner();
}

// Khởi chạy ứng dụng
initNetworkResilience();
initApkDownloadUI();
initWeatherForecast();
initGeminiChat();
initFirebase();
