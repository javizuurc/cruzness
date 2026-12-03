# Frontend skills registry

Catálogo de skills del paquete frontend, llevadas desde ivanHomePage. Los
wrappers vendored (`frontend-design` y `design-taste-frontend`) viven en
`extensions/frontend/skills/` y el plugin los registra mediante el SDK de
OpenCode cuando `extensions.frontend.enabled` es `true`. El resto se instala y actualiza desde sus repos
de origen con `node extensions/frontend/scripts/sync-skills.mjs` (orígenes fijados en
`extensions/frontend/skills-lock.json`), que instala en `.agents/skills/`, el
directorio que OpenCode descubre en el proyecto y sus ancestros.

La tabla se genera desde el lock: no la edites a mano. Regenera con
`npm run skills:registry`.

<!-- generated:skills start -->

| Skill                         | Origen                                                                                                | Commit     | Hash       |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- | ---------- | ---------- |
| `gsap-core`                   | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `dfc8ba84` |
| `gsap-frameworks`             | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `25f2f1f8` |
| `gsap-performance`            | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `4dd4382c` |
| `gsap-plugins`                | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `328b52a9` |
| `gsap-react`                  | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `35fd08f2` |
| `gsap-scrolltrigger`          | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `c29c5a0f` |
| `gsap-timeline`               | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `622140f4` |
| `gsap-utils`                  | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | `d05b5628` |
| `impeccable`                  | [pbakaus/impeccable](https://github.com/pbakaus/impeccable)                                           | `b5394650` | `ace556dd` |
| `make-interfaces-feel-better` | [jakubkrehel/make-interfaces-feel-better](https://github.com/jakubkrehel/make-interfaces-feel-better) | `7e2fab59` | `076aa566` |
| `modern-web-guidance`         | [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance)               | `9eb7c288` | `3bbe9973` |
| `transitions-dev`             | [Jakubantalik/transitions.dev](https://github.com/Jakubantalik/transitions.dev)                       | `fd4d62bf` | `3da9b872` |
| `transitions-polish`          | [Jakubantalik/transitions.dev](https://github.com/Jakubantalik/transitions.dev)                       | `fd4d62bf` | `37a0842b` |

<!-- generated:skills end -->

## Notas

- SEO y analytics no traen skills propias del proyecto origen: trabajan con
  sus MCPs más `modern-web-guidance`.
- `modern-web-guidance` es obligatoria primero en cualquier tarea HTML/CSS
  o JS de cliente (los pesos del modelo contienen patrones obsoletos).
