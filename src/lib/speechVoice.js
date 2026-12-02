/**
/**
 * ZYVRA Speech Audio Voice Engine
 * 
 * Refined, expressive text-to-speech with natural cadence,
 * emoji/symbol scrubbing, mathematical transliteration,
 * and smart OS voice selection (Google Hindi, Microsoft Hemant, etc.)
 */

/**
 * Clean and prepare text for natural, melodious speech
 * - Strips emojis and pictographs so screen readers don't read them aloud
 * - Replaces LaTeX math symbols with natural spoken words (उदा. बटा, अंडर रूट, प्रतिशत)
 * - Removes markdown asterisks, hashes, brackets, and code delimiters
 */
export function prepareSpeechText(rawText) {
  if (!rawText) return '';

  let s = String(rawText);

  // 1. Remove markdown links [title](url) -> title
  s = s.replace(/\[([^[\]\n]+)\]\([^()\n]+\)/g, '$1');

  // 2. Math transliterations to natural Hindi / English spoken terms
  s = s.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1 बटा $2');
  s = s.replace(/\\sqrt\{([^}]+)\}/g, 'अंडर रूट $1');
  s = s.replace(/\\times|\\cdot/g, ' गुणा ');
  s = s.replace(/\\approx/g, ' लगभग ');
  s = s.replace(/\\le|\\leq/g, ' से कम या बराबर ');
  s = s.replace(/\\ge|\\geq/g, ' से अधिक या बराबर ');
  s = s.replace(/\\neq/g, ' बराबर नहीं ');
  s = s.replace(/\\pm/g, ' प्लस माइनस ');
  s = s.replace(/\\degree|°/g, ' डिग्री ');
  s = s.replace(/\\pi/g, ' पाई ');
  s = s.replace(/\\theta/g, ' थीटा ');
  s = s.replace(/\\Delta/g, ' डेल्टा ');
  s = s.replace(/km\/h/g, ' किलोमीटर प्रति घंटा ');
  s = s.replace(/m\/s/g, ' मीटर प्रति सेकंड ');
  s = s.replace(/cm|सेमी/g, ' सेंटीमीटर ');
  s = s.replace(/%/g, ' प्रतिशत ');
  s = s.replace(/=/g, ' बराबर ');
  s = s.replace(/\+/g, ' प्लस ');
  s = s.replace(/\^2/g, ' स्क्वायर ');
  s = s.replace(/\^3/g, ' क्यूब ');

  // 3. Remove all Unicode emojis and pictographs
  try {
    s = s.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}]/gu, '');
  } catch {
    // Fallback regex if unicode property escapes are restricted
    s = s.replace(/(?:[\uD83C-\uDBFF][\uDC00-\uDFFF])+/g, '');
  }
  s = s.replaceAll('\u200d', '').replaceAll('\ufe0f', '');

  // 4. Remove special decorative symbols, bullets, hashes, asterisks
  s = s.replace(/[✦★•–—_`~|]/g, ' ');
  s = s.replace(/^#+\s+/gm, '');
  s = s.replace(/\*+/g, '');
  s = s.replace(/\$+/g, '');
  s = s.replace(/[{}[\]\\]/g, ' ');

  // 5. Clean up redundant spaces and empty lines
  s = s.replace(/\s+/g, ' ').trim();

  return s;
}

/**
 * Split text into natural conversational sentence chunks
 * for expressive pauses and avoiding browser synthesis timeouts
 */
export function splitIntoSentences(text) {
  if (!text) return [];
  // Split on Hindi Purna Viram (।), full stop, question mark, exclamation, or newline
  const matches = text.match(/[^।?!.\n]+[।?!.\n]?/g);
  if (!matches) return [text];
  return matches.map((m) => m.trim()).filter(Boolean);
}

/**
 * Choose the most expressive, natural-sounding voice from the browser's voice list
 */
export function pickBestVoice(voices, lang = 'hi-IN') {
  if (!voices || voices.length === 0) return null;

  const isHindi = lang.toLowerCase().startsWith('hi');

  if (isHindi) {
    // 1. Premium natural Hindi voices (Google Hindi, Microsoft Hemant/Kalpana, Swara)
    const naturalHindi = voices.find((v) => {
      const vLang = (v.lang || '').toLowerCase();
      const vName = (v.name || '').toLowerCase();
      const isHi = vLang.includes('hi') || vLang.includes('hindi');
      return isHi && (vName.includes('google') || vName.includes('natural') || vName.includes('hemant') || vName.includes('kalpana') || vName.includes('lekha') || vName.includes('swara') || vName.includes('online'));
    });
    if (naturalHindi) return naturalHindi;

    // 2. Any Hindi voice
    const anyHindi = voices.find((v) => {
      const vLang = (v.lang || '').toLowerCase();
      return vLang.includes('hi') || vLang.includes('hindi');
    });
    if (anyHindi) return anyHindi;

    // 3. Indian English voice (sounds natural for Hinglish)
    const indianEn = voices.find((v) => {
      const vLang = (v.lang || '').toLowerCase();
      const vName = (v.name || '').toLowerCase();
      return vLang.includes('en-in') || vLang.includes('en_in') || vName.includes('india') || vName.includes('ravi') || vName.includes('heera');
    });
    if (indianEn) return indianEn;
  } else {
    // English requested: prefer Indian English for familiar accent
    const indianEn = voices.find((v) => {
      const vLang = (v.lang || '').toLowerCase();
      return vLang.includes('en-in') || vLang.includes('en_in') || (v.name || '').toLowerCase().includes('india');
    });
    if (indianEn) return indianEn;

    const naturalEn = voices.find((v) => {
      const vName = (v.name || '').toLowerCase();
      return vName.includes('google') || vName.includes('natural');
    });
    if (naturalEn) return naturalEn;
  }

  // Fallback to default system voice
  return voices.find((v) => v.default) || voices[0];
}

/**
 * Wrap raw 16-bit signed little-endian PCM bytes in a standard 44-byte RIFF/WAVE header.
 * If the input already starts with "RIFF", returns it unchanged.
 */
export function pcm16ToWav(pcmBytes, sampleRate = 24000, channels = 1) {
  const bytes = pcmBytes instanceof Uint8Array ? pcmBytes : new Uint8Array(pcmBytes);
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
  ) {
    return bytes;
  }

  const bitsPerSample = 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const dataSize = bytes.length;
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      wav[offset + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  wav.set(bytes, 44);

  return wav;
}
