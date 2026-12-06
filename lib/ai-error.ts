/** Error de un proveedor de IA con un mensaje que se puede mostrar al usuario. */
export class AiError extends Error {
  constructor(
    message: string,
    public readonly userMessage: string,
  ) {
    super(message);
  }
}

export type JsonOptions = {
  system?: string;
  schema?: unknown;
  temperature?: number;
  /** Para la conversación en vivo: prioriza la velocidad (solo cambia el modelo en Gemini). */
  fast?: boolean;
};
