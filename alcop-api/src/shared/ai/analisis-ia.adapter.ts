import { BusinessError } from '../errors.js'

// Adaptador genérico de IA (CLAUDE.md §12.10 · Docs/ia-proveedores.md §9).
// Ningún módulo depende de un proveedor concreto: piden un AdaptadorIA (vía
// iaService.adaptadorParaUso) y usan este contrato común. Implementaciones por HTTP
// (fetch), sin SDKs.

export type TipoProveedor = 'MOCK' | 'GEMINI' | 'OPENAI' | 'ANTHROPIC'

export interface ImagenIA {
  mime: string // image/jpeg, image/png, image/webp
  datos: Buffer
}

export interface MensajeIA {
  rol: 'usuario' | 'asistente'
  texto: string
  imagenes?: ImagenIA[]
}

export interface SolicitudIA {
  sistema?: string
  mensajes: MensajeIA[]
  maxTokens?: number
  temperatura?: number
}

export interface RespuestaIA {
  texto: string
  tokensEntrada?: number
  tokensSalida?: number
}

export interface AdaptadorIA {
  generar(solicitud: SolicitudIA): Promise<RespuestaIA>
}

export interface ConfigAdaptadorIA {
  proveedor: TipoProveedor
  modelo: string
  apiKey?: string | null
  baseUrl?: string | null
  temperatura?: number | null
  maxTokens?: number | null
}

const TIMEOUT_MS = 90_000
const MAX_TOKENS_DEFAULT = 2048

/** Error del proveedor, sin datos sensibles (nunca incluye la API key). */
export class ErrorProveedorIA extends BusinessError {
  constructor(proveedor: string, detalle: string) {
    super('IA_ERROR_PROVEEDOR', `Error de ${proveedor}: ${detalle}`.slice(0, 500), 502)
  }
}

async function postJson(proveedor: string, url: string, headers: Record<string, string>, body: unknown) {
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    const msg = err instanceof Error && err.name === 'TimeoutError' ? 'tiempo de espera agotado' : 'sin conexión con el servicio'
    throw new ErrorProveedorIA(proveedor, msg)
  }
  const texto = await res.text()
  let json: any = null
  try {
    json = texto ? JSON.parse(texto) : null
  } catch {
    /* respuesta no JSON */
  }
  if (!res.ok) {
    const detalle = json?.error?.message ?? json?.message ?? texto.slice(0, 200) ?? ''
    throw new ErrorProveedorIA(proveedor, `HTTP ${res.status}${detalle ? ` — ${detalle}` : ''}`)
  }
  return json
}

const sinBarra = (u: string) => u.replace(/\/+$/, '')
const b64 = (i: ImagenIA) => i.datos.toString('base64')

function opciones(cfg: ConfigAdaptadorIA, s: SolicitudIA) {
  return {
    maxTokens: s.maxTokens ?? cfg.maxTokens ?? MAX_TOKENS_DEFAULT,
    temperatura: s.temperatura ?? cfg.temperatura ?? undefined,
  }
}

class MockAdaptador implements AdaptadorIA {
  constructor(private cfg: ConfigAdaptadorIA) {}
  async generar(s: SolicitudIA): Promise<RespuestaIA> {
    const imgs = s.mensajes.reduce((n, m) => n + (m.imagenes?.length ?? 0), 0)
    const ultimo = s.mensajes.at(-1)?.texto ?? ''
    return {
      texto: `[MOCK ${this.cfg.modelo}] Respuesta simulada a: "${ultimo.slice(0, 120)}"${imgs ? ` (${imgs} imagen/es)` : ''}.`,
      tokensEntrada: 0,
      tokensSalida: 0,
    }
  }
}

class GeminiAdaptador implements AdaptadorIA {
  constructor(private cfg: ConfigAdaptadorIA) {}
  async generar(s: SolicitudIA): Promise<RespuestaIA> {
    const { maxTokens, temperatura } = opciones(this.cfg, s)
    const base = sinBarra(this.cfg.baseUrl || 'https://generativelanguage.googleapis.com')
    const url = `${base}/v1beta/models/${encodeURIComponent(this.cfg.modelo)}:generateContent`
    const json = await postJson('Gemini', url, { 'x-goog-api-key': this.cfg.apiKey ?? '' }, {
      ...(s.sistema ? { systemInstruction: { parts: [{ text: s.sistema }] } } : {}),
      contents: s.mensajes.map((m) => ({
        role: m.rol === 'asistente' ? 'model' : 'user',
        parts: [
          ...(m.imagenes ?? []).map((i) => ({ inline_data: { mime_type: i.mime, data: b64(i) } })),
          { text: m.texto },
        ],
      })),
      generationConfig: { maxOutputTokens: maxTokens, ...(temperatura !== undefined ? { temperature: temperatura } : {}) },
    })
    const partes: any[] = json?.candidates?.[0]?.content?.parts ?? []
    return {
      texto: partes.map((p) => p?.text ?? '').join('').trim(),
      tokensEntrada: json?.usageMetadata?.promptTokenCount,
      tokensSalida: json?.usageMetadata?.candidatesTokenCount,
    }
  }
}

class OpenAIAdaptador implements AdaptadorIA {
  constructor(private cfg: ConfigAdaptadorIA) {}
  async generar(s: SolicitudIA): Promise<RespuestaIA> {
    const { maxTokens, temperatura } = opciones(this.cfg, s)
    const base = sinBarra(this.cfg.baseUrl || 'https://api.openai.com/v1')
    const json = await postJson('OpenAI', `${base}/chat/completions`, { authorization: `Bearer ${this.cfg.apiKey ?? ''}` }, {
      model: this.cfg.modelo,
      messages: [
        ...(s.sistema ? [{ role: 'system', content: s.sistema }] : []),
        ...s.mensajes.map((m) => ({
          role: m.rol === 'asistente' ? 'assistant' : 'user',
          content: m.imagenes?.length
            ? [
                ...m.imagenes.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${b64(i)}` } })),
                { type: 'text', text: m.texto },
              ]
            : m.texto,
        })),
      ],
      max_completion_tokens: maxTokens,
      ...(temperatura !== undefined ? { temperature: temperatura } : {}),
    })
    return {
      texto: String(json?.choices?.[0]?.message?.content ?? '').trim(),
      tokensEntrada: json?.usage?.prompt_tokens,
      tokensSalida: json?.usage?.completion_tokens,
    }
  }
}

class AnthropicAdaptador implements AdaptadorIA {
  constructor(private cfg: ConfigAdaptadorIA) {}
  async generar(s: SolicitudIA): Promise<RespuestaIA> {
    const { maxTokens, temperatura } = opciones(this.cfg, s)
    const base = sinBarra(this.cfg.baseUrl || 'https://api.anthropic.com')
    const json = await postJson(
      'Anthropic',
      `${base}/v1/messages`,
      { 'x-api-key': this.cfg.apiKey ?? '', 'anthropic-version': '2023-06-01' },
      {
        model: this.cfg.modelo,
        max_tokens: maxTokens,
        ...(s.sistema ? { system: s.sistema } : {}),
        ...(temperatura !== undefined ? { temperature: temperatura } : {}),
        messages: s.mensajes.map((m) => ({
          role: m.rol === 'asistente' ? 'assistant' : 'user',
          content: [
            ...(m.imagenes ?? []).map((i) => ({
              type: 'image',
              source: { type: 'base64', media_type: i.mime, data: b64(i) },
            })),
            { type: 'text', text: m.texto },
          ],
        })),
      }
    )
    const bloques: any[] = json?.content ?? []
    return {
      texto: bloques.filter((b) => b?.type === 'text').map((b) => b.text).join('').trim(),
      tokensEntrada: json?.usage?.input_tokens,
      tokensSalida: json?.usage?.output_tokens,
    }
  }
}

/** Registro de adaptadores: agregar un proveedor = una clase + una línea aquí. */
export function crearAdaptadorIA(cfg: ConfigAdaptadorIA): AdaptadorIA {
  switch (cfg.proveedor) {
    case 'MOCK':
      return new MockAdaptador(cfg)
    case 'GEMINI':
      return new GeminiAdaptador(cfg)
    case 'OPENAI':
      return new OpenAIAdaptador(cfg)
    case 'ANTHROPIC':
      return new AnthropicAdaptador(cfg)
  }
}
