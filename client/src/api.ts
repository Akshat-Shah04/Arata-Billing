const TOKEN_KEY = "billing_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string | null) => {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
};

/** The key of this computer, kept in its browser once it has asked to be connected. The server decides what it may open. */
const DEVICE_KEY = "billing_attendance_device";
export const getDevice = () => { try { return localStorage.getItem(DEVICE_KEY) ?? ""; } catch { return ""; } };
/** False when this browser does not keep anything, as in a private window. */
export const setDevice = (key: string) => { try { localStorage.setItem(DEVICE_KEY, key); return getDevice() === key; } catch { return false; } };

export const NO_ANSWER = "The main computer is not answering. Check that it is switched on, not asleep, and on the same network.";
/** Every request says which computer it comes from. */
export async function ask(path: string, init: RequestInit = {}): Promise<Response> {
  try { return await fetch(`/api${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), "X-Device": getDevice() } }); } catch { throw new ApiError(0, NO_ANSWER); }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};
/** This computer may no longer open billing: the administrator has changed that while the page was open. */
let onComputer: () => void = () => {};
export const setComputerHandler = (fn: () => void) => {
  onComputer = fn;
};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken();
  const hasBody = opts.body !== undefined;
  const res = await ask(path, {
    method: opts.method ?? "GET",
    headers: {
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: hasBody ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // An expired session anywhere sends the user back to the login page.
    if (res.status === 401 && path !== "/auth/login") onUnauthorized();
    if (data?.computer) onComputer();
    throw new ApiError(res.status, data?.error ?? "Request failed");
  }
  return data as T;
}

/** Downloads a file (such as the logo) with the login token, which an <img> tag cannot send. */
export async function apiBlob(path: string): Promise<Blob> {
  const token = getToken();
  const res = await ask(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (res.status === 401) onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, "Request failed");
  return res.blob();
}

/** Sends a file as the raw request body (used for the logo). */
export async function apiUpload<T = unknown>(path: string, file: Blob): Promise<T> {
  const token = getToken();
  const res = await ask(path, {
    method: "PUT",
    headers: { "Content-Type": file.type, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) onUnauthorized();
    throw new ApiError(res.status, data?.error ?? "Upload failed");
  }
  return data as T;
}

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

/** Fetches a file with the login token and saves it with the name the server suggests (or `fallbackName`). */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const token = getToken();
  const res = await ask(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (res.status === 401) onUnauthorized();
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error ?? "Download failed");
  }
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename="([^"]+)"/i.exec(disposition);
  const name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Opens a PDF (fetched with the login token) in a new browser tab. */
export async function openPdf(path: string): Promise<void> {
  // The tab is opened first, synchronously, so pop-up blockers allow it; the PDF is put into it when it arrives.
  const tab = window.open("", "_blank");
  try {
    const blob = await apiBlob(path);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
