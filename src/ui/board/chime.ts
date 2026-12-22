/** The sound when the timer runs out: two soft notes made here, so there is no file to load. Silent where sound is not allowed. */
export function chime(): void {
  try {
    const audio = new AudioContext();
    const start = audio.currentTime + 0.02;
    [523.25, 659.25].forEach((pitch, index) => {
      const at = start + index * 0.28;
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.type = 'sine';
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(0.12, at + 0.04);
      volume.gain.exponentialRampToValueAtTime(0.0005, at + 1.1);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 1.2);
    });
    setTimeout(() => void audio.close().catch(() => undefined), 2000);
  } catch {
    // No sound on this computer.
  }
}
