// The Dubias manual-mode worker. The panel sends saved model replies; this
// worker checks them and scores them with the detector that already lives in
// this repository: `analyzeSharedOutputs` from shared/ against the reference
// bank and detector artifact in ../../data. Nothing here reimplements the
// scoring, and nothing talks to a model provider: no API keys, no requests.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import { decodeDetector } from '../../shared/detector-codec'
import { parseNumbers } from '../../shared/fingerprint-core.js'
import {
  analyzeSharedOutputs,
  supportsSharedDetector,
  type SharedDetector
} from '../../shared/shared-detector'
import type { Bank } from '../../shared/types'
import type {
  DubiasAnalyzeInput,
  DubiasAnalyzeOutput,
  DubiasDiagnostic,
  DubiasReply
} from './protocol'

const MAX_REPLY_LENGTH = 200_000
const MAX_EXPECTED_COUNT = 10_000
const MAX_CANDIDATES = 15

interface ReferenceData {
  bank: Bank
  detector: SharedDetector
}

let dataPromise: Promise<ReferenceData> | null = null
let logError: ((message: string) => void) | null = null

/** One valid reply needs at least this many parsed integers: max(80, ceil(expected * 0.55)). */
const minimumNumbers = (expectedCount: number) =>
  Math.max(80, Math.ceil(expectedCount * 0.55))

function prepare(input: DubiasAnalyzeInput): DubiasReply[] {
  const replies = input?.replies
  if (
    !Array.isArray(replies) ||
    replies.length < 1 ||
    replies.length > 3 ||
    replies.some(
      (reply) =>
        reply === null ||
        typeof reply !== 'object' ||
        typeof reply.text !== 'string' ||
        reply.text.trim() === '' ||
        reply.text.length > MAX_REPLY_LENGTH ||
        !Number.isSafeInteger(reply.expectedCount) ||
        reply.expectedCount < 1 ||
        reply.expectedCount > MAX_EXPECTED_COUNT
    )
  ) {
    throw new Error('replies must contain one to three texts with positive integer counts.')
  }
  return replies
}

function diagnosticsFor(replies: DubiasReply[]): DubiasDiagnostic[] {
  return replies.map((reply, index) => {
    const parsed = (parseNumbers(reply.text) as number[]).length
    const minimum = minimumNumbers(reply.expectedCount)
    const raw = Array.from(reply.text.matchAll(/-?\d+/g), (match) => Number(match[0]))
    return {
      index,
      parsedNumbers: parsed,
      minimumNumbers: minimum,
      accepted: parsed >= minimum,
      outOfRangeCount: raw.filter((value) => value < 1 || value > 355).length
    }
  })
}

/**
 * Reads `unified_bank.json` and `shared_detector.bin` from the repository's
 * data/ directory, the same local pair the SDK loads from a directory.
 * The pair is loaded once per worker lifetime; a failed load is retried on
 * the next request instead of being cached forever.
 */
async function readReferenceData(): Promise<ReferenceData> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data')
  const read = async (name: string) => {
    try {
      return await readFile(join(dir, name))
    } catch {
      throw new Error(`Cannot read ${name} from ${dir}.`)
    }
  }
  const [bankBytes, detectorBytes] = await Promise.all([
    read('unified_bank.json'),
    read('shared_detector.bin')
  ])
  const bank = JSON.parse(new TextDecoder().decode(bankBytes)) as Bank
  const detector = decodeDetector(new Uint8Array(detectorBytes))
  if (!supportsSharedDetector(bank, detector)) {
    throw new Error('The reference bank does not match its detector.')
  }
  return { bank, detector }
}

function loadReferenceData(): Promise<ReferenceData> {
  if (dataPromise === null) {
    dataPromise = readReferenceData().catch((error) => {
      dataPromise = null
      throw error
    })
  }
  return dataPromise
}

async function analyze(input: DubiasAnalyzeInput): Promise<DubiasAnalyzeOutput> {
  let replies: DubiasReply[]
  try {
    replies = prepare(input)
  } catch {
    throw new Error('Некорректный запрос: нужно от одного до трёх ответов, у каждого — положительное число ожидаемых чисел.')
  }
  try {
    const { bank, detector } = await loadReferenceData()
    const diagnostics = diagnosticsFor(replies)
    const analysis = analyzeSharedOutputs(
      replies.map((reply) => ({ text: reply.text, expected_count: reply.expectedCount })),
      bank,
      detector,
      { allowPartial: true }
    )
    const probabilityStatus =
      (analysis as { probability_status?: string }).probability_status ?? 'unavailable'
    return {
      builtAt: bank.built_at,
      diagnostics,
      result: {
        decision: analysis.decision ?? 'scored',
        prediction: analysis.prediction,
        predictionName: analysis.prediction_name,
        familyPredictionName: analysis.family_prediction_name,
        probability: analysis.probability,
        probabilityStatus,
        usedOutputs: analysis.used_outputs,
        results: analysis.results.slice(0, MAX_CANDIDATES).map((candidate) => ({
          model: candidate.model,
          displayName: candidate.display_name,
          familyName: candidate.family_name,
          score: candidate.score,
          probability: candidate.probability
        })),
        totalCandidates: analysis.results.length
      }
    }
  } catch (error) {
    logError?.(`dubias: analysis failed: ${String(error)}`)
    throw new Error('Не удалось выполнить расчёт. Эталонная библиотека или детектор плагина недоступны либо повреждены.')
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  logError = (message) => {
    try {
      orca.log(message)
    } catch {
      // Already gone with the worker.
    }
  }
  orca.panels.handle('dubias.analyze', (input) => analyze(input))
}

/** Orca awaits this before the worker stops; the worker keeps no timers or handles. */
export function deactivate(): void {
  dataPromise = null
  logError = null
}
