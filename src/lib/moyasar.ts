// Moyasar Payment Form (pinned, self-hosted copy under /public/vendor/moyasar).
export const MOYASAR_ENABLED = import.meta.env.VITE_MOYASAR_ENABLED === "true";

const BASE = "/vendor/moyasar/2.3.3";

declare global {
  interface Window {
    Moyasar?: { init: (config: Record<string, unknown>) => void };
  }
}

let loading: Promise<void> | null = null;

export function loadMoyasar(): Promise<void> {
  if (window.Moyasar) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    if (!document.querySelector("link[data-moyasar]")) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `${BASE}/moyasar.css`;
      link.dataset.moyasar = "1";
      document.head.appendChild(link);
    }
    const script = document.createElement("script");
    script.src = `${BASE}/moyasar.umd.js`;
    script.async = true;
    script.onload = () => (window.Moyasar ? resolve() : reject(new Error("Moyasar failed to load")));
    script.onerror = () => { loading = null; reject(new Error("Moyasar failed to load")); };
    document.head.appendChild(script);
  });
  return loading;
}
