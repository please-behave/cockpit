# Adding a preview case

## Time

The preview, its fixtures and the frontend tests run on one clock, which starts at
`now` in [`../clock.mjs`](../clock.mjs), so a page shows the same on any day.
Date a fixture by a distance from `now`, or from `runsUpTo` in `base.mjs` for
runs, releases and deployments. A fixed date is fine where the date itself is the
case; it keeps its distance to `now`.

## A new case, in order

1. **Data:** add it to the matching module in this folder. A repository starts in
   `repositoryFixtures` in `repositories.mjs`. Write no `conditions`:
   [`../conditions.mjs`](../conditions.mjs) adds them to every overview response,
   and a test that changes an entry passes it through `withConditions`.
2. **Preview parameter**, only if the case needs other responses than the default:
   define the variant beside its data. A read gets the parameter of its page
   through `selectPreviewFixture` in `../server.mjs`; a page without a parameter,
   such as a detail page, needs a mapping there by its path.
3. **Address:** add it to `reviewTargets` in `../fixtures.mjs`.
4. **Type:** declare the new target, and every other new export of
   `../fixtures.mjs` that a test or page uses, in `../fixtures.d.mts`. The type
   check reports a missing declaration only where TypeScript code uses the name.
5. **Review case:** add it to `../review-cases.mjs` or the `review-*-cases.mjs`
   module of its view: name, path, view element, selector of the entries to count
   and what the case shows. A repository page takes its path from
   `repositoryPage`.
6. **Repository without runs:** add its target to `monitoringOnlyTargets` in
   `../review.test.ts`.

## Check

```sh
cd frontend && mise exec -- npx vitest run ../tools
mise exec -- npm --prefix frontend run typecheck
mise run review -- --case "<case name>"
```
