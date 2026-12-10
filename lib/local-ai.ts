"use client";

type ChatMessage = { role: "system" | "user"; content: string };
type GeneratedTurn = string | Array<{ role?: string; content?: string }>;
type TextGenerator = (messages: ChatMessage[] | string, options: { max_new_tokens: number; do_sample: boolean; temperature?: number; top_p?: number; repetition_penalty?: number; no_repeat_ngram_size?: number; return_full_text?: boolean }) => Promise<Array<{ generated_text: GeneratedTurn }>>;
type ProgressCallback = (message: string) => void;

const MODEL_ID = "onnx-community/Qwen2.5-0.5B-Instruct-ONNX";
let generatorPromise: Promise<TextGenerator> | null = null;

async function getGenerator(onProgress: ProgressCallback): Promise<TextGenerator> {
  if (!generatorPromise) {
    generatorPromise = (async () => {
      const { pipeline } = await import("@huggingface/transformers");
      const progress_callback = (event: { status?: string; file?: string; progress?: number }) => {
        if (event.status === "progress") onProgress(`Downloading the writing model · ${Math.round(event.progress || 0)}%`);
        else if (event.status === "initiate") onProgress("Downloading the writing model… (first time only)");
        else if (event.status === "ready") onProgress("Getting the local writing model ready…");
      };
      const supportsWebGPU = typeof navigator !== "undefined" && Boolean((navigator as Navigator & { gpu?: unknown }).gpu);
      if (supportsWebGPU) {
        try {
          return await pipeline("text-generation", MODEL_ID, { device: "webgpu", dtype: "q4f16", progress_callback }) as unknown as TextGenerator;
        } catch {
          onProgress("Switching to the browser’s slower compatibility mode…");
        }
      }
      return await pipeline("text-generation", MODEL_ID, { device: "wasm", dtype: "q4", progress_callback }) as unknown as TextGenerator;
    })().catch((error) => { generatorPromise = null; throw error; });
  }
  return generatorPromise;
}

const prompts: Record<string, string> = {
  analyze: "You are Fieldnotes, a thoughtful college writing coach. Read the assignment and provided course materials. Summarize the assignment, list its key requirements, suggest 3 questions for the student to explore, identify relevant provided sources, and note ambiguities. Do not write the paper.",
  question: "You are a curious podcast-style college writing host. Ask exactly one natural, specific follow-up question that helps the student clarify or develop their own thinking. Use their answer and the assignment. Avoid repeating questions. Never write their paper.",
  summary: "Summarize only the student's own stated ideas, examples, opinions, and questions. Preserve uncertainty and natural voice. Do not invent details. End with a short list of unanswered questions.",
  draft: "Write a complete first draft for the assignment using the student's approved summary and recorded thoughts. Begin with a clear title. Follow the assignment requirements and organize the student's own points into connected paragraphs. Use only facts and source details provided by the student. Do not invent quotations, citations, page numbers, experiences, or opinions. Where information is missing, write [NEEDS DETAIL: what is needed]. Return the draft itself, not advice about writing it.",
};

function readGeneratedText(value: GeneratedTurn | undefined): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  const assistantMessage = [...value].reverse().find((message) => message.role === "assistant" && typeof message.content === "string");
  const lastContent = [...value].reverse().find((message) => typeof message.content === "string");
  return assistantMessage?.content || lastContent?.content || "";
}

function cleanGeneratedText(value: GeneratedTurn | undefined): string {
  return readGeneratedText(value)
    .replace(/<\|(?:im_start|im_end|endoftext)\|>/g, "")
    .replace(/<empty_output>/g, "")
    .trim();
}

function isReadableResult(text: string, action: string): boolean {
  if (!text) return false;
  if (action !== "summary" && action !== "draft") return true;
  const words = text.match(/[\\p{L}]{2,}(?:['’\\-][\\p{L}]+)*/gu) || [];
  const letters = (text.match(/[\\p{L}]/gu) || []).length;
  const normalizedWords = words.map((word) => word.toLocaleLowerCase());
  const uniqueRatio = new Set(normalizedWords).size / Math.max(normalizedWords.length, 1);
  let repeatedWordRun = 1;
  let longestWordRun = 1;
  for (let i = 1; i < normalizedWords.length; i += 1) {
    repeatedWordRun = normalizedWords[i] === normalizedWords[i - 1] ? repeatedWordRun + 1 : 1;
    longestWordRun = Math.max(longestWordRun, repeatedWordRun);
  }
  const minimumWords = action === "draft" ? 24 : 8;
  return words.length >= minimumWords && letters / text.length > 0.5 && uniqueRatio > 0.35 && longestWordRun < 5;
}

export async function generateLocal(action: string, context: string, answers: string[], latestAnswer: string, onProgress: ProgressCallback) {
  const generator = await getGenerator(onProgress);
  onProgress("Thinking through your assignment on this device…");
  const input = [
    `ASSIGNMENT AND COURSE MATERIALS\n${context.slice(0, 6_000)}`,
    answers.length ? `STUDENT'S INTERVIEW ANSWERS\n${answers.slice(-6).join("\n\n").slice(-3_500)}` : "",
    latestAnswer ? `LATEST STUDENT ANSWER\n${latestAnswer.slice(0, 1_200)}` : "",
  ].filter(Boolean).join("\n\n---\n\n");
  const messages: ChatMessage[] = [
    { role: "system", content: prompts[action] || prompts.question },
    { role: "user", content: input },
  ];
  const isDraft = action === "draft";
  const result = await generator(messages, {
    max_new_tokens: isDraft ? 500 : action === "summary" ? 240 : 120,
    do_sample: isDraft,
    temperature: isDraft ? 0.7 : undefined,
    top_p: isDraft ? 0.9 : undefined,
    repetition_penalty: isDraft ? 1.15 : undefined,
    no_repeat_ngram_size: isDraft ? 3 : undefined,
    return_full_text: false,
  });
  let text = cleanGeneratedText(result[0]?.generated_text);

  if (!isReadableResult(text, action) && (isDraft || action === "summary")) {
    onProgress(`The first ${action} was unclear. Trying again…`);
    const retryInstruction = isDraft
      ? "Write at least three connected paragraphs now. Start with a title and use the student's ideas."
      : "Write a readable summary in 2 to 4 complete sentences using only the student's ideas. Do not output symbols or random characters.";
    const retryPrompt = `<|im_start|>system\n${prompts[action]}<|im_end|>\n<|im_start|>user\n${input}\n${retryInstruction}<|im_end|>\n<|im_start|>assistant\n`;
    const retry = await generator(retryPrompt, {
      max_new_tokens: isDraft ? 500 : 240,
      do_sample: false,
      repetition_penalty: 1.2,
      no_repeat_ngram_size: 3,
      return_full_text: false,
    });
    text = cleanGeneratedText(retry[0]?.generated_text);
  }

  if (!isReadableResult(text, action)) throw new Error(isDraft
    ? "The writing model couldn’t make a readable draft. Your notes are still saved. Please try again."
    : action === "summary"
      ? "The writing model couldn’t make a readable summary. Your recorded thoughts are still saved. Please try again."
      : "The writing model returned an empty reply. Please try again.");
  return text;
}

export function clearLocalModel() {
  generatorPromise = null;
}
