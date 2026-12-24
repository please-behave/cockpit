import { expect, test } from 'vitest'
import {
  commitUrl,
  compareUrl,
  githubRepositoryUrl,
  githubTarget,
  ownershipFileUrl,
  ruleSourceLinks,
} from './commit-link'

// @verifies REQ-0020.
test.each([
  [
    'github.com/acme/widget',
    'abc1234',
    'https://github.com/acme/widget/commit/abc1234',
  ],
  [
    'github.com/a-b/c_d.e',
    '0123456789ABCDEF',
    'https://github.com/a-b/c_d.e/commit/0123456789ABCDEF',
  ],
])('builds a commit link for %s', (repository, sha, expected) => {
  expect(githubRepositoryUrl(repository)).toBe(`https://${repository}`)
  expect(commitUrl(repository, sha)).toBe(expected)
})

test.each([
  'gitlab.com/acme/widget',
  'github.com/acme',
  'github.com/acme/widget/extra',
  'github.com//widget',
  'github.com/acme/widget?x=1',
  'github.com/acme/..',
  'github.com/../widget',
  'github.com/acme/wid%67et',
  'https://github.com/acme/widget',
  'evil.example/github.com/acme/widget',
  'xgithub.com/acme/widget',
  'github.com/acme/widget\n',
  'acme/widget',
  '',
])('builds no link for the repository value %j', (repository) => {
  expect(githubRepositoryUrl(repository)).toBeUndefined()
  expect(commitUrl(repository, 'abc1234')).toBeUndefined()
})

test('builds no link for a commit that is not a hexadecimal id', () => {
  expect(commitUrl('github.com/acme/widget', '../../x')).toBeUndefined()
  expect(commitUrl('github.com/acme/widget', '')).toBeUndefined()
})

// @verifies REQ-0032.
test('builds a comparison only for a verified repository and two hexadecimal commits', () => {
  expect(compareUrl('github.com/acme/widget', 'abc1234', 'def5678')).toBe(
    'https://github.com/acme/widget/compare/abc1234...def5678',
  )
  expect(compareUrl('gitlab.com/acme/widget', 'abc1234', 'def5678')).toBe(
    undefined,
  )
  expect(compareUrl('github.com/acme/widget', 'main', 'def5678')).toBe(
    undefined,
  )
  expect(compareUrl('github.com/acme/widget', 'abc1234', '../x')).toBe(
    undefined,
  )
})

const commit = 'abc1234'
const directory = `https://github.com/acme/widget/tree/${commit}`

// @verifies REQ-0026.
test('builds the repository, directory and definition links of a rule', () => {
  expect(
    ruleSourceLinks('github.com/acme/widget', 'checks/a&b+c', commit),
  ).toEqual({
    repository: 'https://github.com/acme/widget',
    directory: `${directory}/checks/a%26b%2Bc`,
    definition: `https://github.com/acme/widget/blob/${commit}/checks/a%26b%2Bc/rule.toml`,
  })
})

// @verifies REQ-0026.
test.each([
  '',
  '/checks',
  'checks/',
  'a//b',
  'a/../b',
  '.',
  'a/./b',
  'a b',
  'a%2Fb',
  'a?b',
  'a#b',
  'a\\b',
])('links only the repository for the path %j', (path) => {
  expect(ruleSourceLinks('github.com/acme/widget', path, commit)).toEqual({
    repository: 'https://github.com/acme/widget',
  })
})

// @verifies REQ-0026.
test('links only the repository for a commit that is not hexadecimal', () => {
  expect(ruleSourceLinks('github.com/acme/widget', 'checks', '../x')).toEqual({
    repository: 'https://github.com/acme/widget',
  })
})

// @verifies REQ-0026.
test('builds no link for a source outside GitHub', () => {
  expect(ruleSourceLinks('gitlab.com/acme/widget', 'checks', commit)).toEqual(
    {},
  )
})

// @verifies REQ-0033.
test.each([
  ['main', '.github/CODEOWNERS', 'main/.github/CODEOWNERS'],
  ['main', 'CODEOWNERS', 'main/CODEOWNERS'],
  ['main', 'docs/CODEOWNERS', 'main/docs/CODEOWNERS'],
  ['release/1.x', 'CODEOWNERS', 'release/1.x/CODEOWNERS'],
  ['a b#c', 'CODEOWNERS', 'HEAD/CODEOWNERS'],
  ['café', 'CODEOWNERS', 'caf%C3%A9/CODEOWNERS'],
  [undefined, 'CODEOWNERS', 'HEAD/CODEOWNERS'],
  ['', 'CODEOWNERS', 'HEAD/CODEOWNERS'],
  ['../x', 'CODEOWNERS', 'HEAD/CODEOWNERS'],
])('builds the ownership file target for branch %j', (branch, path, tail) => {
  expect(ownershipFileUrl('github.com/a-b/c_d.e', branch, path)).toBe(
    `https://github.com/a-b/c_d.e/blob/${tail}`,
  )
})

// @verifies REQ-0033.
test.each([
  ['github.com/acme/widget', null],
  ['github.com/acme/widget', undefined],
  ['github.com/acme/widget', ''],
  ['github.com/acme/widget', 'OWNERS'],
  ['github.com/acme/widget', '../CODEOWNERS'],
  ['github.com/acme/widget', '.github/CODEOWNERS/'],
  ['github.com/acme/widget', 'docs/../CODEOWNERS'],
  ['gitlab.com/acme/widget', 'CODEOWNERS'],
  ['github.com/acme/widget/extra', 'CODEOWNERS'],
  ['github.com/acme/..', 'CODEOWNERS'],
])('builds no ownership file target for %j and path %j', (repository, path) => {
  expect(ownershipFileUrl(repository, 'main', path)).toBeUndefined()
})

const pastedCommit = '0123456789abcdef0123456789abcdef01234567'

// @verifies REQ-0080.
test.each([
  [
    `https://github.com/acme/widget/commit/${pastedCommit.toUpperCase()}`,
    { repository: 'github.com/acme/widget', commit: pastedCommit },
  ],
  [
    `https://github.com/acme/widget/pull/7/commits/${pastedCommit}#diff`,
    { repository: 'github.com/acme/widget', commit: pastedCommit },
  ],
  [
    ' https://github.com/acme/widget/releases/tag/app%2Fv1.2.0 ',
    { repository: 'github.com/acme/widget', tag: 'app/v1.2.0' },
  ],
  [
    'https://github.com/acme/widget.git',
    { repository: 'github.com/acme/widget' },
  ],
  [
    'https://github.com/acme/widget/?tab=readme',
    { repository: 'github.com/acme/widget' },
  ],
])('reads what the address %s names', (address, target) => {
  expect(githubTarget(address)).toEqual(target)
})

// @verifies REQ-0080.
test.each([
  `https://gitlab.com/acme/widget/commit/${pastedCommit}`,
  `https://github.com.evil.example/acme/widget/commit/${pastedCommit}`,
  `https://github.com:8443/acme/widget/commit/${pastedCommit}`,
  `http://github.com/acme/widget/commit/${pastedCommit}`,
  'https://github.com/acme/widget/issues/3',
  'https://github.com/acme/widget/commit/main',
  'https://github.com/acme/widget/releases/tag/%E0%A4%A',
  'https://github.com/acme',
  'widget v1.2.0',
])('reads nothing from %s', (address) => {
  expect(githubTarget(address)).toBeUndefined()
})
