import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiBlob } from "../api";
import { useAuth } from "../auth";
import { useLive, useLoad } from "../hooks";
import { useTheme } from "../theme";
import type { Settings } from "../types";

/**
 * A logo made for white paper, for the dark look: the white around it is taken away, and its dark ink becomes light. Colours
 * such as red stay. A picture without a white or empty edge is not touched; it is shown on a white plate instead.
 */
async function forTheDark(blob: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(blob);
  const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
  const pen = canvas.getContext("2d", { willReadFrequently: true })!;
  pen.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { width: w, height: h } = canvas;
  const image = pen.getImageData(0, 0, w, h), p = image.data;
  const edge = [0, w - 1, (h - 1) * w, h * w - 1, Math.floor(w / 2), (h - 1) * w + Math.floor(w / 2)];
  if (!edge.every((i) => p[i * 4 + 3] < 20 || Math.min(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]) > 242)) return null;
  for (let i = 0; i < p.length; i += 4) {
    const [r, g, b] = [p[i], p[i + 1], p[i + 2]], max = Math.max(r, g, b), min = Math.min(r, g, b);
    // White paper fades to nothing; what is on it keeps its strength.
    p[i + 3] = Math.round((p[i + 3] * Math.min(255, (255 - min) * 1.25)) / 255);
    const warm = r > b * 1.35 && max - min > 60;
    if (warm) { p[i] = Math.min(255, r + 40); p[i + 1] = Math.min(255, g + 30); p[i + 2] = Math.min(255, b + 24); }
    else if (max < 190) { p[i] = 245; p[i + 1] = 247; p[i + 2] = 250; }
  }
  pen.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

/** The firm's logo at the top of the menu. The administrator can press it to change it. */
export default function FirmLogo() {
  const { app, user } = useAuth();
  const theme = useTheme();
  const admin = user?.role === "admin";
  const { data: s, reload } = useLoad(() => api<Settings>("/settings"), "firm");
  useEffect(() => { window.addEventListener("firm-changed", reload); return () => window.removeEventListener("firm-changed", reload); }, [reload]);
  useLive(reload, false);
  const [art, setArt] = useState<{ light: string; dark: string | null } | null>(null);
  useEffect(() => {
    if (!s?.has_logo) { setArt(null); return; }
    let current = true, url = "";
    void apiBlob("/settings/logo").then(async (b) => {
      const dark = await forTheDark(b).catch(() => null);
      if (!current) return;
      url = URL.createObjectURL(b);
      setArt({ light: url, dark });
    }).catch(() => current && setArt(null));
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
  }, [s?.has_logo, s?.logo_version]);
  const name = s?.org_name || app.name;
  const plate = !!art && theme === "dark" && !art.dark;
  const inside = art ? <img src={theme === "dark" ? (art.dark ?? art.light) : art.light} alt={name} /> : <span>{name}{s && !s.has_logo && admin && <span className="add-logo" style={{ display: "block" }}>+ Firm logo</span>}</span>;
  return admin ? <Link to="/settings?open=firm" className={`firm${plate ? " plate" : ""}`} title="Firm details and logo">{inside}</Link> : <div className={`firm${plate ? " plate" : ""}`}>{inside}</div>;
}
