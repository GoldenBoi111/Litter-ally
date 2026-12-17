# Litter-ally

### Bring your material. Ask a question. Learn it on the page or the board.

Litter-ally is a learning workspace with an AI tutor. Read your sources, ask grounded questions, and move into a persistent teaching canvas when a worked explanation or voice conversation would help.

<p align="center">
  <img src="public/images/reading-desk-hero.png" alt="A quiet reading desk prepared for a study session" width="900" />
</p>

<p align="center"><strong>Read closely. Ask freely. Keep your learning in one place.</strong></p>

## See the workspace

| Your sources | Read and ask | Build on the board |
| --- | --- | --- |
| ![Source library with imported study materials](public/assets/screens/library.png) | ![Reader with source material](public/assets/screens/reader.png) | ![Teaching board](public/assets/screens/board.png) |

## What you can do

- **Bring your own material:** import PDFs, office documents, spreadsheets, text, code, images, audio, video, web pages, and arXiv links. Start with a topic when you do not have a source.
- **Read with a tutor beside you:** ask about a passage, try a one-tap prompt, or open a prerequisite detour. Answers keep page references where available.
- **Teach on a shared canvas:** turn a passage into a whiteboard explanation, ask follow-up questions by text or voice, and return to the same lesson later.
- **Study across a project:** group sources, compare related ideas, or build a guided course from a project's material.
- **Keep evidence and progress distinct:** source claims stay tied to their material; learner evidence records what you have demonstrated in a lesson.

```mermaid
flowchart LR
  A[Add a source or topic] --> B[Read and ask]
  B --> C{Choose your next step}
  C --> D[Keep reading]
  C --> E[Explain on the board]
  C --> F[Build a guided outline]
  E --> G[Ask, listen, draw, resume]
  F --> G
```

## Run locally

You need **Node.js 24 or newer** and npm. The regular development app runs on Windows, macOS, or Linux.

```bash
npm ci
```

Create a local environment file and add an OpenAI API key for tutor responses:

```bash
cp .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead. Put your key in `.env` as `OPENAI_API_KEY=...`, then start the app:

```bash
npm run dev
```

Open **http://127.0.0.1:5185**. Vite serves the interface and the Node API listens on port 5186. Press **Ctrl+C** in the terminal to stop both. Without an API key, the interface can open, but AI tutoring requests cannot complete.

Optional background research uses Exa when `EXA_API_KEY` is configured. Text chat and reading mode work without local speech services. For the full local voice stack, follow [Hybrid voice setup](docs/hybrid-voice.md); it downloads speech models and has additional hardware and disk requirements.

## How it works

- **App:** React, TypeScript, Vite, and tldraw, with an Express API.
- **Tutor:** OpenAI Responses API handles reading answers, lesson planning, teaching, and review. Exa can provide background research when configured.
- **Reading:** PDF.js renders PDFs; importers extract text and source locations from supported documents and media. OCR and transcription support image, audio, and video sources.
- **Voice:** optional local speech services provide transcription and speech synthesis; text remains available when voice is not set up.
- **Storage:** account-scoped records hold source material, projects, lesson canvases, and learning context.

## Guides

- [Reading and questions](docs/reading-mode.md)
- [Bookcase, reader, and whiteboard handoff](docs/bookcase-reader.md)
- [Hybrid voice setup and operations](docs/hybrid-voice.md)
- [PenGPT handwriting runtime](docs/pengpt.md)
- [Product specification](docs/product-specification.md)
- [Product requirements](docs/product-requirements.md)

## Limits and data

Imports are bounded: 25 MB per file, 1.5 million extracted characters, up to 300 PDF pages or sections, and up to 10 minutes of audio or video. OCR and speech recognition can make mistakes; review extracted text when precision matters. Selected source text and relevant lesson context are sent to OpenAI for tutoring. Exa receives search terms for configured research. See [hybrid voice setup](docs/hybrid-voice.md) before exposing a voice-enabled app beyond your own machine.

Litter-ally is actively evolving. The specification describes the product direction; the requirements describe intended outcomes and do not imply every capability is complete.
