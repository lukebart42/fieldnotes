"use client";

type ChatMessage = { role: "system" | "user"; content: string };
type GeneratedTurn = string | Array<{ role?: string; content?: string }>;
type TextGenerator = (messages: ChatMessage[], options: { max_new_tokens: number; do_sample: boolean; temperature?: number }) => Promise<Array<{ generated_text: GeneratedTurn }>>;
type ProgressCallback = (message: string) => void;

const MODEL_ID = "onnx-community/SmolLM2-135M-Instruct-ONNX";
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
  draft: "Organize the student's own ideas into a clear paper that follows the assignment. Use only their statements and provided course materials. Preserve their meaning and natural voice. Never invent quotes, citations, page numbers, experiences, or opinions. Mark missing information as [NEEDS DETAIL: ...]. Return the paper with a title and appropriate section headings.",
};

export async function generateLocal(action: string, context: string, answers: string[], latestAnswer: string, onProgress: ProgressCallback) {
  const generator = await getGenerator(onProgress);
  onProgress("Thinking through your assignment on this device…");
  const input = [
    `ASSIGNMENT AND COURSE MATERIALS\n${context.slice(0, 6_000)}`,
    answers.length ? `STUDENT'S INTERVIEW ANSWERS\n${answers.slice(-6).join("\n\n").slice(-3_500)}` : "",
    latestAnswer ? `LATEST STUDENT ANSWER\n${latestAnswer.slice(0, 1_200)}` : "",
  ].filter(Boolean).join("\n\n---\n\n");
  const result = await generator([
    { role: "system", content: prompts[action] || prompts.question },
    { role: "user", content: input },
  ], { max_new_tokens: action === "draft" ? 700 : action === "summary" ? 240 : 120, do_sample: false, temperature: 0.3 });
  const generated = result[0]?.generated_text;
  const text = typeof generated === "string" ? generated : generated?.at(-1)?.content || "";
  return text.trim();
}

export function clearLocalModel() {
  generatorPromise = null;
}
