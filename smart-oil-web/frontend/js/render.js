import { DONUT_CIRCUMFERENCE, appState } from "./config.js";
import { el, formatDate, setHidden, setText, statusMeta } from "./dom.js";

export function updateEstimatedDuration(targetMl) {
  const ml = Number(targetMl || 0);
  const sec =
    ml > 0 && appState.currentMlps > 0 ? ml / appState.currentMlps : 0;
  setText("heroEstDuration", `${sec.toFixed(1).replace(".", ",")} detik`);
}

export function renderWsBadge(connected) {
  const badge = el("wsBadge");
  if (!badge) return;

  badge.textContent = "";
  const dot = document.createElement("span");
  dot.className = connected
    ? "w-1.5 h-1.5 rounded-full bg-emerald-600"
    : "w-1.5 h-1.5 rounded-full bg-red-600";

  badge.className = connected
    ? "hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700"
    : "hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-red-200 bg-red-50 text-red-700";

  badge.append(
    dot,
    document.createTextNode(connected ? "Server OK" : "Server Putus"),
  );
}

export function renderDeviceBadge(online) {
  appState.deviceOnline = Boolean(online);
  const badge = el("deviceBadge");
  if (badge) {
    badge.textContent = "";
    const dot = document.createElement("span");
    dot.className = appState.deviceOnline
      ? "w-1.5 h-1.5 rounded-full bg-emerald-600"
      : "w-1.5 h-1.5 rounded-full bg-red-600";

    badge.className = appState.deviceOnline
      ? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700"
      : "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-red-200 bg-red-50 text-red-700";

    badge.append(
      dot,
      document.createTextNode(
        appState.deviceOnline ? "ESP32 Online" : "ESP32 Offline",
      ),
    );
  }

  const disabled = !appState.deviceOnline || appState.pumpRunning;
  if (el("btnStart")) el("btnStart").disabled = disabled;
  if (el("btnManualDebit")) el("btnManualDebit").disabled = disabled;
}

export function renderDeviceState(s) {
  if (!s) return;
  appState.pumpRunning = Boolean(s.pump);
  appState.currentMlps = Number(s.mlps || 13.75);

  const target = Number(s.target || 0);
  const volume = Number(s.volume || 0);
  const pct = target > 0 ? Math.min(100, (volume / target) * 100) : 0;

  setText("volNow", Math.round(volume).toLocaleString("id-ID"));
  setText("volTarget", target.toLocaleString("id-ID"));
  setText("heroPct", `${Math.round(pct)}%`);
  setText("statusText", s.statusText || "SIAP");

  const mlpsStr = appState.currentMlps.toFixed(2);
  setText("heroMlps", mlpsStr);
  setText("sidebarMlps", mlpsStr);
  setText("calCurrentMlps", mlpsStr);
  setText("sidebarIpText", s.ip || "-");

  const progressBar = el("progressBar");
  if (progressBar) progressBar.style.width = `${pct.toFixed(1)}%`;
  el("progressTrack")?.setAttribute("aria-valuenow", Math.round(pct));

  const pumpBadge = el("pumpBadge");
  if (pumpBadge) {
    pumpBadge.textContent = "";
    const pDot = document.createElement("span");
    pDot.className = appState.pumpRunning
      ? "w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"
      : "w-1.5 h-1.5 rounded-full bg-slate-400";

    pumpBadge.className = appState.pumpRunning
      ? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-300 bg-amber-50 text-amber-800"
      : "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 bg-white text-slate-700";

    pumpBadge.append(
      pDot,
      document.createTextNode(appState.pumpRunning ? "Pompa ON" : "Pompa OFF"),
    );
  }

  const disabled = !appState.deviceOnline || appState.pumpRunning;
  if (el("btnStart")) el("btnStart").disabled = disabled;
  if (el("btnManualDebit")) el("btnManualDebit").disabled = disabled;

  const targetInput = el("targetInput");
  if (targetInput && document.activeElement !== targetInput) {
    if (target > 0) targetInput.value = target;
    updateEstimatedDuration(targetInput.value || target);
  }

  const canCal = Boolean(s.canCal) && !appState.pumpRunning;
  const runSec = (Number(s.lastRunMs || 0) / 1000).toFixed(2);

  setHidden("calReadyBanner", !canCal);
  setHidden("sidebarCalDot", !canCal);
  setHidden("calActualBox", !canCal);
  setHidden("calActualLocked", canCal);

  const calBadge = el("calActualBadge");
  if (canCal) {
    setText("bannerRunSec", runSec);
    setText("lastRunSec", runSec);
    if (calBadge) {
      calBadge.textContent = "Siap Dikalibrasi";
      calBadge.className =
        "px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800";
    }
  } else if (calBadge) {
    calBadge.textContent = "Menunggu Sesi";
    calBadge.className =
      "px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600";
  }
}

export function renderSummary(s) {
  if (!s) return;
  setText("kpiTodayMl", Number(s.today_ml).toLocaleString("id-ID"));
  setText("kpiTodaySessions", s.today_sessions);
  setText("kpiAllMl", Number(s.all_time_ml).toLocaleString("id-ID"));
  setText("kpiAllSessions", s.all_time_sessions);

  const faults = Number(s.today_faults || 0);
  setText("sidebarFaultBadge", faults);
  setHidden("sidebarFaultBadge", faults === 0);
}

export function renderDonut(sessions) {
  const total = sessions.length;
  const okCount = sessions.filter((r) => r.status === "SELESAI").length;
  const cancelCount = sessions.filter((r) => r.status === "DIBATALKAN").length;
  const faultCount = sessions.filter(
    (r) => r.status === "TIDAK_ADA_ALIRAN",
  ).length;

  const okPct = total ? Math.round((okCount / total) * 100) : 0;
  const cancelPct = total ? Math.round((cancelCount / total) * 100) : 0;
  const faultPct = total ? Math.max(0, 100 - okPct - cancelPct) : 0;

  setText("donutTotalBadge", `${total} sesi`);
  setText("donutCenterPct", `${okPct}%`);
  setText("statSuccessCount", okCount);
  setText("statSuccessPct", `${okPct}%`);
  setText("statCancelCount", cancelCount);
  setText("statCancelPct", `${cancelPct}%`);
  setText("statFaultCount", faultCount);
  setText("statFaultPct", `${faultPct}%`);

  const lenOk = total ? (okCount / total) * DONUT_CIRCUMFERENCE : 0;
  const lenCancel = total ? (cancelCount / total) * DONUT_CIRCUMFERENCE : 0;
  const lenFault = total ? (faultCount / total) * DONUT_CIRCUMFERENCE : 0;

  el("donutSuccess")?.setAttribute(
    "stroke-dasharray",
    `${lenOk.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`,
  );
  el("donutSuccess")?.setAttribute("stroke-dashoffset", "0");

  el("donutCancel")?.setAttribute(
    "stroke-dasharray",
    `${lenCancel.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`,
  );
  el("donutCancel")?.setAttribute("stroke-dashoffset", (-lenOk).toFixed(2));

  el("donutFault")?.setAttribute(
    "stroke-dasharray",
    `${lenFault.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`,
  );
  el("donutFault")?.setAttribute(
    "stroke-dashoffset",
    (-(lenOk + lenCancel)).toFixed(2),
  );
}

export function renderRecentSessions(sessions) {
  const ul = el("recentSessionsList");
  if (!ul) return;
  ul.textContent = "";

  const recent = sessions.slice(0, 4);
  if (!recent.length) {
    const li = document.createElement("li");
    li.className = "py-8 text-center text-slate-400";
    li.textContent = "Belum ada sesi pengisian.";
    ul.appendChild(li);
    return;
  }

  recent.forEach((row) => {
    const li = document.createElement("li");
    li.className = "py-2.5 flex items-center justify-between gap-2";

    const left = document.createElement("div");
    const title = document.createElement("div");
    title.className = "font-bold text-slate-900";
    title.textContent = `${row.actual_ml} mL`;

    const sub = document.createElement("div");
    sub.className = "text-[11px] text-slate-500";
    sub.textContent = `Target ${row.target_ml} mL • ${formatDate(row.created_at)}`;
    left.append(title, sub);

    const meta = statusMeta(row.status);
    const badge = document.createElement("span");
    badge.className = `inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-full border shrink-0 ${meta.cls}`;
    const dot = document.createElement("span");
    dot.className = `w-1.5 h-1.5 rounded-full ${meta.dot}`;
    badge.append(dot, document.createTextNode(meta.label));

    li.append(left, badge);
    ul.appendChild(li);
  });
}

export function renderBarChart(sessions) {
  const container = el("volumeBarChart");
  if (!container) return;
  container.textContent = "";

  const recent = sessions.slice(0, 12).reverse();
  setHidden("chartEmptyNote", recent.length > 0);

  const rawMax = recent.reduce(
    (acc, r) =>
      Math.max(acc, Number(r.target_ml || 0), Number(r.actual_ml || 0)),
    1000,
  );
  const maxScale = Math.ceil(rawMax / 500) * 500;
  setText("chartScaleLabel", `Maks: ${maxScale.toLocaleString("id-ID")} mL`);

  const yAxis = el("chartYAxis");
  if (yAxis) {
    yAxis.textContent = "";
    [1, 0.75, 0.5, 0.25, 0].forEach((ratio) => {
      const span = document.createElement("span");
      span.textContent = Math.round(maxScale * ratio).toLocaleString("id-ID");
      yAxis.appendChild(span);
    });
  }

  const slots = Array.from({ length: 12 }, (_, idx) => recent[idx] || null);

  slots.forEach((item) => {
    const col = document.createElement("div");
    col.className = "flex flex-col items-center h-full gap-2";

    const track = document.createElement("div");
    track.className =
      "relative w-3.5 sm:w-4 flex-1 min-h-0 bg-[#e9f2f1] rounded-full overflow-hidden";

    if (item) {
      const targetPct = Math.min(
        100,
        (Number(item.target_ml) / maxScale) * 100,
      );
      const actualPct = Math.min(
        100,
        (Number(item.actual_ml) / maxScale) * 100,
      );

      track.title = `#${item.id} • Target: ${item.target_ml} mL • Aktual: ${item.actual_ml} mL (${item.status.replace(/_/g, " ")})`;

      const targetBar = document.createElement("div");
      targetBar.className =
        "absolute bottom-0 inset-x-0 bg-[#17968d] rounded-full transition-all duration-300";
      targetBar.style.height = `${targetPct.toFixed(1)}%`;

      const actualBar = document.createElement("div");
      const actualColor =
        item.status === "TIDAK_ADA_ALIRAN"
          ? "bg-[#e05a47]"
          : item.status === "DIBATALKAN"
            ? "bg-[#f5b727]"
            : "bg-[#0b5d56]";
      actualBar.className = `absolute bottom-0 inset-x-0 ${actualColor} rounded-full transition-all duration-300`;
      actualBar.style.height = `${actualPct.toFixed(1)}%`;

      track.append(targetBar, actualBar);
    }

    const label = document.createElement("span");
    label.className = "text-[10px] font-medium text-slate-500 tabular-nums";
    label.textContent = item ? `#${item.id}` : "—";

    col.append(track, label);
    container.appendChild(col);
  });
}

export function renderSessionsTable() {
  const tbody = el("sessionTableBody");
  if (!tbody) return;

  const query = (el("reportSearch")?.value || "").trim().toLowerCase();
  const statusFilter = el("statusFilter")?.value || "";

  const filtered = appState.allSessions.filter((row) => {
    if (statusFilter && row.status !== statusFilter) return false;
    if (!query) return true;
    return `${row.id} ${row.target_ml} ${row.actual_ml} ${row.status} ${row.created_at}`
      .toLowerCase()
      .includes(query);
  });

  tbody.textContent = "";

  if (!filtered.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "py-10 text-center text-sm text-slate-400";
    td.textContent = query
      ? "Tidak ada sesi yang cocok dengan pencarian."
      : "Belum ada data pengisian tersimpan.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  filtered.forEach((row) => {
    const tr = document.createElement("tr");
    tr.className = "hover:bg-slate-50/80 transition-colors";

    const cells = [
      { text: `#${row.id}`, cls: "py-3 pr-3 font-semibold text-slate-500" },
      {
        text: `${row.actual_ml} mL`,
        cls: "py-3 px-3 font-bold text-slate-900",
      },
      { text: `${row.target_ml} mL`, cls: "py-3 px-3 text-slate-600" },
      {
        text: `${(Number(row.duration_ms) / 1000).toFixed(1)} dtk`,
        cls: "py-3 px-3 text-slate-600",
      },
      { text: `${row.debit_mlps} mL/s`, cls: "py-3 px-3 text-slate-600" },
    ];

    cells.forEach((c) => {
      const td = document.createElement("td");
      td.className = c.cls;
      td.textContent = c.text;
      tr.appendChild(td);
    });

    const tdStatus = document.createElement("td");
    tdStatus.className = "py-3 px-3";
    const meta = statusMeta(row.status);
    const badge = document.createElement("span");
    badge.className = `inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-semibold rounded-full border ${meta.cls}`;
    const dot = document.createElement("span");
    dot.className = `w-1.5 h-1.5 rounded-full ${meta.dot}`;
    badge.append(dot, document.createTextNode(meta.label));
    tdStatus.appendChild(badge);

    const tdTime = document.createElement("td");
    tdTime.className =
      "py-3 pl-3 text-right text-xs text-slate-500 whitespace-nowrap";
    tdTime.textContent = formatDate(row.created_at);

    tr.append(tdStatus, tdTime);
    tbody.appendChild(tr);
  });
}

export function renderEventsList() {
  const ul = el("eventList");
  if (!ul) return;

  const query = (el("reportSearch")?.value || "").trim().toLowerCase();
  const filtered = appState.allEvents.filter((ev) => {
    if (!query) return true;
    return `${ev.event_code} ${ev.message} ${ev.created_at}`
      .toLowerCase()
      .includes(query);
  });

  ul.textContent = "";

  if (!filtered.length) {
    const li = document.createElement("li");
    li.className = "py-10 text-center text-sm text-slate-400";
    li.textContent = "Belum ada log aktivitas MQTT.";
    ul.appendChild(li);
    return;
  }

  filtered.forEach((ev) => {
    const li = document.createElement("li");
    li.className = "p-3.5 rounded-xl bg-slate-50 border border-slate-200/80";

    const head = document.createElement("div");
    head.className = "flex items-center justify-between gap-2 mb-1";

    const code = document.createElement("span");
    const isErr =
      ev.event_code === "gangguan_aliran" ||
      ev.event_code === "pengisian_batal";
    const isOk =
      ev.event_code === "pengisian_selesai" || ev.event_code === "kalibrasi_ok";
    code.className = isErr
      ? "text-xs font-bold text-red-700"
      : isOk
        ? "text-xs font-bold text-emerald-700"
        : "text-xs font-bold text-[#0b5d56]";
    code.textContent = ev.event_code.replace(/_/g, " ").toUpperCase();

    const ts = document.createElement("span");
    ts.className = "text-xs text-slate-400 tabular-nums";
    ts.textContent = formatDate(ev.created_at);
    head.append(code, ts);

    const msg = document.createElement("p");
    msg.className = "text-xs text-slate-600 leading-relaxed";
    msg.textContent = ev.message;

    li.append(head, msg);
    ul.appendChild(li);
  });
}
