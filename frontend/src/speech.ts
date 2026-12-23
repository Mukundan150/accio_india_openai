// Browser-native Web Speech APIs. No audio is sent to this app's server.
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

export const canListen = Boolean(Recognition);
export const canSpeak = 'speechSynthesis' in window;
export const speechLang = (language: string) => (language === 'hi' ? 'hi-IN' : 'en-IN');

/** Returns a stop function. The transcript only fills the text box; the user still presses send. */
export function listen(lang: string, onText: (text: string) => void, onEnd: (error?: string) => void) {
  const recognition = new Recognition();
  recognition.lang = lang;
  recognition.interimResults = true;
  recognition.onresult = (e: any) => onText([...e.results].map((r: any) => r[0].transcript).join(''));
  recognition.onerror = (e: any) => onEnd(e.error);
  recognition.onend = () => onEnd();
  recognition.start();
  return () => recognition.abort();
}

export function speak(text: string) {
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text.replaceAll('**', ''));
  utterance.lang = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : 'en-IN';
  speechSynthesis.speak(utterance);
}
