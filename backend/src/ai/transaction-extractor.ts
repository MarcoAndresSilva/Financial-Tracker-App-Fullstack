import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  buildSystemPrompt,
  CategoryChoice,
  CategoryOption,
  RawDraft,
  RawDraftSchema,
} from './transaction-draft';

export interface ExtractInput {
  /** La frase tal como la escribió el usuario. */
  text: string;
  /** Todas las categorías de la wallet, también las sin subcategorías. */
  categories: CategoryChoice[];
  /** Las subcategorías de la wallet, entre las que el modelo elige. */
  options: CategoryOption[];
  /** Hoy en Chile, 'YYYY-MM-DD' (el modelo no sabe qué día es). */
  today: string;
  /** El nombre de quien escribe (para "me pagaron" en wallets compartidas). */
  userName: string | null;
}

/**
 * El asistente no pudo responder: sin API key, sin red, límite de uso, o el
 * modelo se negó. El servicio lo traduce a un 503 con un mensaje para el
 * usuario; el formulario manual sigue funcionando.
 */
export class AiUnavailableError extends Error {}

/**
 * Haiku: la tarea es extraer datos de una frase corta, con la lista de
 * opciones en el prompt. No necesita un modelo más grande, y cuesta una
 * fracción.
 */
const MODEL = 'claude-haiku-5-5';
/** Respuesta corta (un JSON de 5 campos), con margen para el pensamiento. */
const MAX_TOKENS = 2048;
/** El usuario está esperando con el formulario abierto. */
const TIMEOUT_MS = 15_000;

/**
 * La ÚNICA pieza que habla con Claude (Paso 92). Todo lo demás (permisos,
 * categorías, limpieza del resultado) vive fuera, así que en los tests se
 * reemplaza por una versión falsa y nunca se llama a la API real.
 */
@Injectable()
export class TransactionExtractor {
  private client: Anthropic | null = null;

  async extract(input: ExtractInput): Promise<RawDraft> {
    const response = await this.getClient().messages.parse({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: buildSystemPrompt(input),
      messages: [{ role: 'user', content: input.text }],
      output_config: {
        // Salidas estructuradas: la respuesta SIEMPRE tiene la forma del
        // esquema, y el SDK la valida y la entrega tipada en parsed_output.
        format: zodOutputFormat(RawDraftSchema),
        // Extraer datos de una frase es una tarea simple: poco "pensamiento".
        effort: 'low',
      },
    });

    // Que la petición respondiera no significa que haya un borrador válido.
    if (response.stop_reason === 'refusal') {
      throw new AiUnavailableError('el modelo se negó a responder');
    }
    if (response.stop_reason === 'max_tokens') {
      throw new AiUnavailableError('la respuesta quedó cortada');
    }
    if (!response.parsed_output) {
      throw new AiUnavailableError('la respuesta no tiene la forma esperada');
    }
    return response.parsed_output;
  }

  /**
   * El cliente se crea en la primera petición y no al arrancar: sin
   * ANTHROPIC_API_KEY la app arranca igual y solo esta función queda "no
   * disponible".
   */
  private getClient(): Anthropic {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new AiUnavailableError('falta ANTHROPIC_API_KEY');
    }
    this.client ??= new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      timeout: TIMEOUT_MS,
      maxRetries: 1,
    });
    return this.client;
  }
}
