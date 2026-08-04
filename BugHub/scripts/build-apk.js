const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const androidRoot = path.join(projectRoot, 'android');
const packageJson = require(path.join(projectRoot, 'package.json'));
const expoCli = path.join(projectRoot, 'node_modules', 'expo', 'bin', 'cli');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function ensureAndroidProject() {
  const gradleWrapper = path.join(
    androidRoot,
    process.platform === 'win32' ? 'gradlew.bat' : 'gradlew',
  );

  if (!fs.existsSync(gradleWrapper)) {
    if (!fs.existsSync(expoCli)) {
      throw new Error('Expo no está instalado. Ejecuta "npm install" primero.');
    }

    console.log('Generando el proyecto nativo Android...');
    run(process.execPath, [expoCli, 'prebuild', '--platform', 'android'], {
      cwd: projectRoot,
    });
  }

  const wrapperProperties = path.join(
    androidRoot,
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

function main() {
  ensureAndroidProject();

  const gradleCommand = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    GRADLE_USER_HOME:
      process.env.GRADLE_USER_HOME ||
      path.join(process.env.LOCALAPPDATA || projectRoot, 'BugHub-gradle'),
    GRADLE_OPTS:
      process.env.GRADLE_OPTS ||
      '-Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2',
  };

  console.log('Generando APK release...');
  run(gradleCommand, ['app:assembleRelease', '--no-daemon'], {
    cwd: androidRoot,
    env,
    shell: process.platform === 'win32',
  });

  const sourceApk = path.join(
    androidRoot,
    'app',
    'build',
    'outputs',
    'apk',
    'release',
    'app-release.apk',
  );
  if (!fs.existsSync(sourceApk)) {
    throw new Error(`Gradle terminó, pero no se encontró el APK en ${sourceApk}.`);
  }

  const outputDirectory = path.join(projectRoot, 'build');
  const outputApk = path.join(
    outputDirectory,
    `BugHub-${packageJson.version}-release.apk`,
  );
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.copyFileSync(sourceApk, outputApk);

  console.log('\nAPK generado correctamente:');
  console.log(outputApk);
  console.log('\nNota: este APK release utiliza la firma debug configurada actualmente.');
}

try {
  main();
} catch (error) {
  console.error(error.message || error);
  process.exit(1);
}
