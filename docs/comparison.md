# Comparison

Checked in December 2026 from public documentation and source code. Corrections are welcome.

| Tool | What it is | Why you might still want ReleaseShip |
| --- | --- | --- |
| [GitHub Deploy Center](https://github.com/geirsagberg/github-deploy-center) | static page over GitHub releases and `workflow_dispatch`, MIT, supports monorepos | no release of several apps at once; each user keeps a token with the `repo` scope in the browser |
| [DeployStackR](https://github.com/eliotstocker/DeployStackR) | small server that edits versions in Git | promotes one app at a time |
| [Kargo](https://github.com/akuity/kargo) | promotion controller for Argo CD, runs in your cluster | a platform to run and upgrade; ReleaseShip aims to be a page |
| [Aviator Releases](https://docs.aviator.co/releases-beta) | dashboard for releases across services, works with GitHub Actions and Argo CD | a commercial service; ReleaseShip is open source and self-hosted |
| [Octopus Deploy](https://octopus.com) | full deployment platform, and the reason we like a board of apps by environments | much more than a small team on GitHub Actions needs |

ReleaseShip is the youngest of these and does not deploy anything yet.
