import { dictionary, lookupWord, englishDictionary, fuzzyLookup } from "./dictionary.js";

const _dictionary = dictionary;
const _lookupWord = lookupWord;
const _fuzzyLookup = fuzzyLookup;

import { REGEX } from "./lexical/patterns.js";
import { CONTRACTIONS } from "./lexical/contractions.js";

async function analizarLexico(texto) {
  const tokens = [];
  const errors = [];

  if (!texto || texto.trim() === "") {
    errors.push({
      tipo: "Léxico",
      descripcion: "El texto de entrada está vacío.",
      posicion: 0,
      palabra: ""
    });
    return { tokens, errors };
  }

  if (REGEX.INVALID_CHAR.test(texto)) {
    const match = texto.match(REGEX.INVALID_CHAR);
    errors.push({
      tipo: "Léxico",
      descripcion: `Carácter inválido encontrado: '${match[0]}'`,
      posicion: texto.indexOf(match[0]) + 1,
      palabra: match[0]
    });
  }

  const rawTokens = texto.match(/[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ']+|\d+(\.\d+)?|[.,?!;:¿¡"]/g) || [];
  let posicion = 1;

  for (let i = 0; i < rawTokens.length; i++) {
    const raw = rawTokens[i];
    const rawLower = raw.toLowerCase();

    if (REGEX.PUNCTUATION.test(raw)) {
      const entry = _lookupWord(raw);
      tokens.push({
        posicion: posicion,
        palabra: raw,
        token: entry ? entry.token : "PUNCT",
        categoria: entry ? entry.category : "Signo de puntuación",
        traduccion: entry ? entry.translation : raw
      });
      posicion++;
      continue;
    }

    if (REGEX.NUMBER.test(raw)) {
      tokens.push({
        posicion: posicion,
        palabra: raw,
        token: "NUM_LITERAL",
        categoria: "Numeral literal",
        traduccion: raw
      });
      posicion++;
      continue;
    }

    if (CONTRACTIONS[rawLower]) {
      const contraction = CONTRACTIONS[rawLower];
      tokens.push({
        posicion: posicion,
        palabra: raw,
        token: "CONTRACTION",
        categoria: "Contracción",
        traduccion: contraction.translation,
        expanded: contraction.expanded
      });
      posicion++;
      continue;
    }

    if (REGEX.WORD.test(raw)) {
      const entry = _lookupWord(rawLower);
      if (entry) {
        tokens.push({
          posicion: posicion,
          palabra: raw,
          token: entry.token,
          categoria: entry.category,
          traduccion: entry.translation
        });
      } else {
        // Busqueda aproximada en diccionario local antes de llamar APIs externas
        const fuzzy = _fuzzyLookup(rawLower);
        if (fuzzy) {
          tokens.push({
            posicion: posicion,
            palabra: raw,
            token: fuzzy.entry.token,
            categoria: fuzzy.entry.category + " (Corregido: " + fuzzy.matched + ")",
            traduccion: fuzzy.entry.translation
          });
        } else {
        let translation = rawLower;
        let guessedToken = "NOUN";
        let guessedCategory = "Sustantivo";
        let apiSuccess = false;

        // Intentar consultar MyMemory Translation API (con timeout de 3 segundos)
        try {
          const response = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(rawLower)}&langpair=es|en`, {
            signal: AbortSignal.timeout(3000)
          });
          if (response.ok) {
            const data = await response.json();
            const translatedText = data.responseData?.translatedText?.trim();
            if (translatedText && !translatedText.toLowerCase().includes("mymemory")) {
              translation = translatedText.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g,"").trim();
              
              // Limpiar traducciones bilingües donde el API devuelve original + traducción (ej: león -> león lion)
              const rawLowerClean = rawLower.replace(/[áéíóúüñ]/g, (m) => {
                const map = {"á":"a","é":"e","í":"i","ó":"o","ú":"u","ü":"u","ñ":"n"};
                return map[m] || m;
              });
              
              const words = translation.split(/\s+/);
              if (words.length > 1) {
                const filteredWords = words.filter(w => {
                  const wLower = w.toLowerCase();
                  const wLowerClean = wLower.replace(/[áéíóúüñ]/g, (m) => {
                    const map = {"á":"a","é":"e","í":"i","ó":"o","ú":"u","ü":"u","ñ":"n"};
                    return map[m] || m;
                  });
                  return wLower !== rawLower && wLowerClean !== rawLowerClean;
                });
                if (filteredWords.length > 0) {
                  translation = filteredWords.join(" ");
                }
              }
              // Validar: si la entrada es 1 palabra y el API devuelve varias, rechazar (ej: "gord" → "George Gordon")
              const palabraUnica = rawLower.trim().split(/\s+/).length === 1;
              const respuestaMultiple = translation.trim().split(/\s+/).length > 1;
              if (palabraUnica && respuestaMultiple) {
                apiSuccess = false;
              } else {
                apiSuccess = true;
              }
            }
          }
        } catch (err) {
          // Fallback silencioso por error de red
        }

        if (apiSuccess) {
          const cleanTranslationLower = translation.toLowerCase();
          // Buscar si esta palabra traducida en inglés existe en nuestro diccionario local inglés
          const localEntry = englishDictionary[cleanTranslationLower];
          if (localEntry) {
            guessedToken = localEntry.token;
            guessedCategory = localEntry.category;
          } else {
            // Consultar Free Dictionary API
            try {
              const dictRes = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanTranslationLower)}`, {
                signal: AbortSignal.timeout(2000)
              });
              if (dictRes.ok) {
                const dictData = await dictRes.json();
                const pos = dictData[0]?.meanings[0]?.partOfSpeech;
                if (pos) {
                  if (pos === "noun") { guessedToken = "NOUN"; guessedCategory = "Sustantivo"; }
                  else if (pos === "verb") { guessedToken = "VERB"; guessedCategory = "Verbo"; }
                  else if (pos === "adjective") { guessedToken = "ADJ"; guessedCategory = "Adjetivo"; }
                  else if (pos === "adverb") { guessedToken = "ADV_MODE"; guessedCategory = "Adverbio"; }
                  else if (pos === "pronoun") { guessedToken = "PRON_PERS"; guessedCategory = "Pronombre"; }
                  else if (pos === "preposition") { guessedToken = "PREP"; guessedCategory = "Preposición"; }
                }
              }
            } catch (err) {
              const guessed = guessPOS(rawTokens, i);
              guessedToken = guessed.token;
              guessedCategory = guessed.category;
            }
          }
          
          tokens.push({
            posicion: posicion,
            palabra: raw,
            token: guessedToken,
            categoria: `${guessedCategory} (Dinámico)`,
            traduccion: translation
          });
        } else {
          // Fallback local/offline
          const guessed = guessPOS(rawTokens, i);
          tokens.push({
            posicion: posicion,
            palabra: raw,
            token: guessed.token,
            categoria: `${guessed.category} (Sugerido)`,
            traduccion: guessed.translation
          });
        }
        }
      }
      posicion++;
      continue;
    }

    errors.push({
      tipo: "Léxico",
      descripcion: `Elemento no reconocido: '${raw}'`,
      posicion: posicion,
      palabra: raw
    });
    posicion++;
  }

  return { tokens, errors };
}

// Función auxiliar para deducir la categoría gramatical de una palabra desconocida
function guessPOS(rawTokens, index) {
  const raw = rawTokens[index];
  const rawLower = raw.toLowerCase();

  // Heurística 1: Adverbio de modo si termina en "mente"
  if (rawLower.endsWith("mente") && rawLower.length > 5) {
    return {
      token: "ADV_MODE",
      category: "Adverbio",
      translation: rawLower
    };
  }

  // Heurística 2: Verbo infinitivo (ar, er, ir), gerundio (ndo), participio (ado, ido), etc.
  if (
    ((rawLower.endsWith("ar") || rawLower.endsWith("er") || rawLower.endsWith("ir")) && rawLower.length > 2) ||
    (rawLower.endsWith("ndo") && rawLower.length > 3) ||
    ((rawLower.endsWith("ado") || rawLower.endsWith("ido")) && rawLower.length > 3) ||
    (rawLower.endsWith("ste") && rawLower.length > 3) ||
    (rawLower.endsWith("mos") && rawLower.length > 3)
  ) {
    return {
      token: "VERB",
      category: "Verbo",
      translation: rawLower
    };
  }

  // Heurística 3: Sustantivo por terminaciones comunes en español
  if (
    rawLower.endsWith("cion") || rawLower.endsWith("ción") ||
    rawLower.endsWith("sion") || rawLower.endsWith("sión") ||
    rawLower.endsWith("dad") || rawLower.endsWith("tad") ||
    rawLower.endsWith("ez")
  ) {
    return {
      token: "NOUN",
      category: "Sustantivo",
      translation: rawLower
    };
  }

  const prev = index > 0 ? rawTokens[index - 1].toLowerCase() : null;
  const next = index < rawTokens.length - 1 ? rawTokens[index + 1].toLowerCase() : null;

  const prevEntry = prev ? _lookupWord(prev) : null;
  const nextEntry = next ? _lookupWord(next) : null;

  // Precedido por un pronombre personal en español
  if (prevEntry && prevEntry.token === "PRON_PERS") {
    return {
      token: "VERB",
      category: "Verbo",
      translation: rawLower
    };
  }

  // Precedido por la negación "no"
  if (prev && prev === "no") {
    return {
      token: "VERB",
      category: "Verbo",
      translation: rawLower
    };
  }

  // Precedido por un determinante en español
  const DETERMINANTES_ESP = ["el", "la", "los", "las", "un", "una", "unos", "unas", "mi", "mis", "tu", "tus", "su", "sus", "este", "esta", "estos", "estas", "ese", "esa", "esos", "esas", "aquel", "aquella"];
  if (prev && (DETERMINANTES_ESP.includes(prev) || (prevEntry && ["ART_DEF", "ART_INDEF", "POS", "PRON_DEM", "DET_INDEF"].includes(prevEntry.token)))) {
    if (nextEntry && nextEntry.token === "NOUN") {
      return {
        token: "ADJ",
        category: "Adjetivo",
        translation: rawLower
      };
    }
    return {
      token: "NOUN",
      category: "Sustantivo",
      translation: rawLower
    };
  }

  // Seguido por un sustantivo (en español, usualmente precedido, pero puede ser adjetivo antepuesto o sustantivo compuesto)
  if (nextEntry && nextEntry.token === "NOUN") {
    return {
      token: "ADJ",
      category: "Adjetivo",
      translation: rawLower
    };
  }

  // Seguido por un verbo y al inicio de la frase
  if (nextEntry && nextEntry.token === "VERB") {
    return {
      token: "NOUN",
      category: "Sustantivo",
      translation: rawLower
    };
  }

  // Precedido por un verbo
  if (prevEntry && prevEntry.token === "VERB") {
    return {
      token: "NOUN",
      category: "Sustantivo",
      translation: rawLower
    };
  }

  // Fallback por defecto: sustantivo
  return {
    token: "NOUN",
    category: "Sustantivo",
    translation: rawLower
  };
}

function generarTablaSimbolos(tokens) {
  return tokens.map((t, index) => ({
    numero: index + 1,
    posicion: t.posicion,
    palabra: t.palabra,
    token: t.token,
    categoria: t.categoria,
    traduccion: t.traduccion
  }));
}

function generarTablaErrores(errors) {
  return errors.map((e, index) => ({
    numero: index + 1,
    tipo: e.tipo,
    palabra: e.palabra,
    posicion: e.posicion,
    descripcion: e.descripcion
  }));
}

function hayErroresLexicos(errors) {
  return errors.some(e => e.tipo === "Léxico");
}

export {
    analizarLexico,
    generarTablaSimbolos,
    generarTablaErrores,
    hayErroresLexicos,
    REGEX,
    CONTRACTIONS
  };

