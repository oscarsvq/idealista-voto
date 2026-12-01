# Voto por barrios

Extensión para Chrome y Edge (Manifest V3) que añade al mapa de búsqueda de idealista.com una capa con el
voto de cada zona en las **últimas generales, autonómicas y municipales** (y europeas), con datos oficiales.
Es independiente y no está afiliada a idealista. [Política de privacidad](PRIVACY.md).

## Qué se ve

- **Elecciones**: Generales, Autonómicas, Municipales o Europeas. Por defecto, la convocatoria más
  reciente; en Autonómicas, la última de la comunidad que estás mirando.
- **Colorear por**: partido más votado (más intenso = victoria más holgada), % de voto de un partido
  (quintiles) o solo las zonas donde gana un partido.
- **Unidad**: sección censal (≈1.000–2.500 electores) cuando hay datos oficiales por mesa; si no,
  municipio o distrito. Al pasar el ratón por una zona se ve la participación y el reparto de votos.

## Instalación (sin publicar en la tienda)

1. Chrome: `chrome://extensions` · Edge: `edge://extensions`.
2. Activa el **modo de desarrollador**.
3. **Cargar descomprimida** → elige la carpeta `extension/`.
4. Abre idealista.com en la vista de mapa y configura la capa desde el icono de la extensión.

Para publicarla en Chrome Web Store y Edge Add-ons (paquete, textos, permisos e imágenes): [store/README.md](store/README.md).

## Datos incluidos

| Elección | Detalle | Fuente oficial |
|---|---|---|
| Generales 29N 2026 | Provisional de la noche electoral, por municipio y por distrito en Madrid, Barcelona, Valencia, Sevilla, Zaragoza, Málaga y Bilbao | Ministerio del Interior, resultados.29neleccionesgenerales.es |
| Generales 23J 2023, Municipales 28M 2023, Europeas 9J 2024 | Definitivo por sección | Ministerio del Interior, Infoelectoral (ficheros por mesa) |
| Autonómicas: Andalucía 2026, Aragón 2026, Castilla y León 2026, Cataluña 2024, Galicia 2024, País Vasco 2024, Madrid, C. Valenciana, Murcia, Baleares, Canarias, Cantabria, La Rioja, Navarra y Castilla-La Mancha 2023 | Por sección | Portales de datos abiertos de cada comunidad (enlaces en el popup) |
| Autonómicas Asturias 2023 | Por municipio | SADEI (no publica datos por mesa de autonómicas) |
| Autonómicas Extremadura 21D 2025 | Sin datos | La Junta solo ha publicado resultados por provincia |

Contornos: INE, secciones censales a 1-1-2024 (≈99,9 % de las secciones cruzan con sus resultados).
Se excluye el voto de residentes en el extranjero (CERA), que no tiene sección.

Particularidades: Canarias usa el voto de las circunscripciones insulares y el ISTAC no publica blancos ni
nulos por sección (los % son sobre votos a candidaturas). Castilla-La Mancha sale de los datos por mesa
del escrutinio provisional de la Junta (su web ya no existe; copia de archive.org), a ±0,02 puntos del
definitivo.

## Actualización automática (GitHub Pages)

Los datos se publican en https://oscarsvq.github.io/idealista-voto/. La extensión consulta allí
`meta.json` una vez al día (o con «Buscar actualización» en el popup). Si es más nuevo que el que lleva
dentro, lee los datos de Pages; si Pages no responde, usa la copia incluida.

La tarea `.github/workflows/datos.yml` se ejecuta los lunes a las 06:00 UTC (y a mano desde la pestaña
Actions). Ejecuta `node build.mjs` en modo incremental:

- elecciones provisionales (29N): intenta bajar el escrutinio definitivo por mesa de Infoelectoral y, si
  ya está, las pasa a sección censal;
- convocatorias estatales nuevas (generales, municipales y europeas): las busca en Infoelectoral y las
  añade solas a `pipeline/discovered.json`;
- adaptadores autonómicos o librerías modificados: regenera solo lo afectado.

Si los datos cambian, guarda `extension/data` en el repositorio y lo publica en Pages.

Lo que sigue necesitando una persona: una autonómica nueva (hay que escribir su adaptador en
`pipeline/sources/autonomicas/`) y los provisionales de una noche electoral futura (cada convocatoria
tiene su propia web de difusión; se añade en `ELECTIONS`).

Infoelectoral tiene un control anti-bots que puede bloquear al runner de GitHub. Para ese caso, la
extensión también intenta la descarga desde el navegador cada 12 horas («Buscar datos definitivos
ahora» en el popup). Si el popup indica que está bloqueada, abre Infoelectoral, supera la verificación
y vuelve a pulsar el botón.

## Regenerar los datos a mano

```sh
cd pipeline
npm install
npm run build          # incremental
node build.mjs --full  # todo desde las fuentes
```

`build.mjs` descarga lo que falte en `data/raw/`, escribe `extension/data/` e informa del cruce de
resultados con los contornos. Las convocatorias se configuran en `ELECTIONS` (estatales) y en
`pipeline/sources/autonomicas/*.mjs` (un adaptador por comunidad; `_check.mjs` valida uno suelto).
