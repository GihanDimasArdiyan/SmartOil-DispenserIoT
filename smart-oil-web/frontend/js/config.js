export const DESKTOP_BREAKPOINT = 1024;
export const DONUT_CIRCUMFERENCE = 2 * Math.PI * 28; // r = 28 -> 175.93
export const SIDEBAR_STORAGE_KEY = "smartoil_sidebar_collapsed";

export const VIEW_META = {
  dashboard: {
    title: "Dashboard",
    subtitle: "",
  },
  reports: {
    title: "Laporan & Log Aktivitas",
    subtitle: "",
  },
  calibration: {
    title: "Kalibrasi Debit Pompa",
    subtitle: "",
  },
};

export const appState = {
  activeView: "dashboard",
  activeReportTab: "sessions",
  deviceOnline: false,
  pumpRunning: false,
  currentMlps: 13.75,
  allSessions: [],
  allEvents: [],
};
