# Frontend package (opcional)

Paquete frontend de CruzNess, independiente del core.

## Activar (todo el bloque, un booleano)

En `cruzness.yml`:

```yaml
frontend:
  enabled: true
```

`frontend.enabled` es el único interruptor: `true` registra los agentes, las
skills vendored y los MCPs mediante el SDK del plugin de OpenCode; `false`
desactiva el paquete. Después de cambiar `frontend.enabled` o `frontend.tools`,
recarga OpenCode para que el plugin vuelva a leer `cruzness.yml`.

El plugin registra el paquete sin escribir archivos en `.opencode/`, así que no
hay copias locales que limpiar ni que sobrescribir.

### Por rol (`frontend.tools`)

Sin `frontend.tools` se registran `browse`, `imagetooling`, `storybook` y `open-pencil`.
Para añadir MCPs de SEO, analytics o UI, decláralos bajo el rol correspondiente:

```yaml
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
lista. Usa `type: remote` con `url`, o `type: local` con `command`. Si un rol
tiene varias entradas, dales nombres distintos; no reutilices nombres ni
prefijos de MCPs integrados. Los nombres admiten minúsculas, dígitos, guiones
y guiones bajos.

El plugin `cruzness.frontend` lee `cruzness.yml` y usa el SDK de OpenCode para
registrar agentes y skills cuando `frontend.enabled` es `true`. También
registra los MCPs elegidos; con `false` (o sin la clave) no registra el paquete.
El core (`cruzness` + `cruzness.notifications`) no depende de este paquete ni
este paquete del core.

Los fuentes viven en `extensions/frontend/`: `extensions/frontend/agents/*.md`
y las skills vendored en `extensions/frontend/skills/`.

## Agentes y división de herramientas

Tres especialistas con MCPs disjuntos; cada uno solo ve los suyos. Hay tres
y no más: un cuarto quedaría solapando a UI.

| Agente    | Fichero                                   | MCPs                                                                        | Skills                                                                                                                                    |
| --------- | ----------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| UI        | `extensions/frontend/agents/ui.md`        | `browse`, `imagetooling` y `storybook`, más los MCPs que declares bajo `ui` | `frontend-design`, `design-taste-frontend`, `impeccable`, `make-interfaces-feel-better`, `transitions-dev`, `transitions-polish`, GSAP x8 |
| SEO       | `extensions/frontend/agents/seo.md`       | herramientas del rol `seo` que definas en `frontend.tools`                  | (sin skills propias en origen; MCP + web guidance)                                                                                        |
| Analytics | `extensions/frontend/agents/analytics.md` | herramientas del rol `analytics` que definas en `frontend.tools`            | (sin skills propias en origen; MCPs + web guidance)                                                                                       |

`modern-web-guidance` es la única skill compartida por los tres (estándares
web y CWV: obligatoria primero en cualquier tarea HTML/CSS o JS de
cliente).

## MCPs

Los MCPs integrados se cargan sin declararlos en `frontend.tools`.

| Servidor       | Rol                              | Notas                                                                                                                                                                                |
| -------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `browse`       | UI (browser verification)        | siempre puesto con el frontend, vía `npx -y @opencode/browse mcp` (no se configura en el yml)                                                                                        |
| `imagetooling` | image-transform                  | siempre puesto con el frontend, monta el proyecto abierto en `/workspace` (no se configura en el yml)                                                                                |
| `storybook`    | UI (componentes y documentación) | CruzNess arranca `storybook-mcp` como proceso local; Storybook debe estar sirviendo su índice en `http://localhost:6006/index.json`. El MCP puede descargar Chromium la primera vez. |
| `open-pencil`  | UI (diseño visual)               | CruzNess arranca `@open-pencil/mcp` con `npx`; requiere tener OpenPencil abierto con un documento cargado.                                                                           |

Excluidos del proyecto origen a propósito: `sonarqube` (calidad genérica),
`docker` y `osp-marketing-tools` (infra genérica / deshabilitados), `brag`
(skill de vídeo, no frontend).

## Cada usuario define lo suyo

El baseline define servidores, nunca credenciales. Todo valor de usuario
(claves API, identidad de analytics, rutas locales, pareados) vive en su
entorno y no se commitea:

- Puedes guardar valores en `.env.local` (ignorado por Git), pero CruzNess
  no carga ese fichero automáticamente. Proporciona las credenciales al
  proceso de OpenCode o autentica cada servidor según sus instrucciones.
- CruzNess pasa las definiciones personalizadas a OpenCode sin comprobar
  credenciales. Si el servidor no debe conectarse, añade `disabled: true`.
- El pareado de navegador (si usas verificación en navegador) es por máquina
  y no sale de ella.

## Skills

- Vendored (wrappers pequeños): `extensions/frontend/skills/frontend-design` y
  `extensions/frontend/skills/design-taste-frontend`. El plugin las registra
  directamente con el SDK mientras `frontend.enabled` es `true`.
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
