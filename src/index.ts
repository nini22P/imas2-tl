import { GoogleGenAI, Type } from '@google/genai';
import * as fs from 'fs/promises';
import * as path from 'path';
import 'dotenv/config';
import iconv from 'iconv-lite';
import { Dialog, Xmb } from './types';

const MODEL_NAME = 'gemini-3-pro-preview';
const INPUT_DIR = 'input';
const OUTPUT_DIR = 'output';
const PROMPT_FILE = 'prompt.txt';
const BATCH_SIZE = 100;
const CONCURRENT_LIMIT = 5;

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('Error: GEMINI_API_KEY environment variable is not set. Please check your .env file.');
    return;
  }

  const ai = new GoogleGenAI({ apiKey });

  try {
    await fs.mkdir(OUTPUT_DIR, { recursive: true });
  } catch (err) {
    if ((err as any).code !== 'EEXIST') {
      console.error(`Error creating output directory: ${err}`);
      return;
    }
  }

  console.log('Loading prompt template...');
  let promptTemplate = '';
  try {
    promptTemplate = await fs.readFile(PROMPT_FILE, 'utf-8');
  } catch (e) {
    console.error(`Error reading ${PROMPT_FILE}:`, e);
    return;
  }

  // Recursive file discovery
  async function getFiles(dir: string, relativePath = ''): Promise<string[]> {
    const absolutePath = path.join(dir, relativePath);
    const entries = await fs.readdir(absolutePath, { withFileTypes: true });
    const files = await Promise.all(entries.map(async (entry) => {
      const res = path.join(relativePath, entry.name);
      if (entry.isDirectory()) {
        return getFiles(dir, res);
      } else {
        return res.endsWith('.json') ? [res] : [];
      }
    }));
    return files.flat();
  }

  const jsonFiles = await getFiles(INPUT_DIR);

  console.log(`Found ${jsonFiles.length} JSON files to process.`);

  const totalFiles = jsonFiles.length;
  let completedFiles = 0;

  const executing: Promise<void>[] = [];
  for (const file of jsonFiles) {
    if (executing.length >= CONCURRENT_LIMIT) {
      await Promise.race(executing);
    }

    const p = (async () => {
      const currentProgress = ++completedFiles;
      const outputPath = path.join(OUTPUT_DIR, file);

      // Ensure sub-directory exists in output
      const outputParent = path.dirname(outputPath);
      await fs.mkdir(outputParent, { recursive: true });

      try {
        await fs.access(outputPath);
        console.log(`[${currentProgress}/${totalFiles}] Skipping ${file} (already exists).`);
        return;
      } catch (e) {
      }

      await processFile(ai, file, promptTemplate, currentProgress, totalFiles);
    })().then(() => {
      executing.splice(executing.indexOf(p), 1);
    });
    executing.push(p);
  }

  await Promise.all(executing);
  console.log('All files processed.');
}

async function processFile(ai: GoogleGenAI, filename: string, promptTemplate: string, current: number, total: number) {
  console.log(`[${current}/${total}] Processing ${filename}...`);
  const inputPath = path.join(INPUT_DIR, filename);
  const outputPath = path.join(OUTPUT_DIR, filename);

  const buffer = await fs.readFile(inputPath);

  const content = iconv.decode(buffer, 'utf16-le');

  const cleanContent = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content;

  let data: any;
  try {
    data = JSON.parse(cleanContent);
  } catch (e) {
    console.error(`Failed to parse ${filename}:`, e);
    return;
  }

  if (Array.isArray(data)) {
    await processXmb(ai, data as Xmb, outputPath, promptTemplate);
  } else if (data.filename && Array.isArray(data.strings)) {
    await processDialog(ai, data as Dialog, outputPath, promptTemplate);
  } else {
    console.warn(`Unknown format for ${filename}, skipping.`);
  }
}

async function saveJsonUtf16Le(filePath: string, data: any) {
  const jsonString = JSON.stringify(data, null, 2);
  const crlfString = jsonString.replace(/\n/g, '\r\n');
  const buffer = iconv.encode(crlfString, 'utf16-le');
  const bom = Buffer.from([0xFF, 0xFE]);
  const finalBuffer = Buffer.concat([bom, buffer]);

  await fs.writeFile(filePath, finalBuffer);
}

async function processXmb(ai: GoogleGenAI, data: Xmb, outputPath: string, promptTemplate: string) {
  const itemsToTranslate: { index: number; text: string }[] = [];

  data.forEach((item, index) => {
    if (item._text && item._text !== 'nil' && !item.translate) {
      itemsToTranslate.push({ index, text: item._text });
    }
  });

  if (itemsToTranslate.length === 0) {
    console.log('  No untranslated items found.');
    await saveJsonUtf16Le(outputPath, data);
    return;
  }

  console.log(`  Translating ${itemsToTranslate.length} items...`);

  for (let i = 0; i < itemsToTranslate.length; i += BATCH_SIZE) {
    const batch = itemsToTranslate.slice(i, i + BATCH_SIZE);
    const translations = await translateBatch(ai, batch.map(b => b.text), promptTemplate);

    batch.forEach((item, batchIndex) => {
      if (translations[batchIndex]) {
        data[item.index].translate = translations[batchIndex];
      }
    });
  }

  await saveJsonUtf16Le(outputPath, data);
  console.log(`  Saved to ${outputPath}`);
}

async function processDialog(ai: GoogleGenAI, data: Dialog, outputPath: string, promptTemplate: string) {
  if (!data.translate) {
    data.translate = [];
  }

  const itemsToTranslate: { index: number; text: string }[] = [];

  data.strings.forEach((str, index) => {
    if (!data.translate[index]) {
      itemsToTranslate.push({ index, text: str });
    }
  });

  if (itemsToTranslate.length === 0) {
    console.log('  No untranslated items found.');
    await saveJsonUtf16Le(outputPath, data);
    return;
  }

  console.log(`  Translating ${itemsToTranslate.length} items...`);

  for (let i = 0; i < itemsToTranslate.length; i += BATCH_SIZE) {
    const batch = itemsToTranslate.slice(i, i + BATCH_SIZE);
    const translations = await translateBatch(ai, batch.map(b => b.text), promptTemplate);

    batch.forEach((item, batchIndex) => {
      if (translations[batchIndex]) {
        data.translate[item.index] = translations[batchIndex];
      }
    });
  }

  await saveJsonUtf16Le(outputPath, data);
  console.log(`  Saved to ${outputPath}`);
}

async function translateBatch(ai: GoogleGenAI, texts: string[], promptTemplate: string): Promise<string[]> {
  const prompt = promptTemplate.replace('{{TEXTS}}', JSON.stringify(texts));

  try {
    const response: any = await ai.models.generateContent({
      model: MODEL_NAME,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        }
      },
      contents: [{ parts: [{ text: prompt }] }]
    });

    let resultText = '';

    if (response.candidates && response.candidates[0] && response.candidates[0].content && response.candidates[0].content.parts) {
      resultText = response.candidates[0].content.parts.map((p: any) => p.text).join('');
    } else if (response.text) {
      resultText = response.text;
    } else {
      console.warn('  Unexpected response structure');
    }

    if (!resultText) {
      console.error('  Empty result text from AI');
      return texts;
    }

    const translations = JSON.parse(resultText);
    if (Array.isArray(translations) && translations.length === texts.length) {
      return translations;
    } else {
      console.error('  Translation count mismatch or invalid format.');
      return texts;
    }
  } catch (e) {
    console.error('  Translation failed:', e);
    return texts;
  }
}

main();
