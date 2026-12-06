"""Convierte el video de una persona en un bucle tranquilo.

Los videos generados con IA suelen asentir sin parar. Se usa solo el tramo más quieto,
a velocidad lenta y en vaivén, y se le ponen encima parpadeos reales de la misma persona.
"""

import cv2
import numpy as np

FPS = 25
LOOP = 330  # cuadros del bucle: 13.2 segundos
SWAYS = 2  # vaivenes por bucle
BLINKS = (38, 121, 214, 287)  # irregulares, para que no se note el patrón
WINDOWS = (55, 45, 35)  # duración del tramo quieto, en cuadros

EYE_LEFT, EYE_RIGHT = [33, 160, 159, 158, 133, 153, 145, 144], [362, 385, 386, 387, 263, 373, 374, 380]
STABLE = [33, 133, 362, 263, 168, 6, 197, 195, 127, 356]  # puntos que no cambian al parpadear


def distance(points: np.ndarray, a: int, b: int) -> np.ndarray:
    return np.linalg.norm(points[:, a] - points[:, b], axis=1)


def find_calm(points: np.ndarray, openness: np.ndarray, mouth: np.ndarray) -> tuple[int, int]:
    """Tramo con menos movimiento, boca cerrada y ojos abiertos."""
    eyes = points[:, [33, 263]].mean(axis=1)
    nod = points[:, 1, 1] - eyes[:, 1]
    usable = (mouth < 1.0) & (openness > np.median(openness) * 0.8)
    for length in WINDOWS:
        options = []
        for i in range(len(points) - length):
            s = slice(i, i + length)
            if usable[s].all():
                options.append((np.ptp(eyes[s, 1]) + np.ptp(eyes[s, 0]) / 2 + 2 * np.ptp(nod[s]), i))
        if options:
            return min(options)[1], length
    raise RuntimeError("El video no tiene un tramo quieto con la boca cerrada")


def find_blink(points: np.ndarray, openness: np.ndarray, reference: np.ndarray) -> range | None:
    """Parpadeo completo en la postura más parecida a la del tramo quieto."""
    normal = np.median(openness)
    closed = openness < normal * 0.6
    best = None
    for start in np.flatnonzero(np.diff(closed.astype(int)) == 1) + 1:
        a = b = int(start)
        while a > 0 and openness[a] < normal * 0.92 and start - a < 8:
            a -= 1
        while b < len(points) - 1 and (closed[b] or openness[b] < normal * 0.92) and b - start < 14:
            b += 1
        if a == 0 or b == len(points) - 1 or openness[b] < normal * 0.85:
            continue
        middle = points[(a + b) // 2]
        # Diferencia de postura: alto de la nariz respecto a los ojos.
        pose = lambda p: p[1, 1] - p[[33, 263], 1].mean()
        cost = abs(pose(middle) - pose(reference))
        if best is None or cost < best[0]:
            best = (cost, range(a, b + 1))
    return best[1] if best else None


def paste_eyes(frame: np.ndarray, points: np.ndarray, source: np.ndarray, source_points: np.ndarray, strength: float):
    """Pone los ojos de otro cuadro, alineados y con bordes difuminados."""
    matrix, _ = cv2.estimateAffinePartial2D(source_points[STABLE].astype(np.float32), points[STABLE].astype(np.float32))
    warped = cv2.warpAffine(source, matrix, frame.shape[1::-1], flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    mask = np.zeros(frame.shape[:2], np.float32)
    for eye in (EYE_LEFT, EYE_RIGHT):
        center = points[eye].mean(axis=0)
        width = np.linalg.norm(points[eye[0]] - points[eye[4]])
        axes = (round(width * 0.78), round(width * 0.46))
        cv2.ellipse(mask, tuple(center.round().astype(int).tolist()), axes, 0, 0, 360, 1.0, -1)
    blur = max(3, round(np.linalg.norm(points[33] - points[133]) * 0.4)) | 1
    mask = cv2.GaussianBlur(mask, (blur, blur), 0)
    # Iguala el color en el borde de la zona pegada.
    ring = (mask > 0.05) & (mask < 0.5)
    offset = (frame[ring].astype(np.float32) - warped[ring]).mean(axis=0)
    blended = frame + (warped + offset - frame) * (mask * strength)[..., None]
    frame[:] = np.clip(blended.round(), 0, 255).astype(np.uint8)


def calm_loop(frames: np.ndarray, points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Devuelve los cuadros del bucle y sus puntos de la cara. El último empalma con el primero."""
    openness = (distance(points, 159, 145) / distance(points, 33, 133) + distance(points, 386, 374) / distance(points, 263, 362)) / 2
    mouth = distance(points, 13, 14) / distance(points, 10, 152) * 100
    start, length = find_calm(points, openness, mouth)

    phase = np.arange(LOOP) / LOOP * SWAYS
    position = start + (length - 1) * (0.5 - 0.5 * np.cos(2 * np.pi * phase))
    low = np.floor(position).astype(int)
    high = np.minimum(low + 1, start + length - 1)
    weight = position - low

    out = np.empty((LOOP, *frames.shape[1:]), np.uint8)
    for i in range(LOOP):
        out[i] = cv2.addWeighted(frames[low[i]], 1 - weight[i], frames[high[i]], weight[i], 0)
    new_points = points[low] * (1 - weight)[:, None, None] + points[high] * weight[:, None, None]

    blink = find_blink(points, openness, points[start : start + length].mean(axis=0))
    if blink is not None:
        for at in BLINKS:
            for k, n in enumerate(blink):
                i = (at + k) % LOOP
                strength = min(1.0, (k + 1) / 2, (len(blink) - k) / 2)
                paste_eyes(out[i], new_points[i], frames[n], points[n], strength)
    return out, new_points
