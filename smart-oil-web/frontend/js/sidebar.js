import {
  DESKTOP_BREAKPOINT,
  SIDEBAR_STORAGE_KEY,
  VIEW_META,
  appState,
} from "./config.js";
import { el, on, setHidden, setText } from "./dom.js";

const isDesktop = () => window.innerWidth >= DESKTOP_BREAKPOINT;

function syncSidebarA11y() {
  const sidebar = el("sidebar");
  const desktopBtn = el("btnDesktopToggle");
  const mobileBtn = el("btnMobileOpen");
  if (!sidebar) return;

  if (isDesktop()) {
    const isExpanded = !document.body.classList.contains(
      "sidebar-desktop-collapsed",
    );
    desktopBtn?.setAttribute("aria-expanded", String(isExpanded));
    desktopBtn?.setAttribute(
      "title",
      isExpanded ? "Perkecil Sidebar" : "Perluas Sidebar",
    );

    // Di desktop, sidebar tetap terlihat (mini icon rail) sehingga selalu interaktif
    if ("inert" in sidebar) sidebar.inert = false;
    sidebar.removeAttribute("aria-hidden");
  } else {
    const isOpen = document.body.classList.contains("sidebar-mobile-open");

    // Pindahkan fokus keluar dari drawer mobile sebelum ditutup
    if (!isOpen && sidebar.contains(document.activeElement)) {
      if (mobileBtn) {
        mobileBtn.focus({ preventScroll: true });
      } else if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }

    mobileBtn?.setAttribute("aria-expanded", String(isOpen));
    if ("inert" in sidebar) {
      sidebar.inert = !isOpen;
      sidebar.removeAttribute("aria-hidden");
    } else {
      sidebar.setAttribute("aria-hidden", String(!isOpen));
    }
  }
}

export function setMobileSidebar(open) {
  document.body.classList.toggle("sidebar-mobile-open", open);
  setHidden("sidebarBackdrop", !open);
  syncSidebarA11y();
}

export function setDesktopSidebarCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-desktop-collapsed", collapsed);
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Abaikan jika storage diblokir browser
  }
  syncSidebarA11y();
}

export function toggleDesktopSidebar() {
  const nextCollapsed = !document.body.classList.contains(
    "sidebar-desktop-collapsed",
  );
  setDesktopSidebarCollapsed(nextCollapsed);
}

export function switchView(viewName) {
  if (!VIEW_META[viewName]) return;
  appState.activeView = viewName;

  Object.keys(VIEW_META).forEach((key) => {
    setHidden(`view-${key}`, key !== viewName);
  });

  document.querySelectorAll("[data-view]").forEach((btn) => {
    const active = btn.dataset.view === viewName;
    btn.classList.toggle("active", active);
    if (active) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });

  setText("pageTitle", VIEW_META[viewName].title);
  setText("pageSubtitle", VIEW_META[viewName].subtitle);

  if (!isDesktop()) {
    setMobileSidebar(false);
  }
}

export function switchReportTab(tab) {
  appState.activeReportTab = tab;
  const isSessions = tab === "sessions";

  setHidden("panelSessions", !isSessions);
  setHidden("panelEvents", isSessions);
  setHidden("statusFilter", !isSessions);

  el("tabSessions")?.setAttribute("aria-selected", String(isSessions));
  el("tabEvents")?.setAttribute("aria-selected", String(!isSessions));

  const activeCls =
    "px-3.5 py-1.5 text-xs sm:text-sm font-bold rounded-lg bg-white text-slate-900 shadow-sm";
  const idleCls =
    "px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg text-slate-600 hover:text-slate-900";

  if (el("tabSessions"))
    el("tabSessions").className = isSessions ? activeCls : idleCls;
  if (el("tabEvents"))
    el("tabEvents").className = !isSessions ? activeCls : idleCls;
}

export function initSidebar() {
  try {
    const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (saved === "1") {
      document.body.classList.add("sidebar-desktop-collapsed");
    }
  } catch {
    // Abaikan
  }

  syncSidebarA11y();

  on("btnDesktopToggle", "click", toggleDesktopSidebar);
  on("btnMobileOpen", "click", () => setMobileSidebar(true));
  on("btnMobileClose", "click", () => setMobileSidebar(false));
  on("sidebarBackdrop", "click", () => setMobileSidebar(false));

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !isDesktop()) {
      setMobileSidebar(false);
    }
  });

  window.addEventListener("resize", () => {
    if (isDesktop()) {
      document.body.classList.remove("sidebar-mobile-open");
      setHidden("sidebarBackdrop", true);
    }
    syncSidebarA11y();
  });
}
