export function readPaperPage(text: string, pageNumber: number, pageCount: number, focusQuery?: string): string
export function questionPages(text: string, question: string, pageCount: number, preferredPages?: number[]): number[]
export function readPaperEvidence(text: string, pageNumbers: number[], pageCount: number, focusQuery?: string): Array<{ pageNumber: number; text: string }>
