import {
  failures,
  measure,
  queryDeep,
  themes,
  viewportHeight,
  widths,
} from './review-metrics.mjs'
import {
  inventory,
  omittedVolumeEntries,
  volumeSampleSize,
} from './review-inventory.mjs'
import { monitor } from './review-diagnostics.mjs'

const columns = [
  ['visible', 'Visible'],
  ['header', 'Header'],
  ['toolbar', 'Toolbar'],
  ['wrapped', 'Wrapped'],
  ['pageOverflow', 'Page overflow'],
  ['regionScroll', 'Table scroll'],
  ['emptyBesideTiles', 'Empty beside tiles'],
]
const table = document.querySelector('#measurements')
const views = document.querySelector('#views')
const status = document.querySelector('#status')
const running = document.querySelector('#running')
const measurementFrames = document.querySelector('#measurement-frames')

function add(parent, tag, text = '') {
  const element = document.createElement(tag)
  element.textContent = text
  parent.append(element)
  return element
}

function createFrame(reviewCase, width, theme, report) {
  const frame = document.createElement('iframe')
  frame.title = `${reviewCase.name}, ${width} pixels, ${theme}`
  frame.width = width
  frame.height = viewportHeight
  frame.referrerPolicy = 'same-origin'
  frame.addEventListener('review-message', ({ detail }) =>
    report(reviewCase.name, detail, { width, theme }),
  )
  frame.src = reviewCase.path
  return frame
}

export async function withMeasurementFrame(parent, frame, work) {
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('Frame did not load')),
        30_000,
      )
      frame.addEventListener(
        'load',
        () => {
          clearTimeout(timeout)
          resolve()
        },
        { once: true },
      )
      parent.append(frame)
    })
    return await work(frame)
  } finally {
    frame.remove()
  }
}

const settleRounds = 30

/**
 * Measure until two measurements two animation frames apart agree. Tables adapt their column widths
 * in an animation frame after a resize, so a fixed wait measures whatever state the frame is in.
 */
export async function settledMeasurement(
  measureOnce,
  twoFrames,
  rounds = settleRounds,
) {
  let previous = measureOnce()
  for (let round = 0; round < rounds; round += 1) {
    await twoFrames()
    const current = measureOnce()
    if (JSON.stringify(current) === JSON.stringify(previous)) {
      return current
    }
    previous = current
  }
  throw new Error(`Layout did not settle within ${rounds} measurements`)
}

const frameTimeout = 5000

/**
 * Resolve in a task after the second animation frame, when the callbacks and resize observers that
 * ran in that frame are done: a table adapts its columns in a later callback of the same frame.
 * A frame that renders nothing, as in a backgrounded tab, fails instead of stalling the queue.
 */
function twoAnimationFrames(view) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Frame rendered no animation frame')),
      frameTimeout,
    )
    view.requestAnimationFrame(() =>
      view.requestAnimationFrame(() => {
        clearTimeout(timeout)
        setTimeout(resolve)
      }),
    )
  })
}

/** Settle with the work, or fail with the message once the deadline passes while it is pending. */
export function beforeDeadline(work, deadline, message) {
  let timer
  const expired = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(message)),
      Math.max(0, deadline - performance.now()),
    )
  })
  return Promise.race([work, expired]).finally(() => clearTimeout(timer))
}

/**
 * Measure the entries once every read of the view has finished and rendered; null while the view
 * still reads or shows no entry. A read that starts while the layout settles discards the numbers.
 */
async function loadedMeasurement(frame, reviewCase, deadline) {
  const document = frame.contentDocument
  const reads = frame.contentWindow.reviewReads
  const [root] = queryDeep(document, reviewCase.root)
  const entries = () => queryDeep(root, reviewCase.selector)
  if (reads.pending > 0 || !root || entries().length === 0) {
    return null
  }
  const { started } = reads
  await beforeDeadline(document.fonts.ready, deadline, 'Fonts did not load')
  const metrics = await settledMeasurement(
    () => measure(document, entries(), root),
    () => twoAnimationFrames(frame.contentWindow),
  )
  return reads.pending === 0 && reads.started === started
    ? { metrics, entries: entries() }
    : null
}

export async function measureFrame(frame, reviewCase, theme, sample) {
  const document = frame.contentDocument
  if (!document || document.URL === 'about:blank') {
    throw new Error('Frame unavailable')
  }
  const reads = frame.contentWindow.reviewReads
  if (!reads) {
    throw new Error(`Reads of ${reviewCase.name} are not tracked`)
  }
  document.documentElement.dataset.theme = theme

  // The shell loads before some views finish their fixture requests and render their rows.
  const deadline = performance.now() + (reviewCase.heavy ? 90_000 : 15_000)
  while (performance.now() < deadline) {
    const loaded = await loadedMeasurement(frame, reviewCase, deadline)
    if (loaded) {
      const { metrics, entries } = loaded
      if (!sample) {
        return { metrics }
      }
      // Allow size-dependent tooltips to render before probing.
      await new Promise((resolve) => setTimeout(resolve, 50))
      const omitted = reviewCase.heavy
        ? omittedVolumeEntries(entries)
        : undefined
      const report = await beforeDeadline(
        inventory(document, omitted),
        deadline,
        'Inventory did not finish',
      )
      return { metrics, report }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(
    reads.pending > 0
      ? `Reads of ${reviewCase.name} did not finish`
      : `Fixture entries of ${reviewCase.name} did not render`,
  )
}

function addCase(reviewCase, index, measured, sheet) {
  const { inventories, reportMessage, openPreview } = sheet
  const { name, path, entries, heavy } = reviewCase
  const id = `view-${index + 1}`
  const section = add(views, 'section')
  const heading = add(section, 'h2', name)
  heading.id = id
  const description = add(section, 'p', `${entries}. `)
  add(description, 'a', 'Open preview').href = path
  const frames = add(section, 'div')
  frames.className = 'frames'

  const body = add(table, 'tbody')
  return widths.flatMap((width, rowIndex) => {
    const row = body.insertRow()
    if (rowIndex === 0) {
      const label = add(row, 'th')
      label.scope = 'rowgroup'
      label.rowSpan = widths.length
      add(label, 'a', name).href = `#${id}`
    }
    add(row, 'th', width).scope = 'row'
    return themes.flatMap((theme) => {
      const selected =
        measured.widths.includes(width) && measured.themes.includes(theme)
      const cells = columns.map(() => add(row, 'td', selected ? '…' : '–'))
      if (!selected) {
        return []
      }
      const title = `${name}, ${width} pixels, ${theme}`
      const button = add(frames, 'button', `${width} px · ${theme}`)
      button.type = 'button'
      button.setAttribute('aria-label', `Preview ${title}`)
      button.setAttribute('aria-pressed', 'false')
      button.addEventListener('click', () =>
        openPreview(button, section, reviewCase, width, theme),
      )
      const run = async () => {
        try {
          const frame = createFrame(reviewCase, width, theme, reportMessage)
          frame.tabIndex = -1
          const sample = heavy
            ? width === widths.at(-1) && theme === themes[0]
            : width === widths[0] || width === widths.at(-1)
          const { metrics, report } = await withMeasurementFrame(
            measurementFrames,
            frame,
            () => measureFrame(frame, reviewCase, theme, sample),
          )
          columns.forEach(([key], columnIndex) => {
            cells[columnIndex].textContent = metrics[key]
          })
          if (report) {
            inventories.push({ id, name, width, theme, ...report })
          }
          return { metrics }
        } catch (error) {
          cells[0].colSpan = columns.length
          cells[0].textContent = error.message
          for (const cell of cells.slice(1)) {
            cell.remove()
          }
          return { error: error.message }
        }
      }
      const job = { title, heavy, result: undefined }
      const view = { view: name, width, theme }
      job.run = async () => {
        const succeeded = await run()
        job.result = succeeded.metrics
          ? { ...view, ...succeeded.metrics }
          : { ...view, error: succeeded.error }
        return Boolean(succeeded.metrics)
      }
      return job
    })
  })
}

function showInventory(reports) {
  const target = document.querySelector('#inventory')
  const groups = new Map()
  const ordered = reports.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      b.width - a.width ||
      a.theme.localeCompare(b.theme),
  )
  for (const { id, name, width, theme, groups: findings } of ordered) {
    for (const { category, name: form, example, count } of findings) {
      const entries = groups.get(category) ?? new Map()
      const key = JSON.stringify(
        category === 'Repeated popups' ? [form, example] : [form],
      )
      const item = entries.get(key) ?? { form, example, views: new Map() }
      const view = item.views.get(id) ?? { name, frames: [] }
      view.frames.push(`${width} ${theme} × ${count}`)
      item.views.set(id, view)
      entries.set(key, item)
      groups.set(category, entries)
    }
  }
  const count = ordered.reduce((total, report) => total + report.probed, 0)
  add(
    target,
    'p',
    `${ordered.length} frames inventoried, ${count} interactive elements probed.`,
  ).id = 'inventory-summary'
  for (const category of [
    'Outcomes',
    'Classifications',
    'Object references',
    'Time formats',
    'Version formats',
    'Repeated popups',
  ]) {
    const items = [...(groups.get(category)?.values() ?? [])]
    const section = add(target, 'details')
    add(section, 'summary', `${category} (${items.length})`)
    const list = add(section, 'ul')
    for (const { form: formName, example, views: occurrences } of items.sort(
      (a, b) =>
        a.form.localeCompare(b.form) || a.example.localeCompare(b.example),
    )) {
      const item = add(list, 'li')
      add(item, 'strong', formName)
      item.append(` · ${example}`)
      const occurrenceList = add(item, 'ul')
      for (const [id, { name, frames }] of occurrences) {
        const row = add(occurrenceList, 'li')
        add(row, 'a', name).href = `#${id}`
        row.append(` (${frames.join(', ')})`)
      }
    }
  }
}

async function runBatch(batch, progress, update) {
  const active = new Set(batch)
  const started = performance.now()
  const publish = () =>
    update(
      progress.complete,
      progress.total,
      [...active].map((job) => job.title),
      Math.floor((performance.now() - started) / 1000),
    )
  publish()
  const timer = setInterval(publish, 1000)
  try {
    await Promise.all(
      batch.map(async (job) => {
        if (!(await job.run())) {
          progress.failed += 1
        }
        progress.complete += 1
        active.delete(job)
        publish()
      }),
    )
  } finally {
    clearInterval(timer)
  }
}

export async function runMeasurements(jobs, update) {
  const progress = { complete: 0, failed: 0, total: jobs.length }
  const light = jobs.filter((job) => !job.heavy)
  const batches = [
    ...Array.from({ length: Math.ceil(light.length / 8) }, (_, index) =>
      light.slice(index * 8, index * 8 + 8),
    ),
    ...jobs.filter((job) => job.heavy).map((job) => [job]),
  ]
  for (const batch of batches) {
    await runBatch(batch, progress, update)
  }
  return progress.failed
}

export function showConsole(summary, messages) {
  const groups = new Map()
  let expectedCount = 0
  let unexpectedCount = 0
  const unexpectedMessages = []
  const report = (frame, { message, expected }, where = {}) => {
    if (expected) {
      expectedCount += 1
    } else {
      unexpectedCount += 1
      unexpectedMessages.push({
        view: frame,
        ...where,
        reason: `unexpected console message: ${message}`,
      })
    }
    summary.textContent = `Unexpected console messages (${unexpectedCount}) · Expected fixture errors (${expectedCount})`
    const key = JSON.stringify([frame, expected, message])
    const item = groups.get(key) ?? { row: add(messages, 'li'), count: 0 }
    item.count += 1
    item.row.textContent = `${expected ? `Expected fixture error (${expected})` : 'Unexpected'} — ${message} · ${item.count} · ${frame}`
    groups.set(key, item)
  }
  return Object.assign(report, {
    counts: () => ({ unexpected: unexpectedCount, expected: expectedCount }),
    unexpectedMessages: () => unexpectedMessages,
  })
}

/** Publish every measured number as JSON and flip the ready marker, so one wait is enough. */
export function publishMeasurements(
  document,
  jobs,
  failed,
  consoleCounts,
  unexpectedMessages = [],
) {
  const script = document.createElement('script')
  script.type = 'application/json'
  script.id = 'measurements-json'
  script.textContent = JSON.stringify({
    total: jobs.length,
    failed,
    console: consoleCounts,
    failures: failures(
      jobs.map((job) => job.result),
      unexpectedMessages,
    ),
    measurements: jobs.map((job) => job.result),
  })
  document.body.append(script)
  document.documentElement.dataset.reviewReady = 'true'
}

const fixtureSuffix = / \(.*\)$/u

/**
 * A view name selects the case of that name and every fixture case of the view of that name; a case
 * name selects exactly that case. Without names every case is selected.
 */
export function selectCases(cases, names, exact = []) {
  if (names.length === 0 && exact.length === 0) {
    return { selected: cases, unknown: [] }
  }
  const same = (a, b) => a.toLowerCase() === b.toLowerCase()
  const inView = (reviewCase, name) =>
    same(reviewCase.name, name) ||
    same(reviewCase.name.replace(fixtureSuffix, ''), name)
  const isCase = (reviewCase, name) => same(reviewCase.name, name)
  return {
    selected: cases.filter(
      (reviewCase) =>
        names.some((name) => inView(reviewCase, name)) ||
        exact.some((name) => isCase(reviewCase, name)),
    ),
    unknown: [
      ...names.filter(
        (name) => !cases.some((reviewCase) => inView(reviewCase, name)),
      ),
      ...exact.filter(
        (name) => !cases.some((reviewCase) => isCase(reviewCase, name)),
      ),
    ],
  }
}

/** The widths and themes to measure: all of them, or the ones the parameters name. */
export function selectFrames(parameters) {
  const pick = (name, valid) => {
    const chosen = parameters.getAll(name)
    const unknown = chosen.filter(
      (value) => !valid.some((candidate) => String(candidate) === value),
    )
    if (unknown.length > 0) {
      throw new Error(
        `Unknown ${name}: ${unknown.join(', ')}. Valid: ${valid.join(', ')}`,
      )
    }
    return chosen.length > 0
      ? valid.filter((candidate) => chosen.includes(String(candidate)))
      : valid
  }
  return { widths: pick('width', widths), themes: pick('theme', themes) }
}

/**
 * The cases and frames the address selects. An unknown name stops the sheet with the valid names,
 * unless the address asks to skip it: a base revision does not have the cases added after it.
 */
export function selection(cases, parameters) {
  const { selected, unknown } = selectCases(
    cases,
    parameters.getAll('view'),
    parameters.getAll('case'),
  )
  if (unknown.length > 0 && parameters.get('unknown') !== 'skip') {
    throw new Error(
      `Unknown view or case: ${unknown.join(', ')}. Valid: ${cases.map(({ name }) => name).join(', ')}`,
    )
  }
  return { cases: selected, ...selectFrames(parameters) }
}

async function showReview() {
  const reportMessage = showConsole(
    document.querySelector('#console-summary'),
    document.querySelector('#console-messages'),
  )
  monitor(window, (message, expected) =>
    reportMessage('Review sheet', { message, expected }),
  )
  document.querySelector('#volume-sample').textContent = volumeSampleSize
  const response = await fetch('/preview/review-cases.json')
  if (!response.ok) {
    throw new Error('Preview cases unavailable')
  }
  const { cases, ...frames } = selection(
    await response.json(),
    new URLSearchParams(location.search),
  )
  const metrics = document.querySelector('#metrics')
  for (const theme of themes) {
    for (const [, label] of columns) {
      const heading = add(metrics, 'th', label)
      heading.scope = 'col'
      heading.setAttribute('aria-label', `${theme} ${label.toLowerCase()}`)
    }
  }

  let preview
  let previewButton
  function openPreview(button, section, reviewCase, width, theme) {
    const wasOpen = button === previewButton
    preview?.remove()
    previewButton?.setAttribute('aria-pressed', 'false')
    previewButton = undefined
    if (wasOpen) {
      return
    }

    preview = add(section, 'div')
    preview.className = 'scroll'
    const frame = createFrame(reviewCase, width, theme, reportMessage)
    frame.addEventListener(
      'load',
      () => {
        if (frame.contentDocument) {
          frame.contentDocument.documentElement.dataset.theme = theme
        }
      },
      { once: true },
    )
    preview.append(frame)
    button.setAttribute('aria-pressed', 'true')
    previewButton = button
  }

  const inventories = []
  const jobs = cases.flatMap((reviewCase, index) =>
    addCase(reviewCase, index, frames, {
      inventories,
      reportMessage,
      openPreview,
    }),
  )
  const failed = await runMeasurements(
    jobs,
    (complete, total, active, elapsed) => {
      const progress = `Measuring previews (${complete} of ${total} complete)…`
      if (status.textContent !== progress) {
        status.textContent = progress
      }
      running.textContent =
        active.length > 0
          ? `Running for ${elapsed} s · ${active.join(' · ')}`
          : ''
    },
  )
  showInventory(inventories)
  publishMeasurements(
    document,
    jobs,
    failed,
    reportMessage.counts(),
    reportMessage.unexpectedMessages(),
  )
  status.textContent = failed
    ? `Measured ${jobs.length - failed} of ${jobs.length} previews. See the table for failures.`
    : `Measured all ${jobs.length} previews.`
}

if (status) {
  showReview().catch((error) => {
    status.textContent = error.message
    document.documentElement.dataset.reviewError = error.message
  })
}
