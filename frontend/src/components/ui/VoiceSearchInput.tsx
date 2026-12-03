import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Search, X, Check, Loader2, AlertCircle, Globe } from 'lucide-react';

export interface VoiceSearchInputProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  resultCount?: number;
  totalCount?: number;
  isLoading?: boolean;
  compact?: boolean;
}

type VoiceStatus = 'idle' | 'starting' | 'listening' | 'review' | 'error';

const LANG_OPTIONS = [
  { code: 'en-IN', label: 'EN-IN', fullLabel: 'English (India)' },
  { code: 'hi-IN', label: 'HI-IN', fullLabel: 'Hindi (India)' },
];

export const VoiceSearchInput: React.FC<VoiceSearchInputProps> = ({
  value,
  onChange,
  placeholder = 'Search by name, code, or speak...',
  className = '',
  ariaLabel = 'Search with text or voice',
  resultCount,
  totalCount,
  isLoading = false,
  compact = false,
}) => {
  const [draft, setDraft] = useState<string>(value);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>('idle');
  const [interimText, setInterimText] = useState<string>('');
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const [lang, setLang] = useState<string>('en-IN');

  const recognitionRef = useRef<any>(null);
  const userStoppedRef = useRef<boolean>(false);

  const SpeechRecognitionCtor =
    typeof window !== 'undefined'
      ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      : null;
  const isSpeechSupported = Boolean(SpeechRecognitionCtor);

  // Sync external clears/resets into draft unless waiting for explicit voice review
  useEffect(() => {
    if (voiceStatus !== 'review' && voiceStatus !== 'listening') {
      setDraft(value);
    }
  }, [value, voiceStatus]);

  // Clean up recognition only on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore unmount cleanup errors
        }
      }
    };
  }, []);

  const stopRecording = () => {
    userStoppedRef.current = true;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        setVoiceStatus(draft ? 'review' : 'idle');
      }
    }
  };

  const startRecording = () => {
    setVoiceMessage(null);
    setInterimText('');

    if (!isSpeechSupported) {
      setVoiceStatus('error');
      setVoiceMessage(
        'Voice recognition is not supported in this browser. Keyboard search remains available.'
      );
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = lang;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      userStoppedRef.current = false;
      recognitionRef.current = recognition;
      setVoiceStatus('starting');

      let latestTranscript = '';

      recognition.onstart = () => {
        setVoiceStatus('listening');
        setVoiceMessage(null);
      };

      recognition.onresult = (event: any) => {
        let finalStr = '';
        let interimStr = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalStr += piece;
          } else {
            interimStr += piece;
          }
        }
        const combined = (finalStr || interimStr).trim();
        latestTranscript = combined;
        setInterimText(interimStr.trim());
        if (combined) {
          // Display inside the search field for review without auto-executing search
          setDraft(combined);
        }
      };

      recognition.onerror = (event: any) => {
        const errCode = event?.error || 'unknown';
        let msg = 'Voice recognition interrupted. Please try again or type your search.';
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          msg =
            'Microphone permission denied. Enable microphone access in browser settings or type your query.';
        } else if (errCode === 'network') {
          msg =
            'Network error prevented speech transcription. Check connection or type your query.';
        } else if (errCode === 'audio-capture') {
          msg = 'No microphone detected on this device. Use keyboard search instead.';
        } else if (errCode === 'no-speech') {
          msg = 'No speech detected. Click the microphone and speak clearly.';
        }
        setVoiceStatus('error');
        setVoiceMessage(msg);
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setInterimText('');
        setVoiceStatus((prev) => {
          if (prev === 'error') return 'error';
          if (latestTranscript) {
            setDraft(latestTranscript);
            return 'review';
          }
          return 'idle';
        });
      };

      recognition.start();
    } catch {
      setVoiceStatus('error');
      setVoiceMessage('Unable to start microphone capture. Keyboard search remains available.');
    }
  };

  const handleInputChange = (nextVal: string) => {
    setDraft(nextVal);
    if (voiceStatus === 'review') {
      // Let user edit recognized text before applying
      return;
    }
    onChange(nextVal);
  };

  const applyVoiceSearch = () => {
    onChange(draft);
    setVoiceStatus('idle');
    setVoiceMessage(null);
  };

  const clearAll = () => {
    if (voiceStatus === 'listening' || voiceStatus === 'starting') {
      stopRecording();
    }
    setDraft('');
    setInterimText('');
    setVoiceStatus('idle');
    setVoiceMessage(null);
    onChange('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyVoiceSearch();
    }
  };

  const isListening = voiceStatus === 'listening' || voiceStatus === 'starting';
  const currentLangLabel = LANG_OPTIONS.find((l) => l.code === lang)?.fullLabel || lang;

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div
        className={`flex items-center h-11 bg-white border rounded-lg transition-colors ${
          isListening
            ? 'border-[#DC2626] ring-2 ring-[#DC2626]/20'
            : voiceStatus === 'review'
            ? 'border-[#0D9488] ring-2 ring-[#0D9488]/25'
            : 'border-[#E2E8F0] focus-within:border-[#0D9488] focus-within:ring-2 focus-within:ring-[#0D9488]/20'
        }`}
      >
        <div className="pl-3 pr-2 text-[#64748B] shrink-0">
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin text-[#0D9488]" />
          ) : (
            <Search className="h-4 w-4" />
          )}
        </div>

        <input
          type="text"
          aria-label={ariaLabel}
          value={draft}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="flex-1 min-w-0 h-full bg-transparent text-base text-[#1E293B] placeholder-[#64748B]/75 focus:outline-none"
        />

        {(draft || value) && (
          <button
            type="button"
            onClick={clearAll}
            aria-label="Clear search and voice input"
            title="Clear search"
            className="p-1.5 text-[#64748B] hover:text-[#1E293B] shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        {/* Recognition Language Selector */}
        {!compact && (
          <div className="hidden sm:flex items-center border-l border-[#E2E8F0] pl-2 pr-1 shrink-0">
            <Globe className="h-3.5 w-3.5 text-[#64748B] mr-1" />
            <select
              aria-label="Voice recognition language"
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              disabled={isListening}
              className="text-sm font-medium text-[#64748B] bg-transparent focus:outline-none cursor-pointer"
            >
              {LANG_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Microphone Toggle Button */}
        <button
          type="button"
          onClick={isListening ? stopRecording : startRecording}
          aria-label={isListening ? 'Stop voice recording' : 'Start voice search'}
          title={
            !isSpeechSupported
              ? 'Voice search unsupported in this browser'
              : isListening
              ? 'Stop voice recording'
              : `Voice search (${currentLangLabel})`
          }
          className={`h-full px-3 border-l border-[#E2E8F0] rounded-r-lg flex items-center gap-1.5 text-sm font-medium transition-colors shrink-0 ${
            isListening
              ? 'bg-red-50 text-[#DC2626] hover:bg-red-100'
              : !isSpeechSupported
              ? 'bg-slate-50 text-[#64748B] hover:bg-slate-100'
              : 'bg-[#F5F7FA] text-[#16324F] hover:bg-[#EEF3F8]'
          }`}
        >
          {voiceStatus === 'starting' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-[#0D9488]" />
              <span className="hidden md:inline">Starting...</span>
            </>
          ) : voiceStatus === 'listening' ? (
            <>
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#DC2626] opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#DC2626]" />
              </span>
              <Square className="h-3.5 w-3.5 fill-current" />
              <span className="hidden md:inline">Stop</span>
            </>
          ) : (
            <Mic className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Listening Indicator / Review Prompt / Error / Result Count */}
      {isListening && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-red-50 border border-red-200 text-sm text-[#991B1B]">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#DC2626] animate-pulse" />
            <span>
              Listening ({currentLangLabel})...{' '}
              {interimText ? <strong className="font-medium">“{interimText}”</strong> : 'Speak clearly'}
            </span>
          </div>
          <button
            type="button"
            onClick={stopRecording}
            className="text-sm font-semibold underline hover:no-underline"
          >
            Stop Recording
          </button>
        </div>
      )}

      {voiceStatus === 'review' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-[#F0FDFA] border border-[#0D9488]/40 text-sm text-[#16324F]">
          <span>
            Voice input captured in search box — review or edit text, then click <strong>Apply Search</strong>.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={applyVoiceSearch}
              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#0D9488] hover:bg-[#0F766E] text-white text-sm font-medium"
            >
              <Check className="h-4 w-4" /> Apply Search
            </button>
            <button
              type="button"
              onClick={clearAll}
              className="px-2.5 py-1 rounded border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#1E293B] text-sm font-medium"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {voiceStatus === 'error' && voiceMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-amber-50 border border-amber-200 text-sm text-[#92400E]"
        >
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 text-[#D97706] shrink-0" />
            {voiceMessage}
          </span>
          <button
            type="button"
            onClick={() => {
              setVoiceStatus('idle');
              setVoiceMessage(null);
            }}
            className="text-sm font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {resultCount !== undefined && totalCount !== undefined && value.trim() !== '' && (
        <p className="text-sm text-[#64748B] tabular-nums">
          Showing <strong className="text-[#1E293B]">{resultCount}</strong> of {totalCount} result(s) for “{value}”
        </p>
      )}
    </div>
  );
};
