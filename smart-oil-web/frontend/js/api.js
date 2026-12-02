import { showAlert } from "./dom.js";

export async function apiPost(url, payload = {}) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      showAlert(
        data.message || "Gagal mengirim perintah ke perangkat.",
        "error",
      );
      return null;
    }
    return data;
  } catch (err) {
    console.error("[API POST Error]", url, err);
    showAlert("Tidak dapat menjangkau server backend FastAPI.", "error");
    return null;
  }
}

export async function fetchDashboardBundle() {
  const [stateRes, sumRes, sesRes, evtRes] = await Promise.all([
    fetch("/api/state"),
    fetch("/api/summary"),
    fetch("/api/sessions?limit=50"),
    fetch("/api/events?limit=40"),
  ]);

  return {
    state: stateRes.ok ? await stateRes.json() : null,
    summary: sumRes.ok ? await sumRes.json() : null,
    sessions: sesRes.ok ? (await sesRes.json()).items || [] : null,
    events: evtRes.ok ? (await evtRes.json()).items || [] : null,
  };
}

export function connectWebSocket({ onOpen, onClose, onMessage }) {
  const proto = location.protocol === "https:" ? "wss://" : "ws://";
  const wsUrl = `${proto}${location.host}/ws`;

  function openSocket() {
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => onOpen?.();

    ws.onclose = () => {
      onClose?.();
      setTimeout(openSocket, 2000);
    };

    ws.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data);
        onMessage?.(parsed);
      } catch (err) {
        console.warn("[WS Parse Error]", err);
      }
    };
  }

  openSocket();
}
