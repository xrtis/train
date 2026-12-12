// Read text aloud with the device's own voices (Web Speech API): free, no key, no network beyond
// what the device's speech engine does (on Android, usually Google's, with downloadable voices).

const synth: SpeechSynthesis | undefined = globalThis.speechSynthesis;
let voices: SpeechSynthesisVoice[] = [];
const load = () => (voices = synth?.getVoices() ?? []);
// the list often arrives after the page loads
synth?.addEventListener?.("voiceschanged", load);
load();

const tag = (lang: string) => lang.replace("_", "-").toLowerCase();

/** A voice for a language: the exact one ("fr-fr"), else any of the language ("fr" ⇒ "fr-CA"). */
function voiceFor(lang: string) {
  const want = tag(lang);
  const base = want.split("-")[0];
  return voices.find((v) => tag(v.lang) === want) ?? voices.find((v) => tag(v.lang).split("-")[0] === base);
}

/** Can the device read this language? (Before the voice list has loaded: hopefully.) */
export const canSpeak = (lang: string) => !!synth && (voices.length === 0 || !!voiceFor(lang));

/** Read `text` in `lang`, cutting off whatever was being read. */
export function speak(text: string, lang: string) {
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const voice = voiceFor(lang);
  // Android ignores a voice without its language: set both
  u.lang = voice ? voice.lang.replace("_", "-") : lang;
  if (voice) u.voice = voice;
  synth.speak(u);
}
