const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const extraArgs = process.argv.slice(2);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  });

  if (result.error) throw result.error;
  return result.status ?? 1;
}

function requireSuccess(status, step) {
  if (status !== 0) throw new Error(`${step} falló con código ${status}.`);
}

function getExpoCli() {
  const expoCli = path.join(projectRoot, 'node_modules', 'expo', 'bin', 'cli');
  if (!fs.existsSync(expoCli)) {
    throw new Error('Expo no está instalado. Ejecuta "npm install" primero.');
  }
  return expoCli;
}

function ensureNativeProject(expoCli) {
  const gradleWrapper = path.join(projectRoot, 'android', 'gradlew.bat');
  if (fs.existsSync(gradleWrapper)) {
    console.log('Reutilizando el proyecto nativo Android existente...');
    return;
  }

  console.log('Generando el proyecto nativo Android por primera vez...');
  requireSuccess(
    run(process.execPath, [expoCli, 'prebuild', '--platform', 'android'], {
      cwd: projectRoot,
    }),
    'Expo prebuild',
  );
}

function useCompatibleGradleWrapper() {
  const wrapperProperties = path.join(
    projectRoot,
    'android',
    'gradle',
    'wrapper',
    'gradle-wrapper.properties',
  );
  const source = fs.readFileSync(wrapperProperties, 'utf8');
  const updated = source.replace(
    /gradle-[0-9.]+-bin\.zip/,
    'gradle-8.14.3-bin.zip',
  );

  if (updated !== source) fs.writeFileSync(wrapperProperties, updated);
}

function findExpoAdbModule() {
  const relativePath = path.join(
    'build',
    'src',
    'start',
    'platforms',
    'android',
    'adb.js',
  );
  const candidates = [
    path.join(projectRoot, 'node_modules', 'expo', 'node_modules', '@expo', 'cli', relativePath),
    path.join(projectRoot, 'node_modules', '@expo', 'cli', relativePath),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function patchExpoAdbDiscovery() {
  const adbModule = findExpoAdbModule();
  if (!adbModule) {
    throw new Error('No se encontró el módulo ADB de Expo CLI. Ejecuta "npm install".');
  }

  const source = fs.readFileSync(adbModule, 'utf8');
  if (source.includes('BlueStacks exposes an emulator-* transport')) return;

  const original =
    "    const results = await getServer().runAsync(adbArgs(device.pid, 'emu', 'avd', 'name'));";
  const replacement = [
    '    let results;',
    '    try {',
    "        results = await getServer().runAsync(adbArgs(device.pid, 'emu', 'avd', 'name'));",
    '    } catch (error) {',
    '        // BlueStacks exposes an emulator-* transport without implementing the',
    '        // standard Android emulator console used by Expo during discovery.',
    '        return device.pid;',
    '    }',
  ].join('\n');

  if (!source.includes(original)) {
    throw new Error('Expo CLI cambió su descubrimiento ADB; actualiza scripts/android.js.');
  }
  fs.writeFileSync(adbModule, source.replace(original, replacement));
}

function getBlueStacksModel(adb, deviceAddress, env) {
  if (process.env.ANDROID_DEVICE) return process.env.ANDROID_DEVICE;

  const result = spawnSync(adb, ['devices', '-l'], { encoding: 'utf8', env });
  if (result.error) throw result.error;
  const deviceLine = result.stdout
    .split(/\r?\n/)
    .find((line) => line.trim().startsWith(deviceAddress));
  const model = deviceLine?.match(/\bmodel:([^\s]+)/)?.[1];

  if (!model) {
    throw new Error(`BlueStacks está conectado en ${deviceAddress}, pero no se detectó su modelo.`);
  }
  return model;
}

function main() {
  const expoCli = getExpoCli();
  if (process.platform !== 'win32') {
    process.exit(run(process.execPath, [expoCli, 'run:android', ...extraArgs], { cwd: projectRoot }));
  }

  ensureNativeProject(expoCli);
  useCompatibleGradleWrapper();
  patchExpoAdbDiscovery();

  const localAppData = process.env.LOCALAPPDATA;
  const adb = path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe');
  if (!fs.existsSync(adb)) throw new Error(`No se encontró ADB en ${adb}.`);

  const deviceAddress = process.env.BLUESTACKS_ADB || '127.0.0.1:5555';
  const env = {
    ...process.env,
    ANDROID_SERIAL: deviceAddress,
    GRADLE_USER_HOME: path.join(localAppData, 'BugHub-gradle'),
    GRADLE_OPTS:
      process.env.GRADLE_OPTS || '-Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2',
  };

  console.log(`Conectando ADB con BlueStacks en ${deviceAddress}...`);
  requireSuccess(run(adb, ['connect', deviceAddress], { env }), 'La conexión ADB');
  requireSuccess(run(adb, ['-s', deviceAddress, 'reverse', 'tcp:8080', 'tcp:8080'], { env }), 'ADB reverse 8080');
  requireSuccess(run(adb, ['-s', deviceAddress, 'reverse', 'tcp:8081', 'tcp:8081'], { env }), 'ADB reverse 8081');

  const deviceModel = getBlueStacksModel(adb, deviceAddress, env);
  console.log(`Compilando para BlueStacks (${deviceModel})...`);
  process.exit(
    run(
      process.execPath,
      [expoCli, 'run:android', '--device', deviceModel, ...extraArgs],
      { cwd: projectRoot, env },
    ),
  );
}

try {
  main();
} catch (error) {
  console.error(error.message || error);
  process.exit(1);
}
