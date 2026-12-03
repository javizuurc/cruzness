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

Sin `extensions.frontend.tools` se registran `browse`, `imagetooling`, `storybook`,
`open-pencil` y `osp-marketing-tools`.
Para añadir MCPs de SEO, analytics o UI, decláralos bajo el rol correspondiente:

```yaml
extensions:
  frontend:
    enabled: true
    tools:
      seo:
        name: my-seo
        type: remote
        url: https://example.test/mcp
      analytics:
        - name: my-analytics
          type: remote
          url: https://example.test/mcp
        - name: my-traffic
          type: remote
          url: https://example.test/mcp
```

SEO admite una sola definición. Analytics y UI admiten una definición o una
lista.

## Agentes y división de herramientas

Tres especialistas con MCPs disjuntos; cada uno solo ve los suyos. Hay tres
y no más: un cuarto quedaría solapando a UI.

| Agente    | Fichero                                   | MCPs                                                                                      | Skills                                                                                                                                    |
| --------- | ----------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| UI        | `extensions/frontend/agents/ui.md`        | `browse`, `imagetooling`, `storybook`, `open-pencil`, más los MCPs que declares bajo `ui` | `frontend-design`, `design-taste-frontend`, `impeccable`, `make-interfaces-feel-better`, `transitions-dev`, `transitions-polish`, GSAP x8 |
| SEO       | `extensions/frontend/agents/seo.md`       | `osp-marketing-tools` más los MCPs que declares bajo `seo`                                | (sin skills propias en origen; MCP + web guidance)                                                                                        |
| Analytics | `extensions/frontend/agents/analytics.md` | herramientas del rol `analytics` que definas en `extensions.frontend.tools`                          | (sin skills propias en origen; MCPs + web guidance)                                                                                       |

`modern-web-guidance` es la única skill compartida por los tres (estándares
web y CWV: obligatoria primero en cualquier tarea HTML/CSS o JS de
cliente).

## MCPs

Los MCPs integrados se cargan sin declararlos en `extensions.frontend.tools`.

| Servidor              | Rol                              | Notas                                                                                                                                                                                |
| --------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `browse`              | UI (browser verification)        | siempre puesto con el frontend, vía `npx -y @opencode/browse mcp` (no se configura en el yml)                                                                                        |
| `imagetooling`        | UI (transformación de imagen)    | siempre puesto con el frontend, monta el proyecto abierto en `/workspace` (no se configura en el yml)                                                                                |
| `storybook`           | UI (componentes y documentación) | CruzNess arranca `storybook-mcp` como proceso local; Storybook debe estar sirviendo su índice en `http://localhost:6006/index.json`. El MCP puede descargar Chromium la primera vez. |
| `open-pencil`         | UI (diseño visual)               | CruzNess arranca `@open-pencil/mcp` con `npx`; requiere tener OpenPencil abierto con un documento cargado.                                                                           |
| `osp-marketing-tools` | SEO (keywords, contenido)        | siempre puesto con el frontend, vía Docker (`mcp/osp_marketing_tools`). El agente SEO lo usa; UI y analytics lo tienen denegado.                                                     |

`sonarqube` no se declara aquí: es base del [paquete security](../security/README.md).
`docker` (infra genérica) y `brag` (skill de vídeo) siguen fuera del paquete.

OpenCode deniega las herramientas por defecto a estos agentes. UI y SEO
pueden leer, buscar y editar en el proyecto y cargar skills; Analytics solo
puede leer. Cada rol accede a sus propios MCP y recursos. Ninguno tiene shell,
delegación, Code Mode ni acceso implícito a los MCP globales.

## Cada usuario define lo suyo

Todo valor de usuario (claves API, identidad de analytics, rutas locales,
pareados) vive en su entorno y no se commitea:

- Puedes guardar valores en `.env.local` (ignorado por Git), pero CruzNess
  no carga ese fichero automáticamente. Proporciona las credenciales al
  proceso de OpenCode o autentica cada servidor según sus instrucciones.
- CruzNess pasa las definiciones personalizadas a OpenCode sin comprobar
  credenciales. Si el servidor no debe conectarse, añade `disabled: true`.
- El pareado de navegador (si usas verificación en navegador) es por máquina
  y no sale de ella.

## Skills

- Vendored (wrappers pequeños): `extensions/frontend/skills/frontend-design` y
  `extensions/frontend/skills/design-taste-frontend`.
- Externas bajo demanda: `extensions/frontend/skills/REGISTRY.md` +
  `extensions/frontend/skills-lock.json` (GSAP x8, transitions x2, impeccable,
  make-interfaces-feel-better, modern-web-guidance). Se instalan y
  actualizan desde sus repos de origen con:

```sh
node extensions/frontend/scripts/sync-skills.mjs       # instala/actualiza todo el lock
node extensions/frontend/scripts/sync-skills.mjs --dry-run  # solo muestra qué haría
```

El CLI instala en `.agents/skills/`, que OpenCode escanea a nivel de proyecto y
de ancestros; no hace falta copiar nada a `.opencode/skills/`. Repetirlo
actualiza las skills desde sus repos de origen y refresca `commit` y
`computedHash` en `extensions/frontend/skills-lock.json`. El CLI se ejecuta en
un directorio temporal, así que no puede pisar un `skills-lock.json` del
proyecto. Las copias antiguas en `.opencode/skills/` se borran para no duplicar
IDs. En Windows, usa una instalación de Node.js que incluya npm.

`.agents/skills/` está ignorado por Git porque es salida generada. Una skill
propia del proyecto va en `skills/` (raíz) o se añade al baseline.
