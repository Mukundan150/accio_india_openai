// Browser-native Web Speech APIs. No audio is sent to this app's server.
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

export const canListen = Boolean(Recognition);
export const canSpeak = 'speechSynthesis' in window;
export const speechLang = (language: string) => (language === 'hi' ? 'hi-IN' : 'en-IN');

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked. Allow it in your browser, or type instead.',
  'no-speech': 'No speech was heard. Try again or type instead.',
  network: 'Voice recognition needs a network connection. Type instead.',
  'audio-capture': 'No microphone was found.',
  'service-not-allowed': 'This browser does not offer speech recognition here. Try Chrome or Edge, or type instead.',
};
const BLOCKED_OUTSIDE = 'This site may use the microphone, but speech input was still refused. Check your system microphone settings, restart the browser, or type instead.';

/** The transcript only fills the text box; the user checks it and presses send. */
export function listen(lang: string, onText: (text: string) => void, onEnd: (problem?: string) => void) {
  const recognition = new Recognition();
  recognition.lang = lang;
  recognition.interimResults = true;
  recognition.onresult = (e: any) => onText([...e.results].map((r: any) => r[0].transcript).join(''));
  recognition.onerror = async (e: any) => {
    if (e.error === 'aborted') return;
    // Chrome can report "not allowed" although the site has permission; then the block is outside the page.
    const permitted = e.error === 'not-allowed'
      && await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then((p) => p.state === 'granted', () => false);
    onEnd(permitted ? BLOCKED_OUTSIDE : PROBLEMS[e.error] ?? `Voice input failed: ${e.error}`);
  };
  recognition.onend = () => onEnd();
  recognition.start();
  return { stop: () => recognition.stop(), cancel: () => recognition.abort() };
}

export function speak(text: string, onEnd?: () => void) {
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text.replace(/\*\*|~~|`/g, ''));
  utterance.lang = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : 'en-IN';
  utterance.onend = utterance.onerror = () => onEnd?.();
  speechSynthesis.speak(utterance);
}
