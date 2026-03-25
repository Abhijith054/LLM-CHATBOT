/**
 * Language detection utility
 * Detects the language of user input and returns language code
 */

// Common language patterns and keywords
const LANGUAGE_PATTERNS: { [key: string]: { patterns: RegExp[]; code: string; name: string } } = {
  malayalam: {
    patterns: [
      /[\u0D00-\u0D7F]/, // Malayalam Unicode range
      /നമസ്കാരം|ഹലോ|എന്താണ്|എങ്ങനെ|എവിടെ|എപ്പോൾ|എന്ത്|ആര്|എങ്ങനെയാണ്|എവിടെയാണ്/i,
      /സ്ഥലം|സമയം|ഫീസ്|ഫാക്കൽറ്റി|സ്റ്റാഫ്|റൂം|ക്ലാസ്|പരീക്ഷ|ടൈംടേബിൾ/i,
    ],
    code: 'ml',
    name: 'Malayalam',
  },
  english: {
    patterns: [
      /^[a-zA-Z0-9\s.,!?'"()-]+$/, // Only English characters
      /hello|hi|hey|what|where|when|how|who|why|which/i,
      /fee|faculty|staff|room|class|exam|timetable|location|directions/i,
    ],
    code: 'en',
    name: 'English',
  },
  hindi: {
    patterns: [
      /[\u0900-\u097F]/, // Devanagari Unicode range
      /नमस्ते|हैलो|क्या|कहाँ|कब|कैसे|कौन|क्यों|कौन सा/i,
      /स्थान|समय|शुल्क|संकाय|कर्मचारी|कमरा|कक्षा|परीक्षा|समय सारिणी/i,
    ],
    code: 'hi',
    name: 'Hindi',
  },
  tamil: {
    patterns: [
      /[\u0B80-\u0BFF]/, // Tamil Unicode range
      /வணக்கம்|ஹலோ|என்ன|எங்கே|எப்போது|எப்படி|யார்|ஏன்|எந்த/i,
      /இடம்|நேரம்|கட்டணம்|ஆசிரியர்|ஊழியர்|அறை|வகுப்பு|தேர்வு|நேர அட்டவணை/i,
    ],
    code: 'ta',
    name: 'Tamil',
  },
};

/**
 * Detect language from text with improved multilingual support
 * Uses simple heuristics to detect common language patterns
 * This is called first for better detection
 * Internal helper function - not exported
 */
function detectLanguageImproved(text: string): string {
  if (!text || typeof text !== 'string' || text.trim().length === 0) {
    return 'en';
  }

  const trimmedText = text.trim();
  
  // Check Unicode ranges for major language families
  // Malayalam
  if (/[\u0D00-\u0D7F]/.test(trimmedText)) {
    return 'ml';
  }
  
  // Hindi/Devanagari
  if (/[\u0900-\u097F]/.test(trimmedText)) {
    return 'hi';
  }
  
  // Tamil
  if (/[\u0B80-\u0BFF]/.test(trimmedText)) {
    return 'ta';
  }
  
  // Telugu
  if (/[\u0C00-\u0C7F]/.test(trimmedText)) {
    return 'te';
  }
  
  // Kannada
  if (/[\u0C80-\u0CFF]/.test(trimmedText)) {
    return 'kn';
  }
  
  // Bengali
  if (/[\u0980-\u09FF]/.test(trimmedText)) {
    return 'bn';
  }
  
  // Arabic
  if (/[\u0600-\u06FF]/.test(trimmedText)) {
    return 'ar';
  }
  
  // Chinese (Simplified)
  if (/[\u4E00-\u9FFF]/.test(trimmedText)) {
    return 'zh';
  }
  
  // Japanese
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(trimmedText)) {
    return 'ja';
  }
  
  // Korean
  if (/[\uAC00-\uD7AF]/.test(trimmedText)) {
    return 'ko';
  }
  
  // Spanish patterns (common words)
  if (/hola|buenos días|buenas tardes|gracias|por favor|cómo|qué|dónde|cuándo|por qué/i.test(trimmedText)) {
    return 'es';
  }
  
  // French patterns
  if (/bonjour|bonsoir|merci|s'il vous plaît|comment|quoi|où|quand|pourquoi/i.test(trimmedText)) {
    return 'fr';
  }
  
  // German patterns
  if (/hallo|guten tag|danke|bitte|wie|was|wo|wann|warum/i.test(trimmedText)) {
    return 'de';
  }
  
  // Portuguese patterns
  if (/olá|bom dia|obrigado|por favor|como|o que|onde|quando|por que/i.test(trimmedText)) {
    return 'pt';
  }
  
  // Russian patterns (Cyrillic)
  if (/[\u0400-\u04FF]/.test(trimmedText)) {
    return 'ru';
  }

  // Default to English if no specific pattern matches
  return 'en';
}

/**
 * Detect the language of the input text
 * Returns language code (en, ml, hi, ta, etc.)
 */
export function detectLanguage(text: string): string {
  // Try improved detection first for better multilingual support
  const improvedResult = detectLanguageImproved(text);
  // If improved detection found a non-English language, use it
  if (improvedResult !== 'en' || text.match(/[\u0080-\uFFFF]/)) {
    return improvedResult;
  }
  
  // Fall back to pattern-based detection for English and patterns
  if (!text || typeof text !== 'string' || text.trim().length === 0) {
    return 'en'; // Default to English
  }

  const trimmedText = text.trim();
  
  // Check for Unicode ranges first (most reliable)
  for (const [lang, config] of Object.entries(LANGUAGE_PATTERNS)) {
    for (const pattern of config.patterns) {
      if (pattern.test(trimmedText)) {
        // If it matches a Unicode range, it's definitely that language
        if (pattern.source.includes('\\u')) {
          return config.code;
        }
      }
    }
  }

  // Count matches for each language
  const scores: { [key: string]: number } = {};
  
  for (const [lang, config] of Object.entries(LANGUAGE_PATTERNS)) {
    let score = 0;
    for (const pattern of config.patterns) {
      const matches = trimmedText.match(pattern);
      if (matches) {
        score += matches.length;
      }
    }
    scores[lang] = score;
  }

  // Find language with highest score
  let maxScore = 0;
  let detectedLang = 'en'; // Default to English

  for (const [lang, score] of Object.entries(scores)) {
    if (score > maxScore) {
      maxScore = score;
      detectedLang = LANGUAGE_PATTERNS[lang].code;
    }
  }

  // If no strong match, check if text contains only English characters
  if (maxScore === 0) {
    const onlyEnglish = /^[a-zA-Z0-9\s.,!?'"()-]+$/.test(trimmedText);
    return onlyEnglish ? 'en' : 'en'; // Default to English if uncertain
  }

  return detectedLang;
}

/**
 * Get browser-supported language code for TTS
 * Maps our language codes to browser-compatible codes
 */
export function getTTSLanguageCode(languageCode: string): string {
  const ttsLanguageMap: { [key: string]: string } = {
    'en': 'en-IN', // English - Indian variant
    'ml': 'ml-IN', // Malayalam - Indian variant  
    'hi': 'hi-IN', // Hindi - Indian variant
    'ta': 'ta-IN', // Tamil - Indian variant
  };
  
  return ttsLanguageMap[languageCode] || languageCode + '-IN' || 'en-IN';
}

/**
 * Get language name from code
 */
export function getLanguageName(code: string): string {
  for (const config of Object.values(LANGUAGE_PATTERNS)) {
    if (config.code === code) {
      return config.name;
    }
  }
  return 'English';
}

/**
 * Get language instruction for LLM based on detected language
 * Now supports any language - if detected language is not in the list,
 * instructs LLM to respond in the same language as the user
 */
export function getLanguageInstruction(languageCode: string): string {
  const instructions: { [key: string]: string } = {
    ml: 'IMPORTANT: The user is communicating in Malayalam. You MUST respond entirely in Malayalam. Use proper Malayalam script and grammar. Do not mix English words unless they are technical terms that are commonly used in Malayalam (like "computer", "email", etc.).',
    hi: 'IMPORTANT: The user is communicating in Hindi. You MUST respond entirely in Hindi. Use proper Devanagari script and grammar.',
    ta: 'IMPORTANT: The user is communicating in Tamil. You MUST respond entirely in Tamil. Use proper Tamil script and grammar.',
    en: 'Respond in English.',
  };

  // If we have a specific instruction, use it
  if (instructions[languageCode]) {
    return instructions[languageCode];
  }

  // For any other language, instruct LLM to respond in the same language
  // The LLM (especially Groq models) can handle many languages
  return `IMPORTANT: The user is communicating in a language with code "${languageCode}". You MUST respond entirely in the same language as the user's message. Match their language, script, and writing style. If you cannot determine the exact language from the code, infer it from the user's message and respond accordingly.`;
}

