// Fire Charts — the notes of the alert sounds and the player (Web Audio). It
// belongs to sounds.js, which loads this file with the first sound played.
// The notes of each sound: [start s, frequency Hz, length s, wave, gain, frequency at the end?]
export const SOUND_NOTES = {
  bell: [[0, 880, 1.2, 'sine', 0.55], [0, 1760, 0.6, 'sine', 0.18], [0, 2640, 0.3, 'sine', 0.08]],
  chime: [[0, 659, 0.5, 'sine', 0.45], [0.16, 784, 0.5, 'sine', 0.45], [0.32, 1047, 0.8, 'sine', 0.5]],
  beep: [[0, 988, 0.12, 'square', 0.18], [0.18, 988, 0.12, 'square', 0.18]],
  ding: [[0, 1568, 0.7, 'triangle', 0.5], [0, 3136, 0.25, 'sine', 0.1]],
  alarm: [[0, 740, 0.14, 'sawtooth', 0.14], [0.16, 988, 0.14, 'sawtooth', 0.14], [0.32, 740, 0.14, 'sawtooth', 0.14], [0.48, 988, 0.14, 'sawtooth', 0.14]],
  drop: [[0, 1400, 0.35, 'sine', 0.5, 420]],
};
/** How long a sound lasts, s. */
export const soundLength = (key) => Math.max(0, ...(SOUND_NOTES[key] || []).map(([at, , len]) => at + len));

let audio = null;
/** Forget the audio context (tests: another fake Web Audio). */
export const soundsReset = () => {
  audio = null;
};
/** Play sound `k` at volume `v` (0…1); true when the browser's audio is running. */
export async function play(k, v, Ctx = globalThis.AudioContext || globalThis.webkitAudioContext) {
  if (!SOUND_NOTES[k] || !(v > 0) || (!audio && typeof Ctx !== 'function')) return false;
  try {
    audio ||= new Ctx();
    if (audio.state === 'suspended') await audio.resume().catch(() => {});
    const t0 = audio.currentTime + 0.02;
    const master = audio.createGain();
    master.gain.value = v;
    master.connect(audio.destination);
    for (const [at, freq, len, wave, gain, end] of SOUND_NOTES[k]) {
      const osc = audio.createOscillator();
      const env = audio.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, t0 + at);
      if (end) osc.frequency.exponentialRampToValueAtTime(end, t0 + at + len);
      env.gain.setValueAtTime(0.0001, t0 + at);
      env.gain.exponentialRampToValueAtTime(gain, t0 + at + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      osc.connect(env);
      env.connect(master);
      osc.start(t0 + at);
      osc.stop(t0 + at + len + 0.05);
    }
    return audio.state === 'running';
  } catch {
    return false;
  }
}
