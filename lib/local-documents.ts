"use client";

export type ExtractedFile = { name: string; size: number; text: string };
const MAX_BYTES = 4 * 1024 * 1024;

export async function extractFiles(files: FileList | File[]): Promise<ExtractedFile[]> {
  const selected = Array.from(files);
  if (!selected.length) return [];
  if (selected.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) throw new Error("Choose up to 4 MB of files at a time.");
  const output: ExtractedFile[] = [];
  for (const file of selected) {
    const ext = file.name.toLowerCase().split(".").pop();
    let text = "";
    if (ext === "txt" || ext === "md") text = await file.text();
    else if (ext === "docx") {
      const mammoth = await import("mammoth/mammoth.browser");
      text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
    } else if (ext === "pdf") {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = `${process.env.NEXT_PUBLIC_BASE_PATH || ""}/pdf.worker.min.mjs`;
      const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const pages: string[] = [];
      for (let pageNo = 1; pageNo <= document.numPages; pageNo += 1) {
        const page = await document.getPage(pageNo);
        const content = await page.getTextContent();
        pages.push(content.items.map((item) => "str" in item ? item.str : "").join(" "));
      }
      text = pages.join("\n");
    } else throw new Error(`${file.name}: use a PDF, DOCX, TXT, or Markdown file.`);
    text = text.replace(/\u0000/g, "").trim().slice(0, 45_000);
    if (!text) throw new Error(`We couldn’t find readable text in ${file.name}. Try another copy or paste its text into the assignment field.`);
    output.push({ name: file.name, size: file.size, text });
  }
  return output;
}
