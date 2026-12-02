import { appState } from "./config.js";
import { apiPost, connectWebSocket, fetchDashboardBundle } from "./api.js";
import { el, on, setText, showAlert } from "./dom.js";
import { initSidebar, switchReportTab, switchView } from "./sidebar.js";
import {
  renderBarChart,
  renderDeviceBadge,
  renderDeviceState,
  renderDonut,
  renderEventsList,
  renderRecentSessions,
  renderSessionsTable,
  renderSummary,
  renderWsBadge,
  updateEstimatedDuration,
} from "./render.js";

let brokerConnected = false;

function updateSidebarCompactStatus(isConnected, deviceIp = "-") {
  brokerConnected = Boolean(isConnected);
  setText("sidebarBrokerStatus", brokerConnected ? "Terhubung" : "Terputus");

  const compactDot = el("sidebarCompactDot");
  if (compactDot) {
    compactDot.className = brokerConnected
      ? "absolute top-2 right-2 w-2 h-2 rounded-full bg-emerald-400"
      : "absolute top-2 right-2 w-2 h-2 rounded-full bg-red-500";
  }

  el("sidebarStatusCompact")?.setAttribute(
    "title",
    `MQTT: ${brokerConnected ? "Terhubung" : "Terputus"} • IP: ${deviceIp}`,
  );
}

function updateExportLink() {
  const exportBtn = el("btnExportCsv");
  if (!exportBtn) return;
  const status = el("statusFilter")?.value || "";
  exportBtn.href = status
    ? `/api/reports/export.csv?status=${encodeURIComponent(status)}`
    : "/api/reports/export.csv";
}

async function loadReports() {
  updateExportLink();

  try {
    const bundle = await fetchDashboardBundle();

    if (bundle.state) {
      updateSidebarCompactStatus(
        bundle.state.broker_connected,
        bundle.state.data?.ip || "-",
      );
      renderDeviceBadge(bundle.state.online);
      renderDeviceState(bundle.state.data);
    }

    if (bundle.summary) {
      renderSummary(bundle.summary);
    }

    if (bundle.sessions) {
      appState.allSessions = bundle.sessions;
      renderDonut(appState.allSessions);
      renderRecentSessions(appState.allSessions);
      renderBarChart(appState.allSessions);
      renderSessionsTable();
    }

    if (bundle.events) {
      appState.allEvents = bundle.events;
      renderEventsList();
    }
  } catch (err) {
    console.error("[Load Reports Error]", err);
    showAlert("Gagal memuat data laporan dari server backend.", "error");
  }
}

function bindControls() {
  on("btnViewAllReports", "click", () => {
    switchView("reports");
    switchReportTab("sessions");
  });

  on("btnBannerGoCal", "click", () => switchView("calibration"));
  on("tabSessions", "click", () => switchReportTab("sessions"));
  on("tabEvents", "click", () => switchReportTab("events"));
  on("btnRefreshData", "click", loadReports);

  on("statusFilter", "change", () => {
    updateExportLink();
    renderSessionsTable();
  });

  on("reportSearch", "input", () => {
    renderSessionsTable();
    renderEventsList();
  });

  // Preset volume cepat
  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = Number(btn.dataset.preset);
      const input = el("targetInput");
      if (input) input.value = val;
      updateEstimatedDuration(val);
      apiPost("/api/commands/target", { value: val });
    });
  });

  on("targetInput", "input", () => {
    updateEstimatedDuration(el("targetInput")?.value);
  });

  on("targetInput", "change", () => {
    const val = Number(el("targetInput")?.value);
    if (val >= 0 && val <= 5000) {
      apiPost("/api/commands/target", { value: val });
    }
  });

  on("btnStart", "click", () => {
    const target = Number(el("targetInput")?.value);
    if (!Number.isInteger(target) || target < 1 || target > 5000) {
      showAlert("Masukkan target volume antara 1 sampai 5000 mL.", "error");
      return;
    }
    apiPost("/api/commands/start", { target });
  });

  on("btnStop", "click", () => {
    apiPost("/api/commands/stop");
  });

  on("btnCalActual", "click", async () => {
    const input = el("actualMlInput");
    const actual_ml = Number(input?.value);
    if (!actual_ml || actual_ml <= 0 || actual_ml > 5000) {
      showAlert("Volume asli harus antara 1 sampai 5000 mL.", "error");
      return;
    }
    const ok = await apiPost("/api/commands/calibrate-actual", { actual_ml });
    if (ok) {
      if (input) input.value = "";
      showAlert(
        "Perintah kalibrasi hasil gelas ukur dikirim ke ESP32.",
        "success",
      );
    }
  });

  on("btnManualDebit", "click", async () => {
    const input = el("manualMlpsInput");
    const value = Number(input?.value);
    if (!value || value < 1 || value > 200) {
      showAlert("Debit manual harus antara 1.0 sampai 200.0 mL/s.", "error");
      return;
    }
    const ok = await apiPost("/api/commands/debit", { value });
    if (ok) {
      if (input) input.value = "";
      showAlert("Debit pompa manual dikirim ke ESP32.", "success");
    }
  });
}

function bootstrap() {
  initSidebar();
  bindControls();

  connectWebSocket({
    onOpen: () => renderWsBadge(true),
    onClose: () => renderWsBadge(false),
    onMessage: (msg) => {
      if (msg.type === "availability") {
        renderDeviceBadge(msg.online);
      } else if (msg.type === "state") {
        renderDeviceBadge(msg.online);
        renderDeviceState(msg.data);
        updateSidebarCompactStatus(brokerConnected, msg.data?.ip || "-");
      } else if (msg.type === "event") {
        loadReports();
      }
    },
  });

  loadReports();
}

bootstrap();
