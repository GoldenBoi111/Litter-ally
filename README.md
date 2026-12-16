# Litter-ally

Litter-ally turns your own learning material into a lesson with an AI tutor on a shared whiteboard. It can explain in text or voice, draw as it teaches, and keep the lesson and board ready for the next visit.

![Litter-ally landing page with a source and a learner question on the canvas](docs/images/landing.jpg)

The idea came from **The Organic Chemistry Tutor on YouTube**. We liked how a worked explanation unfolds on the board while the teacher talks through each step. We wanted to bring that feeling to the things we study, with our own documents and questions in the lesson.

## The learner flow

![Flow diagram from project creation through source import, board connections, three lesson paths, teaching, review, and resume](docs/images/full-flow.svg)

### 1. Start a project

A project gives one subject or question a home. The Projects page shows your boards and how many sources each contains. Add a name and a learning goal, then open its board.

![Projects page showing a project card and a board preview](docs/images/projects.jpg)

### 2. Add sources

Add material to the project or bring in something already in your library. Litter-ally accepts PDFs, Word documents, PowerPoint slides, spreadsheets, text, Markdown, CSV, code, images, audio, video, public web pages, and arXiv links. You can also start from a topic.

The importer extracts text and keeps locations that the tutor can refer back to. Examples include PDF pages, slide numbers, spreadsheet ranges, code lines, image regions, and audio or video timestamps. Images are read with OCR. Audio and video are transcribed, and video can include sampled frames.

A source can be marked as **Content** or **Process guide**. Content is something to learn. Process guides, such as a rubric, syllabus, or study plan, shape how the tutor teaches content in the same project.

### 3. Explore the project board

Sources appear as cards on a shared tldraw board. The project analyzes their summaries and key ideas, then draws links where the sources support, contradict, or extend one another. You can hide a link, restore it later, or open a comparison lesson from it. Double-click a content card to learn from that source.

![Project board with source cards, process guides, and connections](docs/images/project-board.jpg)

### 4. Choose a lesson path

There are three ways to start teaching from a project:

- **Source lesson:** learn one content source in depth.
- **Comparison:** open a connection between two sources and study how their ideas relate.
- **Project deep dive:** work through the project's content sources as a planned course.

A topic can also start a lesson without a document. Any source or topic opens directly into reading and Q&A mode so you can ask questions right away, or click **Build reading outline** to generate structured checkpoints around the material and background references (comparison and project deep-dive paths build a guided outline automatically).

### 5. Learn on the canvas

The tutor teaches on a persistent whiteboard. It writes explanations, draws diagrams and arrows, annotates existing material, and can open a relevant page, slide, image, or video moment. When an outside visual would help, it can search Wikimedia Commons through Exa and include the image's credit and license. Outside images are background, not evidence from your source.

You can speak with hold-to-talk, type a question, or interrupt the tutor. The lesson controls include captions, a text conversation, a map of checkpoints, pause, resume, and stop. The tutor can use an interactive widget when one makes the idea easier to test.

![Lesson canvas with tutor controls, hold-to-talk, and a developing explanation](docs/images/lesson-canvas.jpg)

### 6. Questions, progress, and resume

In reading mode, every explanation ends once it answers your question so you keep control of the pace ([reading mode notes](docs/reading-mode.md)). When you choose to build a guided outline, you can step through checkpoints, trigger adaptive revisions when a topic needs more depth, and update project progress. Lesson plans, canvas state, conversation context, learner evidence, and the cross-source knowledge map are saved with the account so the session can continue later.

The knowledge map tracks source-grounded concepts and their relationships. Learner evidence is stored separately, so an idea appearing in a source does not automatically count as something the learner has mastered.

*The screenshots above come from the November 15, 2026 demo capture. They show that build; some labels and controls may have changed since then.*

## How the app is built

- **Interface:** React, TypeScript, and Vite. tldraw provides the canvas; custom shapes and paper-inspired components give projects and lessons their visual style.
- **Server:** Node.js and Express handle accounts, imports, lesson requests, project analysis, and per-user storage.
- **Teaching:** OpenAI Responses API calls support diagnostics, lesson planning, tutor replies, review, and adaptive revisions. Exa (when `EXA_API_KEY` is configured) and open-reference fallback (Wikipedia and arXiv) support background research when the supplied sources need more context.
- **Source reading:** PDF.js handles PDFs, Tesseract.js handles image OCR, and the import service extracts office files, web pages, text, and code. Local speech services transcribe audio and video.
- **Visuals:** the tutor can draw directly on the tldraw canvas, use source images, create supported lesson widgets, and request credited Wikimedia Commons images through Exa.
- **Saved work:** each account has its own source records and files, project data, lesson canvases, learner evidence, and knowledge map. The app uses revision checks to protect updates made from multiple tabs.

## Current boundary

Imports are bounded to keep extraction manageable. Files are limited to 25 MB, extracted text to 1.5 million characters, and PDFs to 300 pages or sections. Audio and video are limited to 10 minutes. OCR and speech recognition can make mistakes, so check the extracted text when accuracy matters.

The tutor's outside research is kept separate from material supplied by the learner. Lesson planning and tutor requests send the selected source text and relevant context to OpenAI. Exa receives search terms for background research or image search. Audio is processed by the configured speech service; transcript text is used by the tutor. Text conversation remains available when voice is unavailable.

Litter-ally is still being built. The [product specification](docs/product-specification.md) describes the full product direction, and the [product requirements](docs/product-requirements.md) track the intended behavior and acceptance criteria.
