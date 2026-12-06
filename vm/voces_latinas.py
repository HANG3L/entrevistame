"""Descarga frases de voluntarios latinoamericanos para que XTTS copie su acento.

Fuente: OpenSLR 72 (Colombia), 73 (Perú) y 75 (Venezuela), de Google, CC BY-SA 4.0.
Los .zip pesan casi 1 GB cada uno: con peticiones por rango solo se bajan unas frases.
Deja los audios en referencias/<voz>/*.wav (voz.py los carga al arrancar).
"""

import io
import re
import zipfile
from pathlib import Path

import requests

# Servidor oficial y sus copias: se usa el primero que responda.
HOSTS = ["openslr.elda.org", "openslr.magicdatatech.com", "www.openslr.org"]
OUT = Path(__file__).resolve().parent / "referencias"
SETS = {
    "colombia-mujer": "72/es_co_female",
    "colombia-hombre": "72/es_co_male",
    "peru-mujer": "73/es_pe_female",
    "peru-hombre": "73/es_pe_male",
    "venezuela-mujer": "75/es_ve_female",
    "venezuela-hombre": "75/es_ve_male",
}
SPEAKERS_PER_SET = 2
CLIPS = 5
CLIP_BYTES = range(380_000, 900_000)  # frases de unos 4 a 9 segundos


class RemoteFile(io.RawIOBase):
    """Archivo remoto que solo descarga las partes que se leen."""

    def __init__(self, url: str):
        self.url = url
        self.session = requests.Session()
        head = self.session.head(url, allow_redirects=True, timeout=30)
        head.raise_for_status()
        self.size = int(head.headers["Content-Length"])
        self.pos = 0

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=io.SEEK_SET):
        self.pos = offset + {io.SEEK_SET: 0, io.SEEK_CUR: self.pos, io.SEEK_END: self.size}[whence]
        return self.pos

    def readinto(self, buffer):
        if self.pos >= self.size or not len(buffer):
            return 0
        end = min(self.pos + len(buffer), self.size) - 1
        res = self.session.get(self.url, headers={"Range": f"bytes={self.pos}-{end}"}, timeout=60)
        if res.status_code != 206:
            raise OSError(f"El servidor no permite descargas parciales ({res.status_code})")
        data = res.content
        buffer[: len(data)] = data
        self.pos += len(data)
        return len(data)


def open_remote(path: str) -> RemoteFile:
    for host in HOSTS:
        try:
            return RemoteFile(f"https://{host}/resources/{path}.zip")
        except requests.RequestException as e:
            print(f"{host} no respondió ({type(e).__name__})")
    raise SystemExit("Ningún servidor de OpenSLR respondió. Intenta más tarde.")


def main():
    for label, path in SETS.items():
        targets = [OUT / f"{label}-{n}" for n in range(1, SPEAKERS_PER_SET + 1)]
        if all(len(list(t.glob("*.wav"))) >= CLIPS for t in targets):
            print(f"{label}: ya descargada")
            continue

        remote = io.BufferedReader(open_remote(path), 512 * 1024)
        with zipfile.ZipFile(remote) as archive:
            speakers: dict[str, list[zipfile.ZipInfo]] = {}
            for info in archive.infolist():
                match = re.search(r"([a-z]{3}_\d+)_\d+\.wav$", info.filename)
                if match and info.file_size in CLIP_BYTES:
                    speakers.setdefault(match[1], []).append(info)

            names = sorted(s for s, clips in speakers.items() if len(clips) >= CLIPS)
            for n, target in enumerate(targets, start=1):
                speaker = names[n * len(names) // (SPEAKERS_PER_SET + 1)]
                target.mkdir(parents=True, exist_ok=True)
                for i, info in enumerate(speakers[speaker][:CLIPS], start=1):
                    (target / f"{i}.wav").write_bytes(archive.read(info))
                print(f"{target.name}: lista ({speaker})")


if __name__ == "__main__":
    main()
