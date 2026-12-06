"use client";

import { useCallback, useEffect, useState } from "react";

const KEY = "microfono";

function savedId() {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

/**
 * Micrófonos disponibles y el elegido ("" = el predeterminado del sistema).
 * El navegador solo muestra los nombres después de dar permiso: hay que llamar a refresh() entonces.
 */
export function useMicrophones() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");

  const refresh = useCallback(async () => {
    const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];
    // "default" y "communications" son alias de Windows que repiten un micrófono real.
    const mics = all.filter(
      (d) => d.kind === "audioinput" && d.label && d.deviceId !== "default" && d.deviceId !== "communications",
    );
    setDevices(mics);
    const saved = savedId();
    setDeviceId(mics.some((d) => d.deviceId === saved) ? saved : "");
  }, []);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- el estado cambia al responder el navegador
    void refresh();
    media.addEventListener("devicechange", refresh);
    return () => media.removeEventListener("devicechange", refresh);
  }, [refresh]);

  const select = useCallback((id: string) => {
    setDeviceId(id);
    try {
      localStorage.setItem(KEY, id);
    } catch {}
  }, []);

  return { devices, deviceId, select, refresh };
}

/** Abre el micrófono elegido; si ya no está conectado, usa el predeterminado. */
export async function openMicrophone(deviceId = savedId()) {
  const media = navigator.mediaDevices;
  if (deviceId) {
    try {
      return await media.getUserMedia({ audio: { deviceId: { exact: deviceId } } });
    } catch (e) {
      const name = (e as DOMException).name;
      if (name !== "OverconstrainedError" && name !== "NotFoundError") throw e;
    }
  }
  return media.getUserMedia({ audio: true });
}
