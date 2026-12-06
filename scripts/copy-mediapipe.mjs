// Copia el motor de MediaPipe a public/ para servirlo desde nuestra app (se ejecuta con npm install).
import { cpSync, mkdirSync } from "node:fs";

const from = new URL("../node_modules/@mediapipe/tasks-vision/wasm/", import.meta.url);
const to = new URL("../public/mediapipe/wasm/", import.meta.url);
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
