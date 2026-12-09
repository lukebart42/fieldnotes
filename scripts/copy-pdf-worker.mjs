import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const project = process.cwd();
const publicDirectory = resolve(project, "public");
await mkdir(publicDirectory, { recursive: true });
await copyFile(
  resolve(project, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs"),
  resolve(publicDirectory, "pdf.worker.min.mjs"),
);
