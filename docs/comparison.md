# Comparison

Checked in December 2026 from public documentation and source code. Corrections are welcome.

| Tool | What it is | Why you might still want ReleaseShip |
| --- | --- | --- |
| [GitHub Deploy Center](https://github.com/geirsagberg/github-deploy-center) | static page over GitHub releases and `workflow_dispatch`, MIT, supports monorepos | no state from Argo CD and no rollback view; each user keeps a token with the `repo` scope in the browser. Ours is in the browser too, but it has four permissions, only where you installed the App, and it ends after 8 hours |
| [DeployStackR](https://github.com/eliotstocker/DeployStackR) | small server that edits versions in Git | needs a server of its own; no license in the repository |
| [Kargo](https://github.com/akuity/kargo) | promotion controller for Argo CD, runs in your cluster | a platform to run and upgrade; ReleaseShip aims to be a page |
| [Aviator Releases](https://docs.aviator.co/releases-beta) | dashboard for releases across services, works with GitHub Actions and Argo CD | a commercial service; ReleaseShip is open source, and you can host the page yourself |
| [Octopus Deploy](https://octopus.com) | full deployment platform, and the reason we like a board of apps by environments | much more than a small team on GitHub Actions needs |

ReleaseShip is the youngest of these. It has released and rolled back on real clusters, on boards with two environments. More
environments and version numbers are built, and nobody has used them for a real release yet.
