import { children, composedParent } from './review-metrics.mjs'

const controls =
  'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]'
const visitedElements = new Set(['script', 'style', 'svg', 'template'])
const versionNumber = /(?:v)?[0-9]+(?:\.[0-9]+)+(?:[-+][\w.-]+)?$/iu
const attestationPath = /^\/attestations\/[^/]+$/u
const relativeTime = /(?:\bago|^just now$)/u
const duration = /^(?:\d+ (?:days?|hours?|minutes?)|less than a minute)$/u
const isoTimestamp = /^\d{4}-\d{2}-\d{2}T/u
const prefixedVersion = /^v\d/iu
const numericVersion = /^\d/u
const versionLabel = /^Version v?\d/u
const normalize = (text) => text.trim().replace(/\s+/gu, ' ')
const localTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'long',
})

function* rendered(root, omitted) {
  for (const element of children(root)) {
    if (
      element.nodeType !== 1 ||
      visitedElements.has(element.localName) ||
      element.hidden ||
      omitted?.has(element)
    ) {
      continue
    }
    yield element
    yield* rendered(element, omitted)
  }
}

function visible(element, style) {
  return (
    element.getClientRects().length > 0 &&
    style(element).visibility === 'visible' &&
    !element.matches('.assistive, option')
  )
}

function label(element) {
  const selected = element.selectedOptions?.[0]
  if (selected) {
    return normalize(selected.textContent)
  }
  function read(node) {
    if (node.nodeType === 3) {
      return node.data
    }
    if (
      node.nodeType !== 1 ||
      node.hidden ||
      visitedElements.has(node.localName) ||
      node.matches('.assistive')
    ) {
      return ''
    }
    const separator = node.matches('div, p, li, dd, dt') ? ' ' : ''
    return separator + [...children(node)].map(read).join('') + separator
  }
  return normalize(read(element))
}

function objectType(element) {
  const target = element.pathname
  if (target === '/rules/detail') {
    return 'Rule'
  }
  if (target === '/rule-sets/detail') {
    return 'Rule Set'
  }
  if (target === '/repositories/detail' || target === '/releases/repository') {
    return 'Repository'
  }
  if (target === '/releases/detail') {
    return 'Release'
  }
  if (attestationPath.test(target ?? '')) {
    return 'Attestation'
  }
}

function form(element) {
  if (
    element.matches('.pill') &&
    element.getRootNode().host?.matches('pb-status-pill')
  ) {
    return ['Outcomes', 'Status pill']
  }
  if (
    element.matches('.status, .health') &&
    element.getRootNode().host?.matches('pb-needs-attention, pb-repo-chip')
  ) {
    return ['Outcomes', 'Repository health']
  }
  if (element.matches('pb-badge')) {
    return ['Classifications', element.getAttribute('tone') ?? 'Plain badge']
  }
  if (
    element.matches('.chip') &&
    element.getRootNode().host?.matches('pb-rule-set-summary')
  ) {
    return ['Object references', 'Rule Set summary']
  }
  const type = objectType(element)
  if (type) {
    return ['Object references', type]
  }
}

function border(style) {
  const sides = ['Top', 'Right', 'Bottom', 'Left'].map((side) =>
    style[`border${side}Style`] === 'none'
      ? 'none'
      : `${style[`border${side}Width`]} ${style[`border${side}Style`]} ${style[`border${side}Color`]}`,
  )
  return new Set(sides).size === 1 ? sides[0] : sides.join(' / ')
}

function releaseVersionFormat(text) {
  if (!versionNumber.test(text)) {
    return 'free text'
  }
  if (prefixedVersion.test(text)) {
    return 'v prefix'
  }
  return numericVersion.test(text) ? 'number' : 'free text'
}

function versionSeparator(prefix) {
  if (prefix.endsWith(' · ')) {
    return 'middle dot'
  }
  if (prefix === 'Version ') {
    return 'Version label'
  }
  if (prefix.endsWith(' ')) {
    return 'space'
  }
  return prefix ? 'other separator' : 'standalone'
}

function versionFormat(text, version) {
  if (!(version && text.endsWith(version))) {
    return 'no version'
  }
  const prefix = text.slice(0, -version.length)
  return `${versionSeparator(prefix)}${version.startsWith('v') ? ', v prefix' : ''}`
}

function timeFormat(element, text, host) {
  if (host?.matches('pb-refresh-status')) {
    return 'Refresh age'
  }
  if (relativeTime.test(text)) {
    return 'Relative'
  }
  if (duration.test(text)) {
    return 'Duration'
  }
  const date = new Date(element.getAttribute('datetime') ?? '')
  if (Number.isNaN(date.getTime())) {
    return 'Unparsed'
  }
  if (text === normalize(localTime.format(date))) {
    return 'Local date and time with seconds and zone'
  }
  if (isoTimestamp.test(text)) {
    return 'ISO timestamp'
  }
  return 'Other time format'
}

function collectFormats(element, add) {
  const type = objectType(element)
  const { host } = element.getRootNode()
  if (
    element.localName === 'time' ||
    (element.localName === 'span' && host?.matches('pb-time, pb-relative-time'))
  ) {
    const text = label(element)
    add('Time formats', timeFormat(element, text, host), text)
  } else if (element.matches('.version-field select')) {
    const text = label(element)
    add('Version formats', 'Version selector · local date and short time', text)
    add(
      'Time formats',
      'Local date and short time in version selector',
      text.split(' · ')[1],
    )
  } else if (type === 'Rule' || type === 'Rule Set') {
    const text = label(element)
    const version = text.match(versionNumber)?.[0]
    add('Version formats', `${type} · ${versionFormat(text, version)}`, text)
  } else if (
    type === 'Release' ||
    (element.localName === 'h1' && host?.matches('pb-release')) ||
    element.matches(
      '[part="deployment-reference"] pb-tooltip[text-value] > span',
    )
  ) {
    const text = label(element)
    const format = releaseVersionFormat(text)
    add('Version formats', `Release · ${format}`, text)
  } else if (element.matches('h2, h3, .facts > span, .repositories li span')) {
    const text = label(element)
    if (versionLabel.test(text)) {
      add('Version formats', 'Registry · Version label', text)
    }
  }
}

function overflows(element, style) {
  return [element, ...rendered(element)].some((node) => {
    const { overflowX, overflowY } = style(node)
    return (
      (['hidden', 'clip'].includes(overflowX) &&
        node.scrollWidth > node.clientWidth) ||
      (['hidden', 'clip'].includes(overflowY) &&
        node.scrollHeight > node.clientHeight)
    )
  })
}

function focusForProbe(trigger, popup) {
  if (!popup) {
    trigger.focus?.({ preventScroll: true })
    return
  }
  // Cockpit tooltips scroll their trigger into view on keyboard focus. During the
  // probe that would move parent frames and load more rows in paginated views.
  const original = Object.getOwnPropertyDescriptor(trigger, 'scrollIntoView')
  Object.defineProperty(trigger, 'scrollIntoView', {
    configurable: true,
    value: () => undefined,
  })
  try {
    trigger.focus({ preventScroll: true })
  } finally {
    if (original) {
      Object.defineProperty(trigger, 'scrollIntoView', original)
    } else {
      Reflect.deleteProperty(trigger, 'scrollIntoView')
    }
  }
}

export const volumeSampleSize = 20

export function omittedVolumeEntries(entries) {
  if (entries.length <= volumeSampleSize) {
    return new Set()
  }
  const included = new Set(
    Array.from(
      { length: volumeSampleSize },
      (_, index) =>
        entries[
          Math.round((index * (entries.length - 1)) / (volumeSampleSize - 1))
        ],
    ),
  )
  return new Set(entries.filter((entry) => !included.has(entry)))
}

function createContext(document, omitted) {
  const groups = new Map()
  const styles = new WeakMap()
  const style = (element) => {
    if (!styles.has(element)) {
      styles.set(element, document.defaultView.getComputedStyle(element))
    }
    return styles.get(element)
  }
  const add = (category, name, example) => {
    if (!example) {
      return
    }
    const key = JSON.stringify(
      category === 'Repeated popups'
        ? [category, name, example]
        : [category, name],
    )
    const item = groups.get(key) ?? { category, name, example, count: 0 }
    item.count += 1
    groups.set(key, item)
  }
  return {
    document,
    omitted,
    groups,
    style,
    add,
    seen: new Set(),
    pending: [],
    probed: 0,
  }
}

function cornerRadius(css) {
  const radius = [
    css.borderTopLeftRadius,
    css.borderTopRightRadius,
    css.borderBottomRightRadius,
    css.borderBottomLeftRadius,
  ]
  return new Set(radius).size === 1 ? radius[0] : radius.join(' / ')
}

function recordForm({ add, style }, element) {
  const entry = form(element)
  if (!entry) {
    return
  }
  const [category, role] = entry
  const css = style(element)
  const prefix =
    role === 'Repository' &&
    element
      .closest('.repository-reference')
      ?.querySelector('.repository-prefix')
  const text = (prefix ? label(prefix) : '') + label(element)
  add(
    category,
    `${role} · radius ${cornerRadius(css)} · border ${border(css)} · background ${css.backgroundColor} · weight ${css.fontWeight}`,
    text,
  )
}

function isInteractive(element) {
  return (
    element.matches(controls) ||
    element.hasAttribute('title') ||
    (element.matches('.value') &&
      element.getRootNode().host?.matches('pb-tooltip[text-value]'))
  )
}

function collect(context, root) {
  const interactive = []
  for (const element of rendered(root, context.omitted)) {
    if (context.seen.has(element) || !visible(element, context.style)) {
      continue
    }
    context.seen.add(element)
    recordForm(context, element)
    collectFormats(element, context.add)
    if (isInteractive(element)) {
      interactive.push(element)
    }
  }
  return interactive
}

function tooltipWrapper(trigger) {
  let wrapper
  let title
  for (let node = trigger; node; node = composedParent(node)) {
    if (node.matches('pb-tooltip')) {
      const target = node.shadowRoot?.firstElementChild
      const control = node.hasAttribute('external-trigger')
        ? target?.querySelector('slot')?.assignedElements()[0]
        : target?.querySelector('button, .value')
      if (control === trigger) {
        wrapper = target
      }
    }
    title ??= node.getAttribute('title') ?? undefined
  }
  return { wrapper, title }
}

function firePointer(view, wrapper, trigger, type) {
  if (!wrapper) {
    return
  }
  const rect = trigger.getBoundingClientRect()
  wrapper.dispatchEvent(
    new view.PointerEvent(type, {
      pointerType: 'mouse',
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  )
}

function readPopup(context, trigger, popup) {
  if (!popup || popup.hidden) {
    return false
  }
  const visibleText = label(trigger)
  const message = label(popup)
  if (
    message &&
    message === visibleText &&
    !overflows(trigger, context.style)
  ) {
    context.add('Repeated popups', 'Cockpit popup', visibleText)
  }
  for (const control of collect(context, popup)) {
    inspect(context, control)
  }
  return true
}

function inspect(context, trigger) {
  const view = context.document.defaultView
  context.probed += 1
  const { wrapper, title } = tooltipWrapper(trigger)
  const popup = wrapper?.querySelector('[popover]')
  const visibleText = label(trigger)
  if (
    title &&
    normalize(title) === visibleText &&
    !overflows(trigger, context.style)
  ) {
    context.add('Repeated popups', 'Native title', visibleText)
  }
  focusForProbe(trigger, popup)
  // Pointerenter is delivered separately to the trigger and its tooltip wrapper by the browser.
  trigger.dispatchEvent(
    new view.PointerEvent('pointerenter', { pointerType: 'mouse' }),
  )
  firePointer(view, wrapper, trigger, 'pointerenter')
  if (!readPopup(context, trigger, popup) && popup) {
    context.pending.push(() => {
      readPopup(context, trigger, popup)
      firePointer(view, wrapper, trigger, 'pointerleave')
    })
  } else {
    firePointer(view, wrapper, trigger, 'pointerleave')
  }
  trigger.dispatchEvent(
    new view.PointerEvent('pointerleave', { pointerType: 'mouse' }),
  )
  trigger.blur?.()
}

export async function inventory(document, omitted) {
  const context = createContext(document, omitted)
  const active = document.activeElement
  const view = document.defaultView
  const scroll = { top: view.scrollY, left: view.scrollX, behavior: 'instant' }
  try {
    for (const trigger of collect(context, document.body)) {
      inspect(context, trigger)
      // Keep the sheet responsive while probing large fixture frames.
      if (context.probed % 32 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    while (context.pending.length > 0) {
      const waiting = context.pending.splice(0)
      await new Promise((resolve) => setTimeout(resolve, 120))
      for (const read of waiting) {
        read()
      }
    }
  } finally {
    active?.focus({ preventScroll: true })
    view.scrollTo(scroll)
  }
  return { probed: context.probed, groups: [...context.groups.values()] }
}
