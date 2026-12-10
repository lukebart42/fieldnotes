# Fieldnotes

Fieldnotes is a browser-only writing studio for college assignments. Assignment materials, interviews, summaries, and drafts stay in browser storage. Text generation runs on the visitor’s own device, so there is no OpenAI API key, server, or per-request AI bill.

## What it does

- Extracts text from PDF, DOCX, TXT, and Markdown files in the browser.
- Uses an on-device language model for interview questions, then assembles a reusable prompt from assignment requirements, sources, and student thoughts.
- Offers browser speech recognition and speech synthesis, plus a text-only option.
- Lets students review their thoughts and copy a reusable prompt into the AI tool they choose.
- Saves assignments in that browser’s local storage and exports DOCX or print-to-PDF.

## Cost and tradeoffs

- GitHub Pages can host a static website at no charge from a public repository on GitHub Free.
- The language model is downloaded from Hugging Face the first time an AI reply is requested (about 483 MB), then cached by the browser. The app opens the interview without waiting for the model, so students can read the assignment and begin right away.
- The small local model is less capable than a hosted large model, and quality/speed depend on the visitor’s device.
- Browser speech recognition support varies. The browser may use its own speech service; Fieldnotes does not send voice recordings to an app backend.
- Data stays in that browser. It is not synced between devices and can be lost if browser storage is cleared.

GitHub says Pages is not intended for hosting a public software-as-a-service product. Treat this deployment as a personal/demo static site. For a public student service, choose a host and architecture that comply with GitHub’s terms and include appropriate privacy, access, and cost controls.

## Run locally

1. Install Node.js 20.9 or newer.
2. Open PowerShell in this folder.
3. Run:

   ```powershell
   npm install
   npm run dev
   ```

4. Open http://localhost:3000.

No API key or `.env.local` file is needed.

## Publish with GitHub Pages

1. Create a GitHub repository and push this folder to its `main` branch.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **GitHub Actions**.
4. The included `.github/workflows/pages.yml` builds the static export and publishes it after each push to `main`.

GitHub Pages serves project sites under `https://USERNAME.github.io/REPOSITORY/`. The workflow sets Next.js’s base path automatically.

## Privacy

Document extraction and local-model inference happen in the browser. The model files are fetched from the Hugging Face Hub and cached by the browser; assignment text is not sent to Hugging Face by the app. Browser-provided speech recognition can have separate browser-vendor processing and privacy behavior. Read your browser’s speech-recognition privacy information before using voice input with sensitive material.

## Project details

- Next.js static export, TypeScript, and CSS.
- `@huggingface/transformers` with `onnx-community/Qwen2.5-0.5B-Instruct-ONNX` for on-device text generation.
- `pdfjs-dist` and Mammoth for in-browser document extraction.
- No backend routes, API keys, database, or paid inference service.
