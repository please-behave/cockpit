import { html, render } from 'lit'
import { chartFixtures } from '../../tools/preview/fixtures.mjs'
import './components/pb-interval-timeline'
import './components/pb-ranked-bars'
import './components/pb-share-bar'
import './components/pb-sparkline'
import './components/pb-time-series'

const {
  timeSeries,
  dailyBars,
  rankedBars,
  shareBar,
  sparkline,
  intervalTimeline,
} = chartFixtures

const sections = [
  [
    'Time series',
    [
      timeSeries.typical,
      timeSeries.outcomes,
      timeSeries.line,
      timeSeries.empty,
      timeSeries.dense,
      dailyBars.typical,
      dailyBars.empty,
      dailyBars.dense,
    ].map(
      (
        chart,
      ) => html`<pb-time-series .heading=${chart.heading} .start=${chart.start} .end=${chart.end}
      .series=${chart.series} ?stacked=${chart.stacked} ?bars=${chart.bars ?? false} .forecastFrom=${chart.forecastFrom}
      .valueLabel=${chart.valueLabel} .markers=${chart.markers ?? []}></pb-time-series>`,
    ),
  ],
  [
    'Ranked bars',
    [
      rankedBars.typical,
      rankedBars.share,
      rankedBars.empty,
      rankedBars.dense,
    ].map(
      (
        chart,
      ) => html`<pb-ranked-bars .heading=${chart.heading} .items=${chart.items}
      .labelHeading=${chart.labelHeading} .valueHeading=${chart.valueHeading}
      .unit=${chart.unit ?? ''} .limit=${chart.limit}></pb-ranked-bars>`,
    ),
  ],
  [
    'Share bar',
    Object.values(shareBar).map(
      ({ value, total }) =>
        html`<p><pb-share-bar tone="passed" .value=${value} .total=${total}>${value} met of&nbsp;${total}</pb-share-bar></p>`,
    ),
  ],
  [
    'Sparkline',
    Object.values(sparkline).map(
      (chart) =>
        html`<p>${chart.label}</p><pb-sparkline .label=${chart.label} .tone=${chart.tone}
          .start=${chart.start} .end=${chart.end} .values=${chart.values}></pb-sparkline>`,
    ),
  ],
  [
    'Interval timeline',
    [
      intervalTimeline.typical,
      intervalTimeline.history,
      intervalTimeline.empty,
      intervalTimeline.dense,
    ].map(
      (
        chart,
      ) => html`<pb-interval-timeline .heading=${chart.heading} .start=${chart.start} .end=${chart.end}
      .rows=${chart.rows} .labelHeading=${chart.labelHeading} .markers=${chart.markers ?? []}
      markers-label="Requirement started"></pb-interval-timeline>`,
    ),
  ],
] as const

const main = document.querySelector('main')
if (!main) {
  throw new Error('The preview page has no main element')
}
render(
  sections.map(
    ([heading, charts]) =>
      html`<section><h2>${heading}</h2>${charts}</section>`,
  ),
  main,
  { renderBefore: null },
)
