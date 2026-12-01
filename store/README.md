# Publicación en Chrome Web Store y Microsoft Edge Add-ons

Textos e imágenes listos para copiar en los formularios de las dos tiendas.

## Paquete

```sh
cd pipeline
npm run package   # crea dist/voto-por-barrios-<versión>.zip con manifest.json en la raíz
```

En cada versión nueva de la extensión hay que subir `version` en `extension/manifest.json`, volver a
empaquetar y subir el ZIP. Las actualizaciones de datos no necesitan versión nueva, porque llegan por
GitHub Pages.

## Imágenes

| Fichero | Uso |
|---|---|
| `extension/icons/icon128.png` | Icono de la tienda (va dentro del ZIP) |
| `store/images/logo-300.png` | Logo de Edge Add-ons (300×300) |
| `store/images/promo-440x280.png` | Imagen promocional pequeña (las dos tiendas) |
| Capturas 1280×800 | Las haces tú en idealista (ver abajo) |

Para regenerar los PNG tras cambiar `icon.svg` o `promo.svg`, ejecuta `node store/render.mjs`.

**Capturas (1280×800):** en Edge, abre idealista en vista de mapa, pulsa F12 y luego Ctrl+Shift+M. Elige
«Responsive», pon 1280 × 800, abre el menú ⋮ de la barra del dispositivo y pulsa «Capturar captura de
pantalla». Sugerencias:
1. Madrid, modo «Partido más votado», con la leyenda visible.
2. Ratón sobre una sección, con la ficha de resultados abierta.
3. Modo «% de voto de un partido» (p. ej. PP).
4. Barcelona o Sevilla con «Autonómicas».
5. El panel de ajustes de la extensión abierto.

## Ficha

**Nombre:** Voto por barrios (sale del manifest)

**Descripción corta** (sale del manifest, máx. 132 caracteres):
Muestra en el mapa de idealista cómo votó cada barrio en las últimas generales, autonómicas y municipales. Datos oficiales.

**Descripción:**

```
¿Buscas casa y te interesa cómo vota el barrio? Voto por barrios añade una capa al mapa de búsqueda de
idealista.com con los resultados electorales oficiales de cada zona.

• Generales, autonómicas, municipales y europeas. Por defecto, la convocatoria más reciente; en
  autonómicas, la última de cada comunidad.
• Tres modos de color: partido más votado, porcentaje de voto de un partido o solo las zonas donde
  gana un partido.
• Detalle por sección censal (unos 1.000–2.500 electores, más fino que el barrio) cuando hay datos
  oficiales por mesa; si no, por municipio o distrito.
• Al pasar el ratón por una zona: participación y reparto de votos de cada partido.
• Los datos se actualizan solos. Tras unas generales se muestran primero los resultados provisionales
  por municipio, y después los definitivos por sección en cuanto el Ministerio del Interior los publica.

Fuentes: Ministerio del Interior (Infoelectoral y resultados provisionales), portales de datos
abiertos de las comunidades autónomas e INE (contornos de las secciones censales). Los resultados
excluyen el voto de residentes en el extranjero, que no tiene sección.

No recoge datos personales. Código y datos: https://github.com/oscarsvq/idealista-voto

Extensión independiente y no oficial: no está afiliada a idealista, al Ministerio del Interior ni a
ningún partido político.
```

**Categoría:** Productividad / Herramientas (Chrome); Productividad (Edge).
**Idioma:** español.
**Web / soporte:** https://github.com/oscarsvq/idealista-voto
**Política de privacidad:** https://github.com/oscarsvq/idealista-voto/blob/main/PRIVACY.md

## Privacidad y permisos

**Propósito único:**
Mostrar sobre el mapa de búsqueda de viviendas de idealista.com los resultados electorales oficiales de
cada zona.

**Justificación de permisos:**
- `storage`: guardar los ajustes del usuario (elección, modo de color, partido, opacidad) y una copia
  local de los datos electorales públicos descargados.
- `alarms`: comprobar una vez al día si hay datos electorales nuevos y, cada 12 horas, si el Ministerio
  del Interior ya ha publicado el escrutinio definitivo de una elección que aún está en provisional.
- Host `https://infoelectoral.interior.gob.es/*`: descargar los ficheros oficiales de resultados por
  mesa del Ministerio del Interior, que no permiten acceso desde otras webs (sin CORS).
- Content scripts en `https://www.idealista.com/*`: dibujar la capa de resultados, la leyenda y la
  ficha de cada zona sobre el mapa de Google Maps de idealista.

**¿Usa código remoto?** No. Todo el JavaScript va en el paquete. Desde GitHub Pages
(`oscarsvq.github.io`) y desde Infoelectoral solo se descargan datos: JSON y ZIP con ficheros de texto.

**Uso de datos:** no recoge ninguna categoría de datos de usuario. Certifica que no vende ni transfiere
datos, que no los usa para fines ajenos al propósito único y que no los usa para evaluar solvencia ni
para préstamos.

## Instrucciones para la revisión

```
1. Abre https://www.idealista.com/venta-viviendas/madrid-madrid/mapa
2. Acerca el mapa hasta ver los barrios (zoom de ciudad): aparece una capa de colores y una leyenda
   abajo a la izquierda.
3. Pasa el ratón por una zona para ver la participación y los votos de cada partido.
4. En el icono de la extensión puedes cambiar el tipo de elección (Generales, Autonómicas, Municipales,
   Europeas), el modo de color y el partido.
No hace falta cuenta ni datos de acceso.
```

## Pasos en cada tienda

**Chrome Web Store**
1. Regístrate en https://chrome.google.com/webstore/devconsole (pago único de 5 US$, verificación del
   correo de contacto y declaración de «no comerciante» si no hay actividad comercial).
2. «Nuevo elemento» → sube el ZIP.
3. Pestañas «Ficha de Play Store», «Prácticas de privacidad» y «Distribución» (pública, todos los
   países o solo España) con los textos de arriba.
4. «Enviar para revisión». Suele tardar de unos días a un par de semanas; las extensiones con permisos
   de host pueden tardar más.

**Microsoft Edge Add-ons**
1. Regístrate en Partner Center: https://partner.microsoft.com/dashboard/microsoftedge (gratis).
2. «Create new extension» → sube el mismo ZIP.
3. Rellena Availability, Properties, Privacy (mismos textos) y Store listings: descripción de al menos
   250 caracteres, logo de 300×300 y capturas de 1280×800.
4. Pega las instrucciones de revisión en «Notes for certification» y envía. La certificación tarda hasta
   7 días laborables.
