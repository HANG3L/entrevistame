import "server-only";
import type { JsonOptions } from "@/lib/ai-error";
import { geminiJson } from "@/lib/gemini";
import { isVmConfigured, vmJson } from "@/lib/vm";

export { AiError } from "@/lib/ai-error";

// Para agregar otro proveedor (por ejemplo Claude) basta con sumarlo aquí.
const PROVIDERS = { vm: vmJson, gemini: geminiJson };

/** Pide una respuesta en JSON al proveedor elegido con AI_PROVIDER. */
export async function generateJson<T>(prompt: string, opts: JsonOptions = {}): Promise<T> {
  const name = process.env.AI_PROVIDER || (isVmConfigured ? "vm" : "gemini");
  if (name !== "vm" && name !== "gemini") {
    throw new Error(`AI_PROVIDER="${name}" no existe. Usa: ${Object.keys(PROVIDERS).join(", ")}`);
  }
  return PROVIDERS[name]<T>(prompt, opts);
}
