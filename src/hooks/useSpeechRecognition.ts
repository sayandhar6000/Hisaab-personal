import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionInstanceLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: ((this: SpeechRecognitionInstanceLike, ev: Event) => unknown) | null;
  onend: ((this: SpeechRecognitionInstanceLike, ev: Event) => unknown) | null;
  onerror:
    | ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionErrorEventLike) => unknown)
    | null;
  onresult:
    | ((this: SpeechRecognitionInstanceLike, ev: SpeechRecognitionEventLike) => unknown)
    | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstanceLike;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function joinSegments(base: string, addition: string): string {
  const b = base.trim();
  const a = addition.trim();
  if (!b) return a;
  if (!a) return b;
  return `${b} ${a}`;
}

function mapSpeechError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Allow mic access in your browser settings or type below.';
    case 'no-speech':
      return 'No speech detected. Tap the mic and try again.';
    case 'audio-capture':
      return 'No microphone detected. Check your audio input device.';
    case 'network':
      return 'Speech recognition network error. You can keep typing instead.';
    case 'aborted':
      return '';
    default:
      return 'Voice input stopped unexpectedly. Please try again or type your command.';
  }
}

export interface UseSpeechRecognitionOptions {
  /** Called continuously while listening with combined text for the chat composer. */
  onTranscriptChange: (value: string, isInterim: boolean) => void;
  /** Called when listening ends with a final settled transcript. */
  onFinalTranscript?: (value: string) => void;
  /** Returns the current composer text when recording starts so speech appends cleanly. */
  getCurrentValue: () => string;
  lang?: string;
}

export interface UseSpeechRecognitionResult {
  isSupported: boolean;
  isListening: boolean;
  interimText: string;
  error: string | null;
  startListening: () => void;
  stopListening: () => void;
  clearError: () => void;
}

export function useSpeechRecognition({
  onTranscriptChange,
  onFinalTranscript,
  getCurrentValue,
  lang,
}: UseSpeechRecognitionOptions): UseSpeechRecognitionResult {
  const [isSupported] = useState<boolean>(() => Boolean(getSpeechRecognitionCtor()));
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const baseValueRef = useRef('');
  const finalTranscriptRef = useRef('');
  const interimRef = useRef('');
  const stoppingRef = useRef(false);
  const onTranscriptChangeRef = useRef(onTranscriptChange);
  const getCurrentValueRef = useRef(getCurrentValue);

  onTranscriptChangeRef.current = onTranscriptChange;
  getCurrentValueRef.current = getCurrentValue;

  const cleanupInstance = useCallback((abort: boolean) => {
    const instance = recognitionRef.current;
    if (!instance) return;
    instance.onstart = null;
    instance.onresult = null;
    instance.onerror = null;
    instance.onend = null;
    recognitionRef.current = null;
    try {
      if (abort) {
        instance.abort();
      } else {
        instance.stop();
      }
    } catch {
      // Ignore invalid-state errors when stopping an already ended session
    }
  }, []);

  const stopListening = useCallback(() => {
    if (!recognitionRef.current) {
      setIsListening(false);
      setInterimText('');
      return;
    }
    stoppingRef.current = true;
    try {
      recognitionRef.current.stop();
    } catch {
      cleanupInstance(true);
      setIsListening(false);
      setInterimText('');
    }
  }, [cleanupInstance]);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser.');
      return;
    }
    if (recognitionRef.current || isListening) {
      return;
    }

    setError(null);
    setInterimText('');
    stoppingRef.current = false;
    baseValueRef.current = getCurrentValueRef.current();
    finalTranscriptRef.current = '';

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = lang || (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-IN');

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let finalChunk = '';
      let interimChunk = '';

      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const phrase = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalChunk += `${phrase} `;
        } else {
          interimChunk += phrase;
        }
      }

      const cleanFinal = finalChunk.trim();
      const cleanInterim = interimChunk.trim();
      finalTranscriptRef.current = cleanFinal;
      interimRef.current = cleanInterim;
      setInterimText(cleanInterim);

      const combined = joinSegments(
        baseValueRef.current,
        joinSegments(cleanFinal, cleanInterim),
      );
      onTranscriptChangeRef.current(combined, cleanInterim.length > 0);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      const message = mapSpeechError(event.error);
      if (message) {
        setError(message);
      }
      interimRef.current = '';
      setInterimText('');
    };

    recognition.onend = () => {
      const settled = joinSegments(
        baseValueRef.current,
        finalTranscriptRef.current || interimRef.current,
      );
      if (finalTranscriptRef.current || interimRef.current) {
        onTranscriptChangeRef.current(settled, false);
        onFinalTranscript?.(settled);
      }
      recognitionRef.current = null;
      stoppingRef.current = false;
      interimRef.current = '';
      setIsListening(false);
      setInterimText('');
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      cleanupInstance(true);
      setIsListening(false);
      setError('Could not start voice recognition. Check microphone permissions.');
    }
  }, [cleanupInstance, isListening, lang]);

  useEffect(() => {
    return () => {
      cleanupInstance(true);
    };
  }, [cleanupInstance]);

  const clearError = useCallback(() => setError(null), []);

  return {
    isSupported,
    isListening,
    interimText,
    error,
    startListening,
    stopListening,
    clearError,
  };
}
