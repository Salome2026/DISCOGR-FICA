// Utilidades de audio del lado del navegador para la pantalla /ai: captura
// del micrófono con niveles reales para las ondas, grabación cruda a WAV
// (sin MediaRecorder: el formato cambia por navegador — webm en Chrome,
// mp4 en iOS — y Gemini no acepta cualquiera; PCM/WAV a 16 kHz lo entiende
// siempre y pesa poco), reconocimiento de voz nativo del navegador para la
// transcripción en vivo, y reproducción de la respuesta en voz.

export type MicCapture = {
  context: AudioContext;
  analyser: AnalyserNode;
  stream: MediaStream;
  // Nivel RMS instantáneo 0..1 del último bloque — para detectar silencio.
  level: () => number;
  // Corta la captura y devuelve lo grabado como WAV mono 16 kHz 16-bit.
  stop: () => { wav: Blob; durationMs: number; hadSpeech: boolean };
};

const TARGET_RATE = 16000;
const SPEECH_LEVEL = 0.012;

export async function startMicCapture(): Promise<MicCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
  const context = new AudioContext();
  // iOS crea el contexto suspendido hasta un gesto: esto corre dentro del
  // tap sobre el micrófono, así que resume() acá es válido.
  if (context.state === "suspended") await context.resume().catch(() => {});

  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.75;
  source.connect(analyser);

  // ScriptProcessorNode está marcado como obsoleto pero es lo único que
  // funciona igual en Chrome, Safari (iOS incluido) y Firefox sin un
  // archivo aparte de AudioWorklet. Se conecta a un GainNode en 0 porque
  // Chrome no dispara onaudioprocess si el nodo no llega a destination.
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const chunks: Float32Array[] = [];
  let lastLevel = 0;
  let hadSpeech = false;
  processor.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(input));
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    lastLevel = Math.sqrt(sum / input.length);
    if (lastLevel > SPEECH_LEVEL) hadSpeech = true;
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);

  const startedAt = Date.now();
  return {
    context,
    analyser,
    stream,
    level: () => lastLevel,
    stop: () => {
      processor.disconnect();
      source.disconnect();
      mute.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      context.close().catch(() => {});
      const wav = encodeWav(chunks, context.sampleRate, TARGET_RATE);
      return { wav, durationMs: Date.now() - startedAt, hadSpeech };
    },
  };
}

function encodeWav(chunks: Float32Array[], inputRate: number, outputRate: number): Blob {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  const ratio = inputRate / outputRate;
  const outLength = Math.floor(merged.length / ratio);
  const pcm = new Int16Array(outLength);
  // Promedio de las muestras que caen en cada muestra de salida — filtro
  // anti-alias básico, suficiente para voz.
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let n = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j];
      n++;
    }
    const s = n ? Math.max(-1, Math.min(1, sum / n)) : 0;
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (pos: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, outputRate, true);
  view.setUint32(28, outputRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  new Int16Array(buffer, 44).set(pcm);
  return new Blob([buffer], { type: "audio/wav" });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// --- Reconocimiento de voz nativo (transcripción en vivo) -----------------

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export function speechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export type LiveTranscriber = {
  // Texto confirmado + lo provisorio, para mostrar mientras habla.
  stop: () => void;
  abort: () => void;
};

export function startLiveTranscriber(opts: {
  lang: string;
  onUpdate: (finalText: string, interimText: string) => void;
  onEnd: (finalText: string) => void;
}): LiveTranscriber | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = opts.lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finalText = "";
  let ended = false;
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const t = r[0]?.transcript ?? "";
      if (r.isFinal) finalText = `${finalText} ${t}`.trim();
      else interim += t;
    }
    opts.onUpdate(finalText, interim.trim());
  };
  rec.onerror = () => {
    // "no-speech", "aborted", "network"... en todos los casos el flujo
    // sigue con lo que haya (o con el audio crudo) — onend lo cierra.
  };
  rec.onend = () => {
    if (ended) return;
    ended = true;
    opts.onEnd(finalText);
  };
  try {
    rec.start();
  } catch {
    return null;
  }
  return {
    stop: () => {
      try {
        rec.stop();
      } catch {
        if (!ended) {
          ended = true;
          opts.onEnd(finalText);
        }
      }
    },
    abort: () => {
      ended = true;
      try {
        rec.abort();
      } catch {}
    },
  };
}

// --- Voz de la respuesta ---------------------------------------------------
// Por defecto la voz del propio dispositivo (SpeechSynthesis, gratis y sin
// red) eligiendo la voz en español más natural que tenga; la voz de Gemini
// (VPO_AI_TTS) queda detrás de la aprobación de costo.

export type Speaker = {
  // Encola un fragmento (una o varias oraciones). Arranca solo.
  enqueue: (text: string) => void;
  // Avisa que no viene más texto: cuando termine la cola, llama a onIdle.
  finish: () => void;
  // Corta ya (barge-in).
  cancel: () => void;
  // Analizador real del audio reproducido (solo voz Gemini) para las ondas.
  analyser: () => AnalyserNode | null;
};

// Las voces del sistema cargan asincrónicas en Chrome/Android: pedirlas
// una vez al abrir la pantalla hace que la primera respuesta ya salga con
// la voz buena y no con la básica.
export function preloadVoices(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", () => window.speechSynthesis.getVoices(), { once: true });
  } catch {}
}

// Elige la voz en español más natural del dispositivo. Primero por región
// (rioplatense, después latinoamericana, después neutra/España) y, dentro
// de cada una, las voces "natural/enhanced/premium/neural" (Siri mejorada
// en iOS, Google en Android/Chrome, Microsoft Natural en Windows) antes que
// la básica, que es la que suena robótica.
const VOICE_REGIONS = ["es-ar", "es-uy", "es-419", "es-us", "es-mx", "es-cl", "es-co", "es-es", "es"];
const VOICE_QUALITY = /natural|enhanced|premium|neural|siri|google|microsoft|wavenet|studio/i;
const SPEECH_RATE = 1.25;

export function pickSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith("es"));
  if (!voices.length) return null;
  const score = (v: SpeechSynthesisVoice) => {
    const lang = v.lang.replace("_", "-").toLowerCase();
    const region = VOICE_REGIONS.findIndex((r) => lang === r || lang.startsWith(r + "-"));
    const regionScore = region < 0 ? 0 : (VOICE_REGIONS.length - region) * 10;
    const quality = VOICE_QUALITY.test(v.name) ? 5 : 0;
    const local = v.localService ? 1 : 0;
    const compact = /compact|eloquence|espeak/i.test(v.name) ? -8 : 0;
    return regionScore + quality + local + compact;
  };
  return [...voices].sort((a, b) => score(b) - score(a))[0];
}

// Voz del dispositivo: lee cada fragmento en orden a medida que llega el
// texto. No hay acceso al audio, así que analyser() es null y las ondas de
// "Voz" se animan con una cadencia de habla.
export function createBrowserSpeaker(opts: { onStart: () => void; onIdle: () => void; onError: (msg: string) => void }): Speaker {
  const queue: string[] = [];
  let speaking = false;
  let finished = false;
  let cancelled = false;
  let started = false;

  const checkIdle = () => {
    if (!speaking && !queue.length && finished && !cancelled) opts.onIdle();
  };
  const next = () => {
    if (cancelled || speaking) return;
    const text = queue.shift();
    if (!text) {
      checkIdle();
      return;
    }
    speaking = true;
    if (!started) {
      started = true;
      opts.onStart();
    }
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickSpanishVoice();
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = "es-AR";
    }
    // A Salomé la voz a velocidad 1 le resultó muy lenta: ritmo ágil, como
    // alguien que habla con soltura (en iOS la escala también es más lenta
    // que en Android a igual valor).
    u.rate = SPEECH_RATE;
    u.pitch = 1;
    u.onend = () => {
      speaking = false;
      next();
    };
    u.onerror = (e) => {
      speaking = false;
      if (e.error !== "interrupted" && e.error !== "canceled") opts.onError("Este dispositivo no pudo leer la respuesta en voz alta; queda en texto.");
      next();
    };
    window.speechSynthesis.speak(u);
  };

  return {
    enqueue: (text) => {
      if (cancelled || !text.trim()) return;
      queue.push(text.trim());
      next();
    },
    finish: () => {
      finished = true;
      checkIdle();
    },
    cancel: () => {
      cancelled = true;
      queue.length = 0;
      try {
        window.speechSynthesis.cancel();
      } catch {}
    },
    analyser: () => null,
  };
}

// Voz de Gemini (/api/ai/tts): se pide el audio de cada fragmento apenas
// llega, se decodifica y se reproduce en orden a través de un AnalyserNode
// para que las ondas de "Voz" sean las del audio real.
export function createGeminiSpeaker(opts: {
  onStart: () => void;
  onIdle: () => void;
  onError: (msg: string) => void;
}): Speaker {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.75;
  analyser.connect(context.destination);
  const pending: Promise<AudioBuffer | null>[] = [];
  let playing = false;
  let finished = false;
  let cancelled = false;
  let started = false;
  let current: AudioBufferSourceNode | null = null;

  const fetchClip = async (text: string): Promise<AudioBuffer | null> => {
    try {
      const res = await fetch("/api/ai/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "No se pudo generar la voz.");
      const buf = await res.arrayBuffer();
      return await context.decodeAudioData(buf);
    } catch (err) {
      opts.onError(err instanceof Error ? err.message : "No se pudo generar la voz.");
      return null;
    }
  };

  const checkIdle = () => {
    if (!playing && !pending.length && finished && !cancelled) {
      context.close().catch(() => {});
      opts.onIdle();
    }
  };
  const playNext = async () => {
    if (cancelled || playing) return;
    const p = pending.shift();
    if (!p) {
      checkIdle();
      return;
    }
    playing = true;
    const buffer = await p;
    if (cancelled) return;
    if (!buffer) {
      playing = false;
      playNext();
      return;
    }
    if (context.state === "suspended") await context.resume().catch(() => {});
    if (!started) {
      started = true;
      opts.onStart();
    }
    const src = context.createBufferSource();
    src.buffer = buffer;
    src.connect(analyser);
    current = src;
    src.onended = () => {
      playing = false;
      current = null;
      playNext();
    };
    src.start();
  };

  return {
    enqueue: (text) => {
      if (cancelled || !text.trim()) return;
      pending.push(fetchClip(text.trim()));
      playNext();
    },
    finish: () => {
      finished = true;
      checkIdle();
    },
    cancel: () => {
      cancelled = true;
      pending.length = 0;
      try {
        current?.stop();
      } catch {}
      context.close().catch(() => {});
    },
    analyser: () => (cancelled ? null : analyser),
  };
}

// Divide texto que va llegando en fragmentos listos para hablar: corta en
// fin de oración (o de línea) y, para la voz de Gemini, junta varias
// oraciones por pedido para no hacer una llamada por cada frase corta.
export function createSentenceChunker(opts: { minChars: number; onChunk: (text: string) => void }) {
  let buffer = "";
  const flushReady = () => {
    // Busca el último límite de oración disponible en el buffer.
    const re = /[.!?…](?=\s)|\n/g;
    let lastBoundary = -1;
    let m: RegExpExecArray | null;
    while ((m = re.exec(buffer))) {
      const end = m.index + m[0].length;
      if (end >= opts.minChars) lastBoundary = end;
    }
    if (lastBoundary < 0) return;
    const chunk = buffer.slice(0, lastBoundary).trim();
    buffer = buffer.slice(lastBoundary);
    if (chunk) opts.onChunk(chunk);
  };
  return {
    push: (text: string) => {
      buffer += text;
      flushReady();
    },
    flush: () => {
      const rest = buffer.trim();
      buffer = "";
      if (rest) opts.onChunk(rest);
    },
  };
}
