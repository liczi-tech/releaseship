# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/).

## Unreleased

- Clickable demo on invented data: dashboard, a page per app, deployments, failure.
- A matrix of apps by environments, and a list of apps that is approved in one go.
- Every app has its own release cycle: approved apps deploy side by side, and one failure does not stop the others.
- Optional order: drag apps in the list, and each waits for the one before it.
- Sync status next to health.
- Light and dark theme.
- Rollback of one app to a version that ran on production, with a block on the bad release.
- The plan, the decisions behind it and a brief per task: `docs/plan.md`.
- Under every list, how to do the same by hand in GitHub.
- What a pipeline needs, from building and trying one: `docs/requirements.md`.
- Configuration format, JSON Schema and two examples.
