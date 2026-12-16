# Paquete frontend (opcional)

Implementa el [contrato de paquetes de extensión](../../ARCHITECTURE.md#04-extension-packages);
este documento solo cubre lo específico de frontend.

## Activar (todo el bloque, un booleano)

En `cruzness.yml`:

```yaml
extensions:
  frontend:
    enabled: true
```

### Por rol (`extensions.frontend.tools`)

Sin `extensions.frontend.tools` se registran `playwright`, `imagetooling`, `storybook`,
`open-pencil` y `osp-marketing-tools`.
Para añadir MCPs propios, decláralos bajo el único rol `frontend`:

```yaml
extensions:
  frontend:
    enabled: true
    tools:
      frontend:
        - name: my-seo
          type: remote
          url: https://example.test/mcp
        - name: my-traffic
          type: remote
          url: https://example.test/mcp
```

El rol `frontend` admite una definición o una lista.

Los grupos anteriores `tools.ui`, `tools.seo` y `tools.analytics` siguen siendo
válidos y conservan sus nombres de servidor. Todos los MCP habilitados de esos
grupos pasan al mismo agente, que también puede editar. Para invocarlo o fijar
su modelo en `router.overrides.subagentTiers`, sustituye `frontend/ui`,
`frontend/seo` y `frontend/analytics` por una sola entrada `frontend/frontend`.

## Agente único

`frontend/frontend` reúne UI, SEO y analytics con todas las herramientas del
paquete: no hay especialistas separados ni MCPs disjuntos.

| Agente              | Fichero                                  | MCPs                                                                                                                    | Skills                                                                                                                                    |
| ------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/frontend` | `extensions/frontend/agents/frontend.md` | `playwright`, `imagetooling`, `storybook`, `open-pencil`, `osp-marketing-tools` y los MCPs que declares bajo `frontend` | `frontend-design`, `design-taste-frontend`, `impeccable`, `make-interfaces-feel-better`, `transitions-dev`, `transitions-polish`, GSAP x8 |

`modern-web-guidance`, Impeccable, GSAP y Transitions son skills incluidas en
este paquete y se registran solo cuando `extensions.frontend.enabled` es `true`.
`modern-web-guidance` es obligatoria primero en cualquier tarea HTML/CSS o JS
de cliente.

## MCPs

Los MCPs integrados se cargan sin declararlos en `extensions.frontend.tools`.

| Servidor              | Rol                                      | Notas                                                                                                                                                                                |
| --------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `playwright`          | `frontend` (browser automation)          | siempre puesto con el frontend, vía `npx -y @playwright/mcp@latest`; lanza un navegador controlado por Playwright (no se configura en el yml)                                        |
| `imagetooling`        | `frontend` (transformación de imagen)    | por defecto monta el proyecto en `/workspace`; se puede sustituir o desactivar en `extensions.frontend.imagetooling`                                                                 |
| `storybook`           | `frontend` (componentes y documentación) | CruzNess arranca `storybook-mcp` como proceso local; Storybook debe estar sirviendo su índice en `http://localhost:6006/index.json`. El MCP puede descargar Chromium la primera vez. |
| `open-pencil`         | `frontend` (diseño visual)               | CruzNess arranca `@open-pencil/mcp` con `npx`; requiere tener OpenPencil abierto con un documento cargado.                                                                           |
| `osp-marketing-tools` | `frontend` (keywords, contenido)         | siempre puesto con el frontend, vía Docker (`mcp/osp_marketing_tools`). El agente único lo usa.                                                                                      |

`sonarqube` se habilita de forma opcional desde el [paquete security](../security/README.md).
`docker` (infra genérica) y `brag` (skill de vídeo) siguen fuera del paquete.

OpenCode deniega las herramientas por defecto al agente. `frontend/frontend`
puede leer, buscar y editar en el proyecto y cargar skills. Accede a todos los
MCP del paquete y a los que definas. No tiene shell, delegación, Code Mode ni
acceso implícito a los MCP globales.

### Imagetooling

Omite `extensions.frontend.imagetooling` para usar la imagen pública
`ghcr.io/javizuurc/imagetooling:latest` con el protocolo `2026-07-28`, o usa
`imagetooling: { enabled: false }` para desactivarla. Para sustituirla, define
un servidor local en esa misma clave.
El nombre `imagetooling` está reservado y no se admite en `tools.frontend`.

Ejemplo con Docker si tienes una imagen local `imagetooling:legacy`:

```yaml
extensions:
  frontend:
    enabled: true
    imagetooling:
      type: local
      protocol: legacy
      command:
        - docker
        - run
        - -i
        - --rm
        - --workdir
        - /workspace
        - --mount
        - "type=bind,src=__PROJECT_DIRECTORY__,dst=/workspace"
        - imagetooling:legacy
```

Con un servicio `imagetooling` de Docker Compose, configura el montaje en
`compose.yaml` y sustituye `command` por:

```yaml
command: ["docker", "compose", "run", "--rm", "-T", "imagetooling"]
```

Cada elemento de `command` es un argumento. CruzNess sustituye
`__PROJECT_DIRECTORY__` por la ruta del proyecto. `protocol` admite `legacy`,
`auto` y `2026-07-28`. Puedes indicar `cwd` y un mapa `environment` de cadenas.

## Cada usuario define lo suyo

Todo valor de usuario (claves API, identidad de analytics, rutas locales,
pareados) vive en su entorno y no se commitea:

- Puedes guardar valores en `.env.local` (ignorado por Git), pero CruzNess
  no carga ese fichero automáticamente. Proporciona las credenciales al
  proceso de OpenCode o autentica cada servidor según sus instrucciones.
- CruzNess pasa las definiciones personalizadas a OpenCode sin comprobar
  credenciales. Si el servidor no debe conectarse, añade `disabled: true`.
- Playwright puede necesitar descargar un navegador en el primer uso; sus
  perfiles y sesiones no se comparten con el navegador habitual.

## Skills

- `skills-lock.json` fija el origen y commit de las 15 skills del paquete.
  Cuando `extensions.frontend.enabled: true`, CruzNess las descarga a
  `.cruzness/cache/extensions/frontend/` y las registra con el plugin; al
  desactivarlo las desregistra y borra esa caché.
- Las skills no se incluyen en el paquete npm ni se copian a `.agents/skills/`.
  La primera activación necesita conexión a GitHub y Git instalado. Las
  siguientes reutilizan la caché. Cambiar el flag requiere recargar OpenCode.

`.agents/skills/` está ignorado por Git porque es salida generada. Una skill
propia del proyecto va en `skills/` (raíz) o se añade al baseline.
