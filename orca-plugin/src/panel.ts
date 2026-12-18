// The Dubias panel: paste one to three saved replies, send them to the worker,
// and show the per-reply checks plus the ranking the detector returns.
// The page is a static shell (panel.html); this file only wires the form and
// renders answers, so typing never fights a re-render.
import type { OrcaFrameApi } from 'orca/frame'
import type { DubiasAnalyzeOutput } from './protocol'

declare const orca: OrcaFrameApi

const replyInputs = [0, 1, 2].map(
  (index) => document.getElementById(`dub-reply-${index}`) as HTMLTextAreaElement | null
)
const expectedInputs = [0, 1, 2].map(
  (index) => document.getElementById(`dub-expected-${index}`) as HTMLInputElement | null
)
const runButton = document.getElementById('dub-run') as HTMLButtonElement | null
const errorBox = document.getElementById('dub-error') as HTMLParagraphElement | null
const resultBox = document.getElementById('dub-result') as HTMLDivElement | null

let running = false

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatScore(value: number): string {
  if (!Number.isFinite(value)) {
    return '—'
  }
  const text = value.toFixed(3)
  return text === '-0.000' ? '0.000' : text
}

function formatProbability(value: number | null): string {
  return value === null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(1)}%`
}

function verdictText(answer: DubiasAnalyzeOutput): string {
  const { result } = answer
  if (result.decision === 'scored' || result.decision === 'partial') {
    const family = result.familyPredictionName ? `, семейство ${result.familyPredictionName}` : ''
    return `Ближе всего: ${result.predictionName || result.prediction}${family}`
  }
  if (result.decision === 'not_model') {
    return 'Похоже не на ответ языковой модели'
  }
  if (result.decision === 'unscorable') {
    return 'Расчёт невозможен: нет валидных ответов'
  }
  return 'Результат расчёта'
}

function verdictNote(answer: DubiasAnalyzeOutput): string {
  const { result } = answer
  if (result.decision === 'partial') {
    return `Частичный расчёт: задействовано ответов ${esc(result.usedOutputs)} из отправленных. Вероятность первого места считается только по трём валидным ответам.`
  }
  if (result.decision === 'not_model') {
    return 'Изменения чисел между соседями не похожи на ответы моделей из библиотеки: так выглядят программно сгенерированные, отсортированные или перемешанные числа. Ранжирование не построено.'
  }
  if (result.decision === 'unscorable') {
    return 'Ни один ответ не прошёл проверку валидности ниже. Добавьте ответы с нужным числом чисел в диапазоне 1–355.'
  }
  if (result.probability !== null && result.probabilityStatus === 'reference_calibrated') {
    return `Вероятность первого места — ${formatProbability(result.probability)}: это закрытая оценка только внутри эталонной библиотеки, моделей вне её она не учитывает.`
  }
  if (result.decision === 'scored') {
    return 'Вероятность первого места недоступна: калибровка детектора не совпала с эталонной библиотекой.'
  }
  return ''
}

function render(answer: DubiasAnalyzeOutput): void {
  if (resultBox === null) {
    return
  }
  const diagnostics = answer.diagnostics
    .map((item, position) => {
      const state = item.accepted ? 'зачтён' : 'не зачтён'
      const range =
        item.outOfRangeCount > 0 ? `, вне диапазона 1–355: ${esc(item.outOfRangeCount)}` : ''
      return `<li>Ответ ${esc(position + 1)}: найдено чисел ${esc(item.parsedNumbers)} из минимума ${esc(item.minimumNumbers)} — ${state}${range}.</li>`
    })
    .join('')

  const rows = answer.result.results
    .map((candidate, position) => {
      const top = position === 0 ? ' class="dub-top"' : ''
      return (
        `<tr${top}>` +
        `<td class="dub-num">${esc(position + 1)}</td>` +
        `<td><span class="dub-model">${esc(candidate.displayName || candidate.model)}</span><br />` +
        `<span class="dub-family">${esc(candidate.familyName)}</span></td>` +
        `<td class="dub-num">${formatScore(candidate.score)}</td>` +
        `<td class="dub-num">${formatProbability(candidate.probability)}</td>` +
        `</tr>`
      )
    })
    .join('')

  const table =
    answer.result.results.length > 0
      ? `<table class="dub-table"><thead><tr><th>#</th><th>Модель</th><th>Оценка</th><th>Вероятность</th></tr></thead><tbody>${rows}</tbody></table>` +
        (answer.result.totalCandidates > answer.result.results.length
          ? `<p class="dub-meta">Показаны первые ${esc(answer.result.results.length)} из ${esc(answer.result.totalCandidates)} кандидатов библиотеки.</p>`
          : '')
      : ''

  const builtDate = Number.isNaN(Date.parse(answer.builtAt))
    ? answer.builtAt
    : new Date(answer.builtAt).toLocaleDateString('ru-RU')
  const note = verdictNote(answer)

  resultBox.innerHTML =
    `<p class="dub-verdict">${esc(verdictText(answer))}</p>` +
    (note ? `<p class="dub-meta">${note}</p>` : '') +
    `<h2 class="dub-section-title">Проверка ответов</h2><ul class="dub-diagnostics">${diagnostics}</ul>` +
    table +
    `<p class="dub-meta">Эталонная библиотека собрана ${esc(builtDate)}.</p>`
  resultBox.classList.add('dub-visible')
}

function showError(message: string): void {
  if (errorBox === null) {
    return
  }
  errorBox.textContent = message
  errorBox.hidden = false
}

function hideError(): void {
  if (errorBox === null) {
    return
  }
  errorBox.hidden = true
  errorBox.textContent = ''
}

async function run(): Promise<void> {
  if (running || runButton === null) {
    return
  }
  const replies: { text: string; expectedCount: number }[] = []
  for (let index = 0; index < replyInputs.length; index++) {
    const text = replyInputs[index]?.value.trim() ?? ''
    if (text === '') {
      continue
    }
    const expectedCount = Number(expectedInputs[index]?.value)
    if (!Number.isSafeInteger(expectedCount) || expectedCount < 1) {
      showError(`Укажите положительное целое число ожидаемых чисел у ответа ${index + 1}.`)
      return
    }
    replies.push({ text, expectedCount })
  }
  if (replies.length === 0) {
    showError('Вставьте хотя бы один ответ модели.')
    return
  }

  hideError()
  running = true
  runButton.disabled = true
  runButton.textContent = 'Считаю…'
  try {
    const answer = await orca.plugin.request('dubias.analyze', { replies })
    render(answer)
  } catch (error) {
    showError(
      error instanceof Error && error.message
        ? error.message
        : 'Не удалось выполнить расчёт. Попробуйте ещё раз.'
    )
  } finally {
    running = false
    runButton.disabled = false
    runButton.textContent = 'Рассчитать'
  }
}

runButton?.addEventListener('click', () => {
  void run()
})
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    void run()
  }
})
