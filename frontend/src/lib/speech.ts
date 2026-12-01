// Browser speech recognition (Web Speech API). Available in Chrome and Edge; no API key required.
// The DOM typings do not include it, so the minimal surface we use is declared here.

export interface RecognitionAlternative {
  transcript: string;
}
export interface RecognitionResult {
  isFinal: boolean;
  0: RecognitionAlternative;
  length: number;
}
export interface RecognitionEvent {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResult };
}
export interface RecognitionErrorEvent {
  error: string;
}
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => SpeechRecognitionLike;

export function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Human-readable message for a recognition error code. Returns null for codes that should be ignored. */
export function recognitionErrorMessage(code: string): string | null {
  switch (code) {
    case "no-speech":
    case "aborted":
      return null; // normal during silence or when we stop on purpose
    case "not-allowed":
    case "service-not-allowed":
      return "마이크 사용이 허용되지 않았습니다. 주소창의 사이트 권한에서 마이크를 허용한 뒤 다시 시도하세요.";
    case "audio-capture":
      return "마이크를 찾을 수 없습니다. 장치 연결을 확인하세요.";
    case "network":
      return "브라우저의 음성 인식 서비스에 연결할 수 없습니다. 인터넷 연결을 확인하세요.";
    default:
      return `음성 인식 오류: ${code}`;
  }
}
