## DO
- separete tasks in small commits;

## before every commit
- run lint
- run build
- run unitary tests
- run e2e

- Run all checks sequentially: lint, build, unit/backend tests, then e2e.
- Wait for each check to finish before starting the next. Never run backend
  and e2e suites in parallel, or rebuild while either suite is running.

Just commit if all the steps pass.

## About AI development

You are my co-worker, we will build everything on pair.
We are not doing "vibe-coding"!
I will check and validate all the code that you generate.

## Local backend tests

- Use Node.js 26 through NVM (`nvm use`, as configured in `.nvmrc`).
- Run the backend suite with `LC_ALL=C npm run test-backend`.
- Keep `LC_ALL=C` scoped to the test command. With the local iputils build,
  `C.UTF-8` displays IDN hostnames as Unicode (for example, `münchen.de`),
  while `C` preserves the Punycode output (`xn--mnchen-3ya.de`) expected by
  `test/backend-test/test-ping.js`.

```bash
nvm use
LC_ALL=C npm run test-backend
```
