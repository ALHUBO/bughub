# BugHub video feed

App Expo/React Native en JavaScript con NativeWind/Tailwind CSS y un feed vertical infinito de videos.

## Contrato esperado del servidor

- `GET /` responde JSON: `{ "type": "video", "hash": "..." }`
- `GET /stream/video/:hash` responde el stream reproducible por el dispositivo

El servidor debe aceptar varias peticiones simultaneas a `/`, peticiones HTTP `Range` al stream y conexiones desde la IP del dispositivo.

## Ejecutar

```bash
npm install
npm start
```

### BlueStacks 5

Con BlueStacks escuchando ADB en `127.0.0.1:5555`, ejecuta:

```powershell
npm run android
```

`npm run android:bluestacks` queda disponible como alias. El script sigue el mismo flujo probado por `nihonlingo-app`: conecta ADB, crea los reverse de los puertos 8080 y 8081, detecta el modelo real de BlueStacks, tolera el dispositivo fantasma `emulator-5554` y ejecuta `expo run:android` sobre el dispositivo correcto.

Gradle utiliza una caché aislada en `%LOCALAPPDATA%\BugHub-gradle`. El proyecto usa Gradle 8.14.3, compatible con Android Gradle Plugin 8.12 y ya utilizado por la app de referencia.

### Generar APK release

```powershell
npm run android:apk
```

El APK se copia a `build/BugHub-1.0.0-release.apk`. Es un build independiente de Metro, firmado con la llave debug configurada actualmente; para publicar en Play Store debe reemplazarse por una llave release privada.

Si reinicias BlueStacks debes volver a ejecutar el comando, porque el reverse de ADB no es permanente.

### Telefono fisico

Para un telefono fisico crea `.env` y usa la IP LAN de tu computadora:

```env
EXPO_PUBLIC_API_URL=http://192.168.1.50:8080
```

El servidor debe escuchar en `0.0.0.0`, no solamente en `127.0.0.1`, y el firewall debe permitir el puerto 8080 dentro de la red local.
