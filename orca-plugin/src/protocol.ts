// The panel <-> worker contract for the manual Dubias panel.
// The panel only collects saved model replies; every check and the scoring itself
// happen in the worker, against the reference bank and detector in ../../data.

export interface DubiasReply {
  /** The saved reply, exactly as pasted by the person. */
  text: string
  /** How many integers this reply's challenge asked for. */
  expectedCount: number
}

export interface DubiasAnalyzeInput {
  /** One to three saved replies, each with its own requested count. */
  replies: DubiasReply[]
}

export interface DubiasDiagnostic {
  index: number
  parsedNumbers: number
  minimumNumbers: number
  accepted: boolean
  outOfRangeCount: number
}

export interface DubiasCandidate {
  model: string
  displayName: string
  familyName: string
  score: number
  probability: number | null
}

export interface DubiasResult {
  /** scored | partial | unscorable | not_model */
  decision: string
  prediction: string
  predictionName: string
  familyPredictionName: string
  probability: number | null
  probabilityStatus: string
  usedOutputs: number
  /** Best candidates first, capped by the worker. */
  results: DubiasCandidate[]
  totalCandidates: number
}

export interface DubiasAnalyzeOutput {
  /** `built_at` of the reference bank the scoring ran against. */
  builtAt: string
  diagnostics: DubiasDiagnostic[]
  result: DubiasResult
}

declare module 'orca' {
  interface PluginRequests {
    'dubias.analyze': { input: DubiasAnalyzeInput; output: DubiasAnalyzeOutput }
  }
}
