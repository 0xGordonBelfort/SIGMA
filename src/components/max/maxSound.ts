// Max AI — synthesized "awakening" tone.
//
// A cinematic, ethereal power-up sound that swells underneath the
// orb's particle animation. Built procedurally with the Web Audio
// API so we don't ship an audio asset (no .mp3 to fetch, no codec
// questions, no per-platform volume normalization, no licensing
// concerns). All synthesis happens in the browser at playback
// time.
//
// Design intent — rising, ethereal, swelling:
//
//   • Long sustained sine voices (no harsh transients).
//   • A lowpass filter that SWEEPS from 500 Hz → 7 kHz across the
//     buildup ("filter opening" = the sound brightening and
//     "rising" toward the peak).
//   • Open-fifths / sus2 chord voicing (C – G – D – E – G one
//     octave up) — no thirds, no resolved major-triad heroism;
//     stacked fifths feel floating and ethereal.
//   • Sub-bass drone underneath the whole thing — felt more than
//     heard, gives the cinematic foundation without ever crowding
//     the upper harmonics.
//   • Band-passed air noise during the acceleration phase reads
//     as a "gathering rush" without any percussive hit.
//   • High-passed shimmer that crests at peak chaos for the
//     sparkly resolution.
//   • One subtle sub-thump precisely at the moment the particle
//     hits peak chaos (3.9 s) — a single resolution beat, not the
//     big multi-hit montage of the previous version.
//
// Timing — aligned to `<ParticleLayer />` in MaxOrb.tsx:
//
//     t = 0.0 s  — modal opens; canvas pre-roll begins
//     t = 0.9 s  — particle animation starts; audio fade-in begins
//     t = 1.9 s  — particle enters acceleration phase
//     t = 3.9 s  — particle hits peak chaos; resolution impact
//     t = 5.5 s  — awakening complete (MaxAIModal flips to 'done');
//                  audio sustains briefly then begins its tail
//     t = 9.0 s  — silence; audio context auto-closes
//
// The first 0.9 s is encoded as leading silence in the master gain
// envelope (master.gain stays at 0). This matches the canvas pre-
// roll inside `<ParticleLayer />`, so visual and audio enter
// together.
//
// Browser autoplay policy: AudioContext can play immediately when
// instantiated inside a user-gesture stack. The awakening always
// fires from the click that opens the modal (or the reboot
// button), which IS the gesture, so this works in modern
// browsers. Silent failure if blocked.

/** Total wall-clock length of the synthesized sound in ms.
 *  Leading 0.9 s is silent (matches the canvas pre-roll), the
 *  audible swell occupies 0.9–5.5 s, and the tail fades to
 *  silence by 9.0 s. */
export const AWAKENING_SOUND_DURATION_MS = 9000;

/** Plays the awakening tone. Returns a synchronous `stop()`
 *  function the caller can invoke to cut the sound short (e.g.
 *  the modal closes mid-awakening). The audio also tears itself
 *  down on its natural completion, so a caller that never calls
 *  `stop()` is safe — no leaked AudioContexts. */
export function playAwakeningSound(): () => void {
  if (typeof window === "undefined") return () => {};

  const AudioContextCtor: typeof AudioContext | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextCtor) return () => {};

  let ctx: AudioContext;
  try {
    ctx = new AudioContextCtor();
  } catch {
    return () => {};
  }

  // Resume in the background; even if it fails (rare), the
  // scheduled events will just be silent.
  ctx.resume().catch(() => {
    /* best-effort */
  });

  const now = ctx.currentTime;
  const end = now + AWAKENING_SOUND_DURATION_MS / 1000;

  // ─── Master gain ────────────────────────────────────────────
  // Three-stage swell after the leading 0.9 s of silence:
  //   0.9 → 1.6 s  : barely-there warm-up (0.05)
  //   1.6 → 2.7 s  : gathering (0.20)
  //   2.7 → 3.9 s  : surge toward peak (0.42)
  //   3.9 → 5.5 s  : peak sustained
  //   5.5 → 7.0 s  : first fade plateau (0.18) — under the tail
  //   7.0 → 9.0 s  : long graceful fade to silence
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, now);
  master.gain.setValueAtTime(0, now + 0.9);
  master.gain.linearRampToValueAtTime(0.05, now + 1.6);
  master.gain.linearRampToValueAtTime(0.2, now + 2.7);
  master.gain.linearRampToValueAtTime(0.42, now + 3.9);
  master.gain.setValueAtTime(0.42, now + 5.5);
  master.gain.linearRampToValueAtTime(0.18, now + 7.0);
  master.gain.linearRampToValueAtTime(0.0001, end);
  master.connect(ctx.destination);

  // ─── Sub-bass drone ─────────────────────────────────────────
  // C2 (~65.4 Hz) and G2 (~98 Hz), detuned a few cents for
  // chorus, through a soft lowpass. Foundation of the sound —
  // felt more than heard. Fades in across the slow orbit, holds
  // through the peak, then mirrors the master's long tail.
  const subLowpass = ctx.createBiquadFilter();
  subLowpass.type = "lowpass";
  subLowpass.frequency.value = 180;
  subLowpass.Q.value = 0.7;
  subLowpass.connect(master);

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0, now);
  subGain.gain.setValueAtTime(0, now + 0.9);
  subGain.gain.linearRampToValueAtTime(0.78, now + 2.6);
  subGain.gain.setValueAtTime(0.78, now + 5.5);
  subGain.gain.linearRampToValueAtTime(0.18, now + 7.5);
  subGain.gain.linearRampToValueAtTime(0.0001, end - 0.05);
  subGain.connect(subLowpass);

  [65.4, 98.0].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq;
    osc.detune.value = i === 0 ? -4 : 5;
    osc.connect(subGain);
    osc.start(now);
    osc.stop(end);
  });

  // ─── Harmonic pad (open-fifths / sus2 voicing) ──────────────
  // Five sine voices entering low → high, staggered across the
  // buildup so the chord audibly assembles upward. All voices
  // route through a lowpass that opens from 500 Hz → 7 kHz over
  // the acceleration window — the "filter opening up" sweep is
  // what carries the sound from murky to brilliant. Slight per-
  // voice detuning gives a gentle chorus shimmer.
  const padFilter = ctx.createBiquadFilter();
  padFilter.type = "lowpass";
  padFilter.Q.value = 0.85;
  padFilter.frequency.setValueAtTime(500, now);
  padFilter.frequency.setValueAtTime(500, now + 1.5);
  padFilter.frequency.exponentialRampToValueAtTime(7000, now + 4.5);
  padFilter.connect(master);

  /** [freqHz, entrySec, peakLevel, fadeUpSec] */
  const PAD_VOICES: ReadonlyArray<[number, number, number, number]> = [
    [261.63, 0.9, 0.34, 1.1], // C4
    [392.0, 1.4, 0.3, 1.2], // G4
    [587.33, 2.0, 0.26, 1.3], // D5  — open 5th + 9th
    [659.25, 2.7, 0.22, 1.2], // E5  — adds floating colour
    [783.99, 3.3, 0.2, 1.2], // G5  — highest shimmer voice
  ];
  PAD_VOICES.forEach(([freq, entry, peak, fadeUp], i) => {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq;
    osc.detune.value = (i - 2) * 4; // -8 .. +8 cents

    const voice = ctx.createGain();
    voice.gain.setValueAtTime(0, now);
    voice.gain.setValueAtTime(0, now + entry - 0.02);
    voice.gain.linearRampToValueAtTime(peak, now + entry + fadeUp);
    voice.gain.setValueAtTime(peak, now + 5.5);
    voice.gain.linearRampToValueAtTime(peak * 0.42, now + 7.0);
    voice.gain.linearRampToValueAtTime(0.0001, end - 0.05);

    osc.connect(voice);
    voice.connect(padFilter);
    osc.start(now);
    osc.stop(end);
  });

  // ─── Air swoosh (the "rising rush") ────────────────────────
  // Band-passed white noise whose center frequency climbs
  // exponentially across the acceleration phase. Reads as
  // gathering energy without any percussive content — the
  // particle's motion getting louder.
  const noiseBuffer = ctx.createBuffer(
    1,
    Math.ceil(ctx.sampleRate * (AWAKENING_SOUND_DURATION_MS / 1000)),
    ctx.sampleRate
  );
  const noiseData = noiseBuffer.getChannelData(0);
  for (let n = 0; n < noiseData.length; n++) {
    noiseData[n] = Math.random() * 2 - 1;
  }

  const swooshSrc = ctx.createBufferSource();
  swooshSrc.buffer = noiseBuffer;
  const swooshBp = ctx.createBiquadFilter();
  swooshBp.type = "bandpass";
  swooshBp.Q.value = 1.6;
  swooshBp.frequency.setValueAtTime(400, now);
  swooshBp.frequency.setValueAtTime(400, now + 1.5);
  swooshBp.frequency.exponentialRampToValueAtTime(3500, now + 4.0);
  const swooshGain = ctx.createGain();
  swooshGain.gain.setValueAtTime(0, now);
  swooshGain.gain.setValueAtTime(0, now + 1.4);
  swooshGain.gain.linearRampToValueAtTime(0.22, now + 3.5);
  swooshGain.gain.linearRampToValueAtTime(0.08, now + 5.0);
  swooshGain.gain.linearRampToValueAtTime(0.0001, now + 6.5);
  swooshSrc.connect(swooshBp);
  swooshBp.connect(swooshGain);
  swooshGain.connect(master);
  swooshSrc.start(now);
  swooshSrc.stop(end);

  // ─── High shimmer (the "ethereal sparkle") ─────────────────
  // High-passed noise (>6 kHz) that crests at peak chaos and
  // sustains as a sparkly tail. Provides the airy top end that
  // makes the sound feel ethereal rather than rumbly.
  const shimmerSrc = ctx.createBufferSource();
  shimmerSrc.buffer = noiseBuffer;
  const shimmerHp = ctx.createBiquadFilter();
  shimmerHp.type = "highpass";
  shimmerHp.frequency.value = 6000;
  shimmerHp.Q.value = 0.9;
  const shimmerGain = ctx.createGain();
  shimmerGain.gain.setValueAtTime(0, now);
  shimmerGain.gain.setValueAtTime(0, now + 3.2);
  shimmerGain.gain.linearRampToValueAtTime(0.16, now + 4.2);
  shimmerGain.gain.linearRampToValueAtTime(0.07, now + 5.5);
  shimmerGain.gain.linearRampToValueAtTime(0.0001, now + 7.5);
  shimmerSrc.connect(shimmerHp);
  shimmerHp.connect(shimmerGain);
  shimmerGain.connect(master);
  shimmerSrc.start(now);
  shimmerSrc.stop(end);

  // ─── Peak resolution impact (3.9 s) ────────────────────────
  // A single subtle sub-thump precisely when the particle hits
  // peak chaos — short sine sweep 78 → 36 Hz with a quick attack
  // and a long natural tail. Sells the moment without being a
  // jarring "boom".
  const impactTime = now + 3.9;
  const impactOsc = ctx.createOscillator();
  impactOsc.type = "sine";
  impactOsc.frequency.setValueAtTime(78, impactTime);
  impactOsc.frequency.exponentialRampToValueAtTime(36, impactTime + 0.28);
  const impactGain = ctx.createGain();
  impactGain.gain.setValueAtTime(0, impactTime - 0.01);
  impactGain.gain.linearRampToValueAtTime(0.55, impactTime + 0.02);
  impactGain.gain.exponentialRampToValueAtTime(0.001, impactTime + 1.1);
  impactOsc.connect(impactGain);
  impactGain.connect(subLowpass);
  impactOsc.start(impactTime);
  impactOsc.stop(impactTime + 1.2);

  // ─── Teardown ──────────────────────────────────────────────
  // Returns a stop() that the caller can use to cut the sound
  // immediately (modal close, reboot mid-tail, unmount). On
  // natural completion the same teardown runs via the timeout
  // below — calling `stop()` twice is safe.
  let torn = false;
  const teardown = (immediate: boolean): void => {
    if (torn) return;
    torn = true;
    if (immediate) {
      try {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(0, t + 0.08);
      } catch {
        /* context may already be closing */
      }
      window.setTimeout(() => {
        ctx.close().catch(() => {
          /* already closed */
        });
      }, 120);
    } else {
      ctx.close().catch(() => {
        /* already closed */
      });
    }
  };
  window.setTimeout(
    () => teardown(false),
    AWAKENING_SOUND_DURATION_MS + 200
  );
  return () => teardown(true);
}
