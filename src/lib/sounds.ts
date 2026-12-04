// Sound effects (synthesised with Web Audio - no audio files needed) and the Arabic voice.
// Voice: plays /audio/level-N.mp3 if you add the file; otherwise falls back to the browser's Arabic text-to-speech.

const KEY = "number-adventure-sound";
let ctx: AudioContext | null = null;
let enabled = (() => { try { return localStorage.getItem(KEY) !== "off"; } catch { return true; } })();

export const isSoundOn = () => enabled;
export function setSoundOn(on: boolean) {
  enabled = on;
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode */ }
  if (!on) stopVoice();
}

function audio(): AudioContext | null {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** Call from any tap/click so phones allow sound later (browsers block audio until the user touches the page). */
export const unlockAudio = () => { audio(); };

function tone(freq: number, start: number, dur: number, type: OscillatorType = "sine", peak = 0.25) {
  const c = audio();
  if (!c) return;
  const t0 = c.currentTime + start;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

/** Short two-note "ding" when a sample is saved. */
export function playSave() {
  if (!enabled) return;
  tone(659.25, 0, 0.14);
  tone(987.77, 0.09, 0.28);
}

/** Rising fanfare when a level is finished. */
export function playLevelUp() {
  if (!enabled) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.11, 0.26, "triangle"));
  tone(1318.51, 0.5, 0.55, "triangle");
}

/** Sparkly "unlocked" sound when a new level opens. */
export function playUnlock() {
  if (!enabled) return;
  [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.08, 0.2, "triangle", 0.22));
  tone(1567.98, 0.45, 0.4, "sine", 0.18);
}

// ---- Arabic voice -------------------------------------------------------------------------------------------
let current: HTMLAudioElement | null = null;

export function stopVoice() {
  if (current) { current.pause(); current = null; }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

export function speakArabic(text: string, file?: string) {
  if (!enabled) return;
  stopVoice();
  let fellBack = false;
  const fallback = () => {
    if (fellBack || !("speechSynthesis" in window)) return;
    fellBack = true;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ar-SA";
    u.rate = 0.9;
    u.pitch = 1.1;
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("ar"));
    if (voice) u.voice = voice;
    window.speechSynthesis.speak(u);
  };
  if (!file) { fallback(); return; }
  const a = new Audio(file);
  current = a;
  a.onerror = fallback;                 // file missing / not audio -> browser voice
  a.play().catch(fallback);
}
