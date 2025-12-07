import { GoogleGenAI, Modality, Type } from "@google/genai";
import { BookStructure } from "../types";

const apiKey = process.env.API_KEY || '';
const ai = new GoogleGenAI({ apiKey });

// Helper for waiting
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Generic retry wrapper for 429 errors
async function retryOperation<T>(operation: () => Promise<T>, retries = 3, delay = 2000): Promise<T> {
  try {
    return await operation();
  } catch (error: any) {
    if (retries > 0 && (error?.status === 429 || error?.code === 429 || error?.message?.includes('429'))) {
      console.warn(`Quota exceeded. Retrying in ${delay}ms... (Attempts left: ${retries})`);
      await wait(delay);
      return retryOperation(operation, retries - 1, delay * 2);
    }
    throw error;
  }
}

/**
 * Generates the Table of Contents for the audiobook and Hypnosis sessions.
 */
export const generateBookStructure = async (): Promise<BookStructure> => {
  const prompt = `
    Você é um especialista renomado em saúde mental, neurociência e hipnoterapia.
    Crie a estrutura completa de um programa de áudio "premium" para sair da depressão e reencontrar a felicidade.
    
    A estrutura deve conter DUAS partes:
    1. "chapters": 15 Capítulos profundos, progressivos e transformadores. Começando do acolhimento da dor até a reconstrução total do propósito de vida.
    2. "hypnosisSessions": 7 Sessões de Auto-Hipnose para dormir (uma para cada dia da semana: Segunda a Domingo).
    
    Retorne APENAS um JSON com a seguinte estrutura:
    {
      "title": "Título Criativo e Emocionante do Programa",
      "chapters": [
        { "id": 1, "title": "Nome do Capítulo", "description": "Descrição profunda do tema" },
        ... (total 15)
      ],
      "hypnosisSessions": [
        { "id": 101, "title": "Segunda-feira: [Tema]", "description": "Foco da hipnose desta noite" },
        ... (total 7, ids 101 a 107)
      ]
    }
  `;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          chapters: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.INTEGER },
                title: { type: Type.STRING },
                description: { type: Type.STRING }
              },
              required: ["id", "title", "description"]
            }
          },
          hypnosisSessions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.INTEGER },
                title: { type: Type.STRING },
                description: { type: Type.STRING }
              },
              required: ["id", "title", "description"]
            }
          }
        },
        required: ["title", "chapters", "hypnosisSessions"]
      }
    }
  });

  const text = response.text || "{}";
  return JSON.parse(text) as BookStructure;
};

/**
 * Generates the text content for a specific chapter or hypnosis session.
 */
export const generateChapterContent = async (chapterTitle: string, bookTitle: string, isHypnosis: boolean): Promise<string> => {
  let prompt = "";
  
  if (isHypnosis) {
    prompt = `
      Escreva o roteiro COMPLETO de uma sessão de auto-hipnose guiada para dormir, com o título: "${chapterTitle}".
      Contexto: Parte do programa "${bookTitle}".
      
      Diretrizes de Estilo:
      - Use induções de relaxamento profundo, visualização criativa e sugestões pós-hipnóticas positivas.
      - O ritmo deve ser extremamente lento, calmante e repetitivo.
      - O objetivo é fazer a pessoa adormecer sentindo-se segura, amada e feliz.
      - Texto corrido, pronto para ser lido em voz alta suavemente. Sem formatação complexa.
      - Duração estimada de leitura: 3 a 4 minutos (aprox 400-500 palavras).
    `;
  } else {
    prompt = `
      Escreva o conteúdo profundo e tocante para o capítulo "${chapterTitle}" do livro "${bookTitle}".
      O texto deve ser escrito especificamente para ser LIDO EM VOZ ALTA como um audiolivro profissional.
      
      Diretrizes:
      - Use uma linguagem calorosa, terapêutica e empática.
      - Aprofunde-se na psicologia humana, trazendo insights novos e reconfortantes.
      - Inclua uma pequena prática ou reflexão ao final.
      - Mantenha o texto entre 400 e 500 palavras.
      - Não inclua markdown (negrito, itálico), apenas o texto puro para leitura.
    `;
  }

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
  });

  return response.text || "Não foi possível gerar o conteúdo deste capítulo.";
};

/**
 * Generates an illustrative image for the chapter with retry logic.
 */
export const generateImage = async (title: string, description: string): Promise<string | null> => {
  const performGeneration = async () => {
    const prompt = `
      Create a high-quality, serene, artistic, and abstract digital painting representing the concept of "${title}: ${description}".
      Style: Soft pastel colors, dreamlike, therapeutic, calming, minimalist, nature-inspired (water, sky, light).
      No text in the image. Aspect ratio 1:1.
    `;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
      contents: {
        parts: [{ text: prompt }]
      }
    });

    // Extract image from parts
    if (response.candidates?.[0]?.content?.parts) {
      for (const part of response.candidates[0].content.parts) {
        if (part.inlineData && part.inlineData.data) {
          return part.inlineData.data;
        }
      }
    }
    return null;
  };

  try {
    return await retryOperation(performGeneration);
  } catch (error) {
    console.error("Image Generation Error:", error);
    return null;
  }
};

/**
 * Converts text to speech using Gemini.
 */
export const generateSpeech = async (text: string, voiceName: string = 'Kore'): Promise<string | null> => {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName }
          }
        }
      }
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    return base64Audio || null;
  } catch (error) {
    console.error("TTS Generation Error:", error);
    return null;
  }
};