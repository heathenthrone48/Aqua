# NeerBeku: rules for anyone changing this repo

neerbeku.com takes real orders. `main` is live. `staging` is the practice site.

1. Start from the latest `staging`. Put every change on `staging`, never straight on `main`.
2. Pushing to `staging` runs the tests, updates the staging site and opens one "Go live" pull request.
3. The owner tests on the staging site, then approves and merges that pull request. Do not merge into `main` or skip the review without the owner's clear yes for that merge.
4. Emergency only: branch from `main`, open a pull request to `main`, then merge `main` back into `staging`.

Merge with a merge commit, not squash, so `staging` and `main` stay in step.

- Tests: `node --test tests/*.test.mjs`
- Staging has its own database but shares the live Telegram bot. Its orders are numbered `TEST-`, live orders `NB-`.
- A new file in `migrations/` must be applied to the staging database before testing, and to the live database before going live.
- `npm run deploy` deploys the LIVE site. Do not use it; both sites deploy from GitHub.
- Keep secrets out of the repo. It is public.
