# VPO AI

Pantalla de conversación por voz de la plataforma: `/ai`.

## Acceso (etapa de prueba)

Mientras se prueba, VPO AI está limitado a **una sola cuenta**: la de
Salomé. La lista vive en `lib/vpoAiAccess.ts` y se identifica **solo por
el email de la sesión** (la clave primaria de `app_users`, comparado sin
distinguir mayúsculas). A propósito no depende del rol: el rol `admin` es
el de la card "Label" del ingreso (Label Management) y ninguna cuenta de
ese módulo tiene que ver VPO AI. Para cualquier otra cuenta, con cualquier
rol o permiso, también en los previews de Vercel:

- el botón flotante "VPO AI" no aparece,
- `/ai` responde 404,
- `/api/ai/chat` y `/api/ai/tts` responden 404.

Para la cuenta habilitada, el acceso aparece en todas las pantallas
logueadas: botón flotante "VPO AI" abajo a la izquierda, link "VPO AI" en
la barra del dashboard (donde cae al entrar por la card "Label") y en la
cabecera de Usuarios y permisos. Como el gate es por email, ninguna otra
cuenta ve nada de esto en ningún módulo. Al volver desde `/ai` se vuelve a
la pantalla anterior, nunca a otro módulo.

Si con la cuenta habilitada no aparece el botón: `/api/me` muestra el
email que trae la sesión; tiene que ser exactamente el de la lista (las
mayúsculas no importan).

Cuando se decida en qué módulos se publica, el cambio es solo en
`lib/vpoAiAccess.ts` (sumar emails, o reemplazar el chequeo por roles o
permisos).

## Qué hace

- **Escucha**: tap en el micrófono → `getUserMedia`, ondas con el nivel
  real de la voz, transcripción en vivo (reconocimiento de voz del
  navegador, `es-AR`) y grabación cruda a WAV. Se corta sola tras ~1 s de
  silencio o con otro tap; mientras el texto reconocido siga cambiando no
  se corta (así no se manda la pregunta por la mitad). Tope de 60 s por
  turno.
- **Proceso**: manda el texto transcripto (o, si el navegador no pudo
  transcribir, el audio WAV, que Gemini transcribe y responde en la misma
  llamada). La respuesta llega en streaming.
- **Voz**: lee la respuesta desde la primera oración completa, sin esperar
  el final, mientras el texto va apareciendo. Tap en el micrófono durante
  la voz = interrumpir. Por defecto es la voz del propio dispositivo
  (SpeechSynthesis, gratis): se elige la voz en español más natural que
  tenga el teléfono (primero es-AR, después latinoamericana, después
  neutra; y dentro de cada una las "natural/enhanced/premium/Siri/Google"
  antes que la básica), a ritmo normal. Con `VPO_AI_TTS=on` se usa la voz
  de Gemini (facturable, apagada hasta el sí de Salomé). El nombre de la
  persona se escribe y se lee con sus tildes ("Salomé") aunque el registro
  de la cuenta lo tenga sin tilde (ver `vpoAiFirstName` en
  `lib/vpoAiAccess.ts`).
- **Silencio**: el botón "Voz / Silencio" arriba a la derecha apaga la
  voz: VPO AI deja de leer en el acto (aunque esté a mitad de una frase) y
  las respuestas siguientes quedan solo en texto. Se recuerda en el
  navegador hasta volver a tocarlo.
- **PDF y planillas**: si se le pide un plan, una estrategia, un informe
  "en PDF" (o cualquier cosa que convenga entregar como documento), VPO AI
  contesta con un resumen corto y, en la misma respuesta, una tarjeta con
  el archivo: "Abrir PDF" lo descarga y "Enviar" abre la hoja de compartir
  del teléfono (WhatsApp, mail, AirDrop) donde el navegador lo permite. Si
  se le pide una planilla, entrega un `.xlsx` (varias hojas si hace falta,
  encabezado fijo, se abre en Excel, Numbers y Google Sheets). El modelo
  marca el archivo con un bloque `<<<ARCHIVO pdf|Título>>> … <<<FIN>>>`
  (o `xlsx`); el servidor lo recorta del texto, lo arma con
  `@react-pdf/renderer` (`lib/pdf/VpoAiDoc.tsx`) o con el escritor XLSX
  propio (`lib/vpoAiDocs.ts`, sin dependencias nuevas) y lo manda como
  evento `{file}` en base64. El archivo vive en la pantalla hasta que se
  toca "Nueva" o se recarga: hay que descargarlo o enviarlo.
- **Correos**: si se le pide "mandale un mail a…" (a un contacto, a una
  lista de municipios, a un artista), VPO AI deja el correo listo en una
  tarjeta: destinatarios, asunto y texto editables, y un solo botón
  "Enviar a todos (N)" que manda todo de una vez, un correo individual por
  destinatario (nadie ve a los demás). Si en la misma respuesta generó un
  PDF o una planilla, va adjunto (se puede destildar). Nunca se envía nada
  sin ese toque. Sale por la misma casilla Gmail de las notificaciones de
  la plataforma (`GMAIL_USER` / `GMAIL_APP_PASSWORD`, igual que
  `lib/email.ts`), con "responder a" la cuenta de la persona: sin servicio
  nuevo ni costo. Esas dos variables están cargadas solo para producción:
  para que funcione en una preview hay que marcarlas también para
  "Preview" en Vercel. VPO AI no lee la bandeja de entrada (eso
  necesitaría la API de Gmail con OAuth): si se le pregunta por correos
  recibidos, lo dice. Protocolo: bloque `<<<ARCHIVO mail|Asunto>>>` con
  líneas `Para:` / `CC:` y el texto; ver `lib/vpoAiMail.ts` y
  `app/api/ai/mail/route.ts` (tope 80 destinatarios por tanda, 3 adjuntos
  de hasta 8 MB).
- **Contexto de la plataforma**: si en la pregunta (o en los últimos
  turnos) aparece el nombre de un artista del padrón de VPO, el servidor le
  pasa al modelo su ficha (sello, género, estado, redes, notas), su
  catálogo publicado (`getArtistCatalogHistory`) y sus lanzamientos del
  módulo PM (`listReleasesForArtist`), con la instrucción de usar esos
  datos como verdad y no inventar cifras. Así "estrategia de lanzamiento
  para Jacinta" sale con su catálogo real y no con uno imaginado. Todo con
  tope de 1,2 s: si la base tarda, se responde sin contexto antes que
  tarde. Ver `lib/vpoAiContext.ts`.
- **Reposo**: esperando. También se puede escribir en vez de hablar.
- **Tiempo hasta la primera palabra**: debajo de cada respuesta se ve en
  chico cuánto tardó la primera palabra (meta pedida por Salomé: 2 s como
  máximo). En los logs de Vercel queda la misma medición por respuesta:
  `[vpo-ai] model=… thinking=… ttft=…ms total=…ms`.
- **Preguntas rápidas**: cada pregunta que se hace queda guardada (con
  cuántas veces se hizo y la última respuesta) y aparece como chip en la
  pantalla de inicio y, con conversación abierta, en una fila arriba del
  campo de texto. Tocar un chip con punto celeste muestra la respuesta
  guardada al instante (sin ir al modelo), con la fecha y un "Actualizar"
  para volver a preguntar en vivo; sin punto, la pregunta se manda como una
  más. La × saca el chip. Se guardan en el navegador (localStorage, por
  cuenta, hasta 40): en otro teléfono u otro navegador arrancan vacías. Para
  tenerlas en todos los dispositivos está listo el guardado en la base
  (ver `VPO_AI_QUESTIONS_DB` más abajo), apagado hasta que Salomé lo
  apruebe porque crea una tabla nueva.

Referencia visual: fondo negro, lockup "VPO AI / INTELLIGENCE SYSTEM"
(letras del logo oficial + "AI" con la misma tipografía y textura) arriba
y el mismo lockup como marca de agua detrás de la conversación, botón de
micrófono blanco. Los estados Reposo / Escucha / Proceso / Voz existen por
dentro (botón, anillos, ondas y texto de ayuda cambian con cada uno) pero
la fila con sus nombres se sacó a pedido de Salomé para que la
conversación ocupe toda la pantalla.

## Archivos

| Archivo | Qué es |
| --- | --- |
| `app/ai/page.tsx` | La pantalla (estados, ondas, micrófono, transcripción, feed). |
| `app/ai/audio.ts` | Captura de micrófono + WAV, reconocimiento de voz nativo, voz de salida (dispositivo o Gemini), troceo por oraciones. |
| `app/ai/layout.tsx` | Título, viewport móvil y tipografía del lockup. |
| `app/components/VpoAiLogo.tsx` | Lockup "VPO AI". |
| `app/components/VpoAiLauncher.tsx` | Botón flotante de acceso, montado desde `app/providers.tsx`. |
| `lib/vpoAiAccess.ts` | Quién puede usar VPO AI y en qué rutas aparece el botón. |
| `lib/vpoAi.ts` | Llamada a Gemini en streaming (SSE), grounding, entrada por audio, TTS, recorte de bloques de archivo. |
| `lib/vpoAiDocs.ts` | Protocolo `<<<ARCHIVO …>>>`, parser de markdown liviano, escritor XLSX. |
| `lib/vpoAiFiles.ts` | Arma el PDF o la planilla a partir del bloque y lo devuelve en base64. |
| `lib/pdf/VpoAiDoc.tsx` | Plantilla del PDF (portada "VPO AI", cuerpo, pie con páginas). |
| `lib/vpoAiMail.ts` | Envío de correos (nodemailer, casilla Gmail de la plataforma). |
| `app/api/ai/mail/route.ts` | `POST` que manda el correo de una tarjeta cuando la persona toca "Enviar". |
| `lib/vpoAiContext.ts` | Contexto de la plataforma: ficha, catálogo y lanzamientos del artista mencionado. |
| `app/api/ai/chat/route.ts` | `GET` capacidades, `POST` conversación (NDJSON en streaming). |
| `app/api/ai/tts/route.ts` | Voz de Gemini (solo si está habilitada). |
| `public/vpo-ai-mark.png` | Letras "VPO" del logo sin el "CORP" (`scripts/generate-vpo-ai-mark.mjs`). |

## Configuración

Usa la misma `GEMINI_API_KEY` que el plan de marketing y el agente de A&R.
Variables opcionales (todas en `.env.local.example`):

| Variable | Default | Para qué |
| --- | --- | --- |
| `VPO_AI_WEB_SEARCH` | apagado | `on` activa la búsqueda automática en Google (grounding). |
| `VPO_AI_TTS` | apagado | `on` usa la voz de Gemini en vez de la del dispositivo. |
| `VPO_AI_MODEL` | `gemini-3.5-flash-lite` | Modelo de conversación. Medido en la preview: el alias `gemini-flash-latest` tardó 16 s hasta la primera palabra (no acepta pensamiento `minimal` y piensa en nivel medio), `gemini-3.6-flash` en `minimal` no largó nada en 4,5 s y `gemini-3.5-flash-lite` respondió a los 0,7 s. Para volver al Flash completo (más calidad, más lento) basta con poner `gemini-3.6-flash` acá. |
| `VPO_AI_FALLBACK_MODELS` | `gemini-3.6-flash,gemini-flash-latest` | Modelos de respaldo, en orden. Se pasa al siguiente si el principal no existe (404), si no larga la primera palabra a tiempo o si devuelve una respuesta vacía. |
| `VPO_AI_FIRST_TOKEN_TIMEOUT_MS` | `3000` | Tiempo máximo sin primera palabra antes de cortar y probar el siguiente modelo (solo si hay siguiente). |
| `VPO_AI_THINKING_LEVEL` | (según modelo) | Nivel de razonamiento forzado. Sin configurar se pide lo más bajo que acepte el modelo: `minimal` en Gemini 3.x Flash/Flash-Lite, `low` en 3.7+/Gemini 4 (que rechazan `minimal`), `thinkingBudget: 0` en 2.x. Lo que un modelo rechaza con 400 se recuerda en memoria. `off` para no pedir ninguno. |
| `VPO_AI_QUESTIONS_DB` | apagado | `1` guarda las preguntas rápidas también en la base (`/api/ai/questions`, tabla `vpo_ai_questions` por email) para tenerlas en todos los dispositivos. **Prenderlo crea la tabla al primer uso en la base a la que apunte esa preview/producción**: no prender sin el sí de Salomé. |
| `VPO_AI_TTS_MODEL` | `gemini-2.5-flash-preview-tts` | Modelo de voz. |
| `VPO_AI_TTS_VOICE` | `Kore` | Voz prebuilt de Gemini. |

## Costos (a aprobar antes de prender)

Las dos funciones de abajo están implementadas pero **apagadas por
defecto**: se activan con una variable de entorno en Vercel, sin tocar
código. Precios según la página oficial de precios de la API de Gemini
(diciembre 2026); conviene reconfirmarlos ahí antes de activar.

**Búsqueda web (Grounding with Google Search)** — `VPO_AI_WEB_SEARCH=on`

- Modelos Gemini 3 y posteriores: 5.000 búsquedas gratis por mes en un
  proyecto con facturación activa; después **USD 14 por cada 1.000
  búsquedas**, con un tope de 1.500 por día. Se cobra por búsqueda que
  ejecuta el modelo, y una pregunta puede disparar más de una.
- Modelos Gemini 2.5: 1.500 consultas con búsqueda gratis por día; después
  USD 35 por cada 1.000.
- Sin facturación activa (tier gratis) la búsqueda no está disponible en
  los modelos nuevos.

Orden de magnitud: con unas 100 preguntas por día que busquen en la web,
se queda dentro de las 5.000 gratis del mes.

**Voz de Gemini** — `VPO_AI_TTS=on`

- `gemini-2.5-flash-preview-tts`: USD 0,50 por millón de tokens de texto
  de entrada y **USD 10 por millón de tokens de audio** de salida (25
  tokens por segundo de audio). Una respuesta de 20 segundos ≈ 500 tokens
  ≈ USD 0,005. Mil respuestas ≈ USD 5.
- Sin esto no hay lectura en voz alta: la respuesta es texto en streaming.
  Con la voz de Gemini las ondas de "Voz" son las del audio real.

La conversación en sí (texto, audio de entrada) se factura como cualquier
llamada a Gemini Flash que ya hace la plataforma.

## Limitaciones conocidas

- La transcripción en vivo depende del reconocimiento de voz del
  navegador: Chrome (Android y escritorio) y Safari (iOS 14.5+). En
  navegadores sin soporte se graba igual y la transcripción aparece al
  enviar (la hace Gemini con el audio).
- La conversación vive en la pantalla (no se guarda en base de datos): al
  recargar o tocar "Nueva" arranca de cero. Se mandan los últimos 12
  turnos como contexto. Las preguntas rápidas sí persisten (en el
  navegador; en la base solo con `VPO_AI_QUESTIONS_DB`).
- Los PDF y planillas no se guardan en el servidor ni en la base: se
  generan en la respuesta y viven en la pantalla hasta descargarlos o
  enviarlos. Los PDF usan la tipografía Helvetica (sin emojis).
- El contexto de la plataforma reconoce artistas por nombre o alias del
  padrón (mínimo 3 letras, hasta 2 artistas por pregunta). Si un artista no
  está cargado, VPO AI responde con criterio general y lo dice.
- Una respuesta guardada es la última que dio el modelo para esa
  pregunta: si el dato cambió (cifras, fechas, noticias), hay que tocar
  "Actualizar".
- Necesita HTTPS para el micrófono (Vercel lo tiene; en local, `localhost`
  alcanza).
