# Deploy skills registry

El lock fija los commits y las rutas de las skills externas que el plugin descarga a la
caché del proyecto y registra solo con `extensions.deploy.enabled: true`.
Al desactivar el paquete elimina esa caché.

La tabla se genera desde el lock: no la edites a mano. Regenera con
`npm run skills:registry`.

<!-- generated:skills start -->

| Skill                     | Origen                                            | Commit     | Hash |
| ------------------------- | ------------------------------------------------- | ---------- | ---- |
| `docker-build-strategies` | [docker/skills](https://github.com/docker/skills) | `26e3d50a` | —    |

<!-- generated:skills end -->

## Notas

- `release-checklist` sigue vendored en `extensions/deploy/skills/` porque es
  contenido propio; el lock solo cubre las externas.
- `docker-build-strategies` viene de [docker/skills](https://github.com/docker/skills)
  (Apache-2.0): revisa el diff del commit antes de actualizarlo.
