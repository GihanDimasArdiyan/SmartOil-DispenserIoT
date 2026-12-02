export const el = (id) => document.getElementById(id);

export function setText(id, value) {
  const node = el(id);
  if (node) node.textContent = value;
}

export function setHidden(id, hidden) {
  el(id)?.classList.toggle("hidden", Boolean(hidden));
}

export function on(id, eventName, handler) {
  el(id)?.addEventListener(eventName, handler);
}

export function showAlert(message, type = "error") {
  const box = el("alertBox");
  if (!box) return;

  box.textContent = message;
  box.className =
    type === "error"
      ? "rounded-xl border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm font-medium"
      : "rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 px-4 py-3 text-sm font-medium";

  clearTimeout(box._timer);
  box._timer = setTimeout(() => box.classList.add("hidden"), 4500);
}

export function formatDate(isoStr) {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  return Number.isNaN(d.getTime())
    ? isoStr
    : d.toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" });
}

export function statusMeta(status) {
  if (status === "SELESAI") {
    return {
      label: "Selesai",
      cls: "bg-emerald-50 text-emerald-800 border-emerald-200",
      dot: "bg-emerald-600",
    };
  }
  if (status === "TIDAK_ADA_ALIRAN") {
    return {
      label: "Tidak Ada Aliran",
      cls: "bg-red-50 text-red-700 border-red-200",
      dot: "bg-red-600",
    };
  }
  return {
    label: "Dibatalkan",
    cls: "bg-amber-50 text-amber-800 border-amber-200",
    dot: "bg-amber-500",
  };
}
