# BugHub Media Server

Servidor Node.js + Express que busca videos e imágenes en `media/` y sus
subcarpetas.

## Uso

```powershell
npm install
npm start
```

Abre estas direcciones:

- `http://localhost:8080/`: devuelve el tipo y hash de un video aleatorio.
- `http://localhost:8080/video`: reproduce un video aleatorio.
- `http://localhost:8080/imagen`: muestra una imagen aleatoria.

Respuesta de la ruta raíz:

```json
{
  "type": "video",
  "hash": "c3ViY2FycGV0YS92aWRlby5tcDQ"
}
```

El contenido puede solicitarse mediante
`http://localhost:8080/stream/video/HASH`. El hash codifica de forma reversible
la ruta relativa al directorio multimedia, pero el servidor valida que el
resultado permanezca dentro de `MEDIA_ROOT`.

Al recargar se evita repetir inmediatamente el archivo anterior cuando existen
al menos dos opciones. Los videos se entregan con soporte para solicitudes HTTP
`Range`, por lo que se puede adelantar o retroceder.

## Configuración

Las variables son opcionales:

- `PORT`: puerto HTTP, por defecto `8080`.
- `MEDIA_ROOT`: carpeta multimedia, por defecto `./media`.
- `MEDIA_CACHE_TTL_MS`: tiempo de caché del catálogo, por defecto `5000` ms.

Ejemplo en PowerShell:

```powershell
$env:MEDIA_ROOT = "D:\Videos"
$env:PORT = "8080"
npm start
```

El servidor reconoce MP4, WebM, Ogg, MOV y M4V. La compatibilidad real depende
del códec soportado por el navegador; MP4 con H.264/AAC suele ser la opción más
compatible.
