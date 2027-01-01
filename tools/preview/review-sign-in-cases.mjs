/** The pages outside the application shell, which a viewer passes on the way in. */
export const signInCases = [
  ['Sign in', '/sign-in', '.sign-in-card', '.sign-in-link', 'Sign-in action'],
  [
    'Sign in (ledger outage)',
    '/preview/sign-in-unavailable',
    '.sign-in-card',
    '.sign-in-link',
    'Why sign-in is not possible and the way back to it',
  ],
  [
    'Agent access consent',
    '/preview/consent',
    '.sign-in-card',
    '.consent-choices button',
    'Who reads what for how long, and the choice',
  ],
]
