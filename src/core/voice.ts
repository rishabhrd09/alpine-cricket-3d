// The written commentary read aloud, by a voice that is installed on this computer. Voices that work over the network
// are never used: what is said about a match stays on the machine, like everything else in the game.
let voice: SpeechSynthesisVoice | null = null, looked = false;
const TASTE = ['en-GB', 'en-AU', 'en-NZ', 'en-IN', 'en-ZA', 'en-IE', 'en'];

function find(): SpeechSynthesisVoice | null {
  if (typeof speechSynthesis === 'undefined') return null;
  const here = speechSynthesis.getVoices().filter((v) => v.localService && v.lang.replace('_', '-').startsWith('en'));
  for (const t of TASTE) { const v = here.find((x) => x.lang.replace('_', '-').startsWith(t)); if (v) return v; }
  return null;
}
/** Is there a voice on this computer that can do it? The list can arrive a moment after the page. */
export function canSpeak(): boolean {
  if (!looked && typeof speechSynthesis !== 'undefined') { looked = true; speechSynthesis.addEventListener?.('voiceschanged', () => { voice = find(); }); }
  return (voice ??= find()) !== null;
}
/** Says it, cutting off whatever was still being said. `keen` for the big moments. */
export function speak(text: string, volume: number, keen = false): void {
  if (volume <= 0.01 || !canSpeak()) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice; u.lang = voice?.lang ?? 'en-GB'; u.volume = Math.min(1, volume); u.rate = keen ? 1.18 : 1.06; u.pitch = keen ? 1.12 : 1;
  speechSynthesis.speak(u);
}
export function hush(): void { if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); }
