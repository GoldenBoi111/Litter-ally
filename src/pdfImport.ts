import type { ImportedPaper } from './storage'

export type PdfExtraction = Omit<ImportedPaper, 'id' | 'importedAt'> & { scannedPages?: number[] }

/** PDF text and OCR extraction now run server-side; this validates completion on arrival. */
export async function finishPdfExtraction(result: PdfExtraction, onProgress: (message: string) => void): Promise<Omit<PdfExtraction, 'scannedPages'>> {
  const { scannedPages = [], ...paper } = result
  if (!scannedPages.length) {
    if (paper.ocrUsed) onProgress('Completed server-side PDF OCR.')
    return paper
  }
  throw new Error('Scanned PDF OCR must complete on the server before saving. Re-import the PDF.')
}
